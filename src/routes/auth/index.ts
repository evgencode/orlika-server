import { comparePassword, decryptToken } from '../../utils/auth/session.ts';
import {
  type TDataResponse,
  error401Response,
  errorResponse,
  fieldIssue,
  getIssues,
  rateLimitResponse,
  successResponse,
  validationErrorResponse,
} from '../../utils/response';
import { AUDIT_EVENT } from '../../models/audit.ts';

import { AuthUserSchema } from './schema.ts';
import { handleTokens } from './utils.ts';

import type { TAuthUserSqlFields } from './models.ts';
import type { TSessionPayload } from '../../utils/auth/session.ts';
import type { FastifyInstance, FastifyPluginOptions } from 'fastify';

type LoginRequestType = {
  email: string;
  password: string;
  consent?: boolean;
};

export function authRoutes(
  fastify: FastifyInstance,
  _options: FastifyPluginOptions,
  done: () => void,
) {
  // "/login" ROUTE
  fastify.post<{
    Body: LoginRequestType;
    Reply: TDataResponse<{ accessToken: string; csrfToken: string }>;
  }>(
    '/login',
    {
      config: {
        rateLimit: {
          max: 10, // Не более 10 запросов
          timeWindow: '1 minute', // в минуту
          keyGenerator: request => {
            const body = request.body as LoginRequestType | undefined;
            const email = body?.email ? body.email.toLowerCase().trim() : '';
            // Создаем композитный ключ: IP + Email (если есть)
            return `rl:${request.ip}:${email}`;
          },
          errorResponseBuilder: (_request, context) => rateLimitResponse(context.after),
        },
      },
    },
    async (request, reply) => {
      const consent = Boolean(request.body.consent);
      const validatedFields = AuthUserSchema.safeParse({
        email: request.body.email,
        password: request.body.password,
        consent,
      });

      if (!validatedFields.success) {
        return reply.status(400).send(
          validationErrorResponse({
            data: { accessToken: '', csrfToken: '' },
            issues: getIssues(validatedFields.error),
          }),
        );
      }

      // 2. Prepare data for insertion into a database
      const { email, password } = validatedFields.data;

      try {
        const sql = `SELECT
        U.id,
        U.password,
        U.company_id,
        U.role
        FROM users U
        WHERE U.username = $1 AND U.is_active = TRUE`;

        const res = await fastify.pg.query<TAuthUserSqlFields>(sql, [email.toLowerCase()]);
        const user = res.rows[0];
        if (!user) {
          // Логин пишем даже для несуществующего аккаунта: перебор учёток
          // виден только по тому, какие имена подбирались.
          request.audit({
            eventType: AUDIT_EVENT.LOGIN_FAILURE,
            result: 'failure',
            actorLogin: email.toLowerCase(),
            details: { reason: 'user_not_found' },
          });
          return reply.status(400).send(
            validationErrorResponse({
              data: { accessToken: '', csrfToken: '' },
              issues: { email: [fieldIssue('error.user.notFound')] },
            }),
          );
        }

        if (!comparePassword(password, user.password)) {
          request.audit({
            eventType: AUDIT_EVENT.LOGIN_FAILURE,
            result: 'failure',
            actorUserId: user.id,
            actorRole: user.role,
            actorLogin: email.toLowerCase(),
            companyId: user.company_id,
            details: { reason: 'wrong_password' },
          });
          return reply.status(400).send(
            validationErrorResponse({
              data: { accessToken: '', csrfToken: '' },
              issues: { password: [fieldIssue('error.user.wrongPassword')] },
            }),
          );
        }

        // Прежняя сессия. Читаем ДО handleTokens: он перезаписывает ключ
        // session:<id> в Redis, и после него старое значение уже не достать.
        // Ошибку Redis глушим намеренно — вход не должен падать из-за журнала.
        const previousSessionId = await fastify.redis
          .get(`session:${user.id}`)
          .catch((err: unknown) => {
            fastify.log.error(err, 'failed to read previous session for audit');
            return null;
          });

        // Создание JWT
        const payload = { id: user.id, role: user.role, companyId: user.company_id };
        const { accessToken, refreshToken, csrfToken, cookieOptions, sessionId } =
          await handleTokens({
            payload,
            fastify,
          });

        // Вытеснение фиксируем ПЕРЕД входом: по времени оно и произошло
        // раньше — в момент, когда handleTokens перезаписал ключ в Redis.
        if (previousSessionId && previousSessionId !== sessionId) {
          request.audit({
            eventType: AUDIT_EVENT.SESSION_EVICTED,
            actorUserId: user.id,
            actorRole: user.role,
            actorLogin: email.toLowerCase(),
            companyId: user.company_id,
            // Именно вытесненная сессия, а не новая: строка должна находиться
            // поиском по тому session_id, который оборвался.
            sessionId: previousSessionId,
            details: { replacedBy: sessionId },
          });
        }

        // Единственная точка, где фиксируется начало сессии. sessionId
        // связывает этот вход со всеми последующими действиями актора.
        request.audit({
          eventType: AUDIT_EVENT.LOGIN_SUCCESS,
          actorUserId: user.id,
          actorRole: user.role,
          actorLogin: email.toLowerCase(),
          companyId: user.company_id,
          sessionId,
          details: { consent }
        });

        const isProd = process.env.NODE_ENV === 'production';
        // ВСЕ ОК
        return reply
          .setCookie('refreshToken', refreshToken, cookieOptions)
          .setCookie('sessionId', sessionId, cookieOptions)
          .setCookie('accessToken', accessToken, {
            ...cookieOptions,
            sameSite: 'lax',
            secure: isProd,
          })
          .send(successResponse({ data: { accessToken, csrfToken } }));
      } catch (err) {
        fastify.log.error(err, 'login internal error');
        reply.status(500).send(errorResponse());
      }
    },
  );

  // "/refresh" ROUTE
  // Эндпоинт обновления токенов
  // если возвращает 401 - выкидываем пользователя
  fastify.post('/refresh', async (request, reply) => {
    const requestRefreshToken = request.cookies.refreshToken;
    const requestSessionId = request.cookies.sessionId;
    if (!requestRefreshToken || !requestSessionId) {
      return reply.status(401).send(error401Response());
    }

    try {
      const user = decryptToken<TSessionPayload>(requestRefreshToken);
      const storedSessionId = await request.server.redis.get(`session:${user.id}`);
      if (requestSessionId !== storedSessionId) {
        // Токен подписан нашим ключом, но сессия ему уже не принадлежит:
        // либо пользователь вышел, либо токеном пользуется кто-то ещё.
        // Самое ценное событие во всём файле — так выглядит угон сессии.
        request.audit({
          eventType: AUDIT_EVENT.TOKEN_REJECTED,
          result: 'denied',
          actorUserId: user.id,
          actorRole: user.role,
          companyId: user.companyId,
          sessionId: requestSessionId,
          details: { reason: 'session_mismatch', hasStoredSession: Boolean(storedSessionId) },
        });
        return reply.status(401).send(error401Response());
      }
      const storedCsrfToken = await request.server.redis.get(`csrf:${user.id}`);
      if (!storedCsrfToken) {
        request.audit({
          eventType: AUDIT_EVENT.TOKEN_REJECTED,
          result: 'denied',
          actorUserId: user.id,
          actorRole: user.role,
          companyId: user.companyId,
          sessionId: requestSessionId,
          details: { reason: 'csrf_missing' },
        });
        return reply.status(401).send(error401Response());
      }
      const payload = { id: user.id, role: user.role, companyId: user.companyId };
      const { accessToken, refreshToken, csrfToken, cookieOptions, sessionId } = await handleTokens(
        {
          payload,
          fastify,
          sessionId: requestSessionId,
          csrfToken: storedCsrfToken,
        },
      );
      /*
      * TODO: fingerprint
      * Стоит его раскомментировать — и журнал из событийного становится трафиковым:
      * при TTL access-токена в 15 минут каждый планшет в зале пишет 4 строки в час, 40 за смену.
      * 500 устройств → 20 тыс. событий в день вместо 1,2 тыс., рост в 17 раз.
      * Если обновление токена всё-таки нужно фиксировать (аргумент есть: без него не видно, как долго жила сессия),
      * пишите его не каждый раз, а по изменению fingerprint — сменился IP или user-agent при том же sessionId.
      * Это и есть тот сигнал, ради которого событие заводят.
      * */
      // request.audit({
      //   eventType: AUDIT_EVENT.TOKEN_REFRESHED,
      //   actorUserId: user.id,
      //   actorRole: user.role,
      //   companyId: user.companyId,
      //   sessionId,
      // });

      const isProd = process.env.NODE_ENV === 'production';
      return reply
        .setCookie('refreshToken', refreshToken, cookieOptions)
        .setCookie('sessionId', sessionId, cookieOptions)
        .setCookie('accessToken', accessToken, {
          ...cookieOptions,
          sameSite: 'lax',
          secure: isProd,
        })
        .send(successResponse({ data: { accessToken, csrfToken } }));
    } catch (err: any) {
      // JWT-ошибки — ожидаемое поведение (протухший/невалидный токен), не логируем
      const jwtErrors = ['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError'];
      if (!jwtErrors.includes(err?.name)) {
        fastify.log.error(err, 'refresh token internal error');
      }
      return reply.status(401).send(error401Response());
    }
  });

  // "/logout" ROUTE
  fastify.post('/logout', async (request, reply) => {
    // authOnRequestHook не применяется к этому плагину, поэтому currentUser здесь недоступен.
    // Восстанавливаем userId из refreshToken — он подписан тем же секретом и содержит id.
    const requestRefreshToken = request.cookies.refreshToken;
    if (requestRefreshToken) {
      try {
        const user = decryptToken<TSessionPayload>(requestRefreshToken);
        await fastify.redis.del(`csrf:${user.id}`);
        await fastify.redis.del(`session:${user.id}`);
        request.audit({
          eventType: AUDIT_EVENT.LOGOUT,
          actorUserId: user.id,
          actorRole: user.role,
          companyId: user.companyId,
          sessionId: user.sessionId,
        });
      } catch {
        // Токен невалидный или истёк — Redis-записи уже не актуальны, продолжаем
      }
    }
    reply.clearCookie('refreshToken', { path: '/' });
    reply.clearCookie('sessionId', { path: '/' });
    reply.clearCookie('accessToken', { path: '/' });
    reply.send(successResponse());
  });

  done();
}
