import { randomBytes } from 'crypto';

import {
  error400Response,
  errorResponse,
  fieldIssue,
  getIssues,
  rateLimitResponse,
  successResponse,
  validationErrorResponse,
} from '../../utils/response';
import { hashPassword } from '../../utils/auth/session.ts';
import { getLocaleByEmail } from '../../i18n/companyLocale.ts';
import { localeFromHeaders } from '../../i18n/resolveLocale.ts';
import { AUDIT_EVENT } from '../../models/audit.ts';
import { siteConfig } from '../../site.ts';
import { isSupportedTimeZone } from '../../utils/common.ts';

import {
  RegisterSchema,
  ResendCodeSchema,
  RestorePasswordSchema,
  RestorePasswordVerifySchema,
} from './schema.ts';
import { getMailConfig } from './utils.ts';

import type { FastifyInstance, FastifyPluginOptions, FastifyRequest } from 'fastify';

/** Минимальный интервал между повторными отправками кода. */
const RESEND_COOLDOWN_MINUTES = 2;

/**
 * Язык письма, которое пользователь запросил прямо сейчас (код подтверждения,
 * восстановление пароля): человек смотрит на форму на конкретном языке и ждёт
 * письмо на нём же. Если клиент не прислал языковых заголовков — падаем на язык
 * компании, к которой привязан адрес.
 */
const getEmailLocale = async (request: FastifyRequest, email: string) =>
  localeFromHeaders(request.headers) ?? (await getLocaleByEmail(request.server.pg, email));

export function registerRoutes(
  fastify: FastifyInstance,
  _options: FastifyPluginOptions,
  done: () => void,
) {
  /**
   * REGISTER
   * */
  fastify.post(
    '/register',
    {
      config: {
        rateLimit: {
          max: 10, // Не более 10 запросов
          timeWindow: '1 minute', // в минуту
          errorResponseBuilder: (_request, context) => rateLimitResponse(context.after),
        },
      },
    },
    async (request, reply) => {
      const validatedFields = RegisterSchema.safeParse(request.body);

      if (!validatedFields.success) {
        return reply.status(400).send(
          validationErrorResponse({
            issues: getIssues(validatedFields.error),
          }),
        );
      }

      const { email, password, name, company_name, timezone } = validatedFields.data;
      // Язык компании: явно выбранный на форме либо язык интерфейса, с которого регистрируются.
      const locale = validatedFields.data.locale ?? request.locale;

      const checkUser = await fastify.pg.query('SELECT id FROM users WHERE username = $1', [email]);
      if (checkUser.rows.length > 0) {
        return reply.status(400).send(
          validationErrorResponse({
            issues: { email: [fieldIssue('error.user.emailExists')] },
          }),
        );
      }

      const hashedPassword = hashPassword(password);
      const verificationCode = randomBytes(3).toString('hex'); // 6-значный код

      await fastify.redis.set(
        `verify:${email}`,
        JSON.stringify({
          password: hashedPassword,
          name,
          company_name,
          locale,
          timezone,
        }),
        'EX',
        3600,
      );
      await fastify.redis.set(`verify_code:${email}`, verificationCode, 'EX', 1200); // 20 минут

      try {
        const config = getMailConfig({
          to: email,
          code: verificationCode,
          type: 'register-code',
          locale,
        });
        await fastify.nodemailer.sendMail(config);
      } catch (err) {
        fastify.log.error(err, 'Error sending email: register');
        return reply.status(500).send(errorResponse({ code: 'error.emailSend' }));
      }

      // Учётной записи ещё нет — это заявка. Фиксируем, чтобы массовая
      // генерация заявок на чужие адреса была видна.
      request.audit({
        eventType: AUDIT_EVENT.REGISTER_REQUESTED,
        actorLogin: email,
        details: { companyName: company_name },
      });

      return reply.send(successResponse({ code: 'success.register.codeSent' }));
    },
  );

  /**
   * VERIFY REGISTER EMAIL
   * */
  fastify.post<{ Body: { email: string; code: string } }>(
    '/verify-register',
    {
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '1 minute',
          errorResponseBuilder: (_request, context) => rateLimitResponse(context.after),
        },
      },
    },
    async (request, reply) => {
      const { email, code } = request.body;

      const attemptKey = `verify_attempts:${email}`;
      const codeKey = `verify_code:${email}`;
      const dataKey = `verify:${email}`;

      // 1. Проверяем счетчик неудачных попыток
      const attempts = await fastify.redis.get(attemptKey);
      if (attempts && parseInt(attempts, 10) >= 5) {
        // Очищаем всё, так как идет явный перебор
        await fastify.redis.del(codeKey);
        await fastify.redis.del(dataKey);
        await fastify.redis.del(attemptKey);

        return reply.status(400).send(
          validationErrorResponse({
            issues: { code: [fieldIssue('error.register.tooManyAttempts')] },
          }),
        );
      }

      const storedCode = await fastify.redis.get(codeKey);

      // 2. Проверка соответствия кода
      if (!storedCode || storedCode !== code) {
        // Инкрементируем счетчик неудачных попыток
        const currentAttempts = await fastify.redis.incr(attemptKey);
        if (currentAttempts === 1) {
          await fastify.redis.expire(attemptKey, 1200); // Время жизни счетчика равно времени жизни кода (20 мин)
        }

        return reply.status(400).send(
          validationErrorResponse({
            issues: { code: [fieldIssue('error.register.codeInvalid')] },
          }),
        );
      }

      // 3. Проверка наличия сохраненных данных пользователя
      const userDataStr = await fastify.redis.get(dataKey);
      if (!userDataStr) {
        return reply.status(400).send(error400Response({ code: 'error.register.expired' }));
      }

      const { password, name, company_name, locale, timezone } = JSON.parse(userDataStr);

      // До транзакции: ошибка чтения списка зон внутри BEGIN оборвала бы её.
      const companyTimezone = (await isSupportedTimeZone(fastify.pg, timezone))
        ? timezone
        : siteConfig().defaultTimezone;

      const client = await fastify.pg.connect();

      try {
        await client.query('BEGIN');

        // Добавляем компанию и получаем ее ID.
        //
        // Таймзона — та, что прислал браузер при регистрации, если это зона России,
        // известная Node и Postgres; иначе DEFAULT_TIMEZONE (Москва). Именно из кода, а не из дефолта
        // колонки companies.timezone: базу разворачивают из общего дампа, и её
        // дефолт не обязан совпадать с нужным — компания молча получила бы чужую границу суток в
        // аналитике. Таймзону админ потом меняет через POST /company/edit.
        const result = await client.query(
          `INSERT INTO companies (name, locale, timezone)
           VALUES ($1, $2, $3) RETURNING id`,
          [company_name, locale ?? request.locale, companyTimezone],
        );
        const companyId = result.rows[0].id;

        const insertedUser = await client.query<{ id: number }>(
          `INSERT INTO users (company_id, username, password, role, name)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [companyId, email, password, 'admin', name],
        );

        await client.query('COMMIT');

        // Появление администратора компании — точка, с которой начинается
        // обработка ПДн этим субъектом. В журнале должна быть.
        request.audit({
          eventType: AUDIT_EVENT.REGISTER_COMPLETED,
          actorUserId: insertedUser.rows[0]?.id,
          actorRole: 'admin',
          actorLogin: email,
          companyId,
          targetType: 'company',
          targetId: companyId,
          affectedCount: 1,
        });

        // Все успешно — удаляем все временные ключи, включая счетчик попыток
        await fastify.redis.del(dataKey);
        await fastify.redis.del(codeKey);
        await fastify.redis.del(attemptKey);

        try {
          await fastify.nodemailer.sendMail(
            getMailConfig({
              to: email,
              type: 'register-success',
              locale: locale ?? request.locale,
            }),
          );
        } catch (err) {
          fastify.log.error(err, 'Error sending email: verify-register');
          return reply.status(500).send(errorResponse({ code: 'error.emailSend' }));
        }

        return reply.send(successResponse({ code: 'success.register.done' }));
      } catch (err) {
        fastify.log.error(err, 'verify-register failed');
        await client.query('ROLLBACK');
        reply.status(500).send(errorResponse());
      } finally {
        client.release();
      }
    },
  );

  /**
   * RESEND REGISTER CODE
   * */
  fastify.post(
    '/resend-code',
    {
      config: {
        rateLimit: {
          max: 10, // Не более 10 запросов
          timeWindow: '1 minute', // в минуту
          errorResponseBuilder: (_request, context) => rateLimitResponse(context.after),
        },
      },
    },
    async (request, reply) => {
      const validated = ResendCodeSchema.safeParse(request.body);
      if (!validated.success) {
        return reply
          .status(400)
          .send(validationErrorResponse({ issues: getIssues(validated.error) }));
      }

      const { email } = validated.data;

      try {
        const cooldownKey = `verify_code_cooldown:${email}`;
        // Проверяем, есть ли cooldown
        const isCooldown = await fastify.redis.get(cooldownKey);
        if (isCooldown) {
          return reply.status(429).send(
            validationErrorResponse({
              issues: {
                email: [
                  fieldIssue('error.register.resendCooldown', { minutes: RESEND_COOLDOWN_MINUTES }),
                ],
              },
            }),
          );
        }

        const userDataStr = await fastify.redis.get(`verify:${email}`);
        if (!userDataStr) {
          return reply.status(400).send(error400Response({ code: 'error.register.expired' }));
        }

        // генерируем новый
        const verificationCode = randomBytes(3).toString('hex'); // 6-значный код
        await fastify.redis.set(`verify_code:${email}`, verificationCode, 'EX', 1200); // 20 минут

        // Устанавливаем блокировку на 2 минуты
        await fastify.redis.set(cooldownKey, '1', 'EX', RESEND_COOLDOWN_MINUTES * 60);

        // отправка письма
        try {
          await fastify.nodemailer.sendMail(
            getMailConfig({
              to: email,
              code: verificationCode,
              type: 'register-code',
              locale: request.locale,
            }),
          );
        } catch (err) {
          fastify.log.error(err, 'Error sending email: resend-code');
          return reply.status(500).send(errorResponse({ code: 'error.emailSend' }));
        }

        return reply.send(successResponse({ code: 'success.register.codeResent' }));
      } catch (err) {
        fastify.log.error(err, 'resend code internal error');
        return reply.status(500).send(errorResponse());
      }
    },
  );

  /**
   * RESTORE PASSWORD
   * */
  fastify.post(
    '/restore-password',
    {
      config: {
        rateLimit: {
          max: 10, // Не более 10 запросов
          timeWindow: '1 minute', // в минуту
          errorResponseBuilder: (_request, context) => rateLimitResponse(context.after),
        },
      },
    },
    async (request, reply) => {
      const validated = RestorePasswordSchema.safeParse(request.body);
      if (!validated.success) {
        return reply
          .status(400)
          .send(validationErrorResponse({ issues: getIssues(validated.error) }));
      }

      const { email } = validated.data;

      try {
        const codeKey = `restore-code:${email}`;
        const cooldownKey = `restore-code-cooldown:${email}`;

        // Проверка на cooldown
        const cooldown = await fastify.redis.get(cooldownKey);
        if (cooldown) {
          return reply.status(429).send(
            validationErrorResponse({
              issues: {
                email: [fieldIssue('error.restore.cooldown', { minutes: RESEND_COOLDOWN_MINUTES })],
              },
            }),
          );
        }

        // Проверка существования пользователя
        const userCheck = await fastify.pg.query(`SELECT id FROM users WHERE username = $1`, [
          email,
        ]);
        if (userCheck.rows.length === 0) {
          return reply
            .status(400)
            .send(
              validationErrorResponse({ issues: { email: [fieldIssue('error.user.notFound')] } }),
            );
        }

        // Генерация/повторная отправка кода
        let code = await fastify.redis.get(codeKey);
        if (!code) {
          code = randomBytes(3).toString('hex'); // 6-значный код
          await fastify.redis.set(codeKey, code, 'EX', 30 * 60); // код живёт 30 минут
        }

        // Установка cooldown
        await fastify.redis.set(cooldownKey, '1', 'EX', RESEND_COOLDOWN_MINUTES * 60);

        // Отправка кода пользователю
        try {
          await fastify.nodemailer.sendMail(
            getMailConfig({
              to: email,
              code,
              type: 'restore-password',
              locale: await getEmailLocale(request, email),
            }),
          );
        } catch (err) {
          fastify.log.error(err, 'Error sending email: restore-password');
          return reply.status(500).send(errorResponse({ code: 'error.emailSend' }));
        }

        // Отдельное событие от самой смены пароля: между запросом и
        // завершением проходит время, и разрыв между ними по IP — признак
        // того, что кодом воспользовался не тот, кто его запросил.
        request.audit({
          eventType: AUDIT_EVENT.PASSWORD_RESET_REQUESTED,
          actorUserId: userCheck.rows[0]?.id,
          actorLogin: email,
        });

        return reply.send(successResponse({ code: 'success.restore.codeSent' }));
      } catch (err) {
        fastify.log.error(err, 'restore password internal error');
        return reply.status(500).send(errorResponse());
      }
    },
  );

  /**
   * VERIFY RESTORE PASSWORD CODE
   * */
  fastify.post<{ Body: { email: string; code: string; password: string } }>(
    '/restore-password-verify',
    {
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '1 minute',
          errorResponseBuilder: (_request, context) => rateLimitResponse(context.after),
        },
      },
    },
    async (request, reply) => {
      const { code, email, password } = request.body;

      const validated = RestorePasswordVerifySchema.safeParse({ code, email, password });
      if (!validated.success) {
        return reply
          .status(400)
          .send(validationErrorResponse({ issues: getIssues(validated.error) }));
      }

      const codeKey = `restore-code:${email}`;
      const cooldownKey = `restore-code-cooldown:${email}`;
      const attemptKey = `restore_attempts:${email}`;

      // 1. Проверяем счетчик неудачных попыток восстановления
      const attempts = await fastify.redis.get(attemptKey);
      if (attempts && parseInt(attempts, 10) >= 5) {
        // Стираем код и кулдаун, заставляя генерировать ссылку/код заново
        await fastify.redis.del(codeKey);
        await fastify.redis.del(cooldownKey);
        await fastify.redis.del(attemptKey);

        return reply.status(400).send(
          validationErrorResponse({
            issues: { code: [fieldIssue('error.restore.tooManyAttempts')] },
          }),
        );
      }

      const storedCode = await fastify.redis.get(codeKey);

      // 2. Проверка соответствия кода
      if (!storedCode || storedCode !== code) {
        // Инкрементируем счетчик неудачных попыток
        const currentAttempts = await fastify.redis.incr(attemptKey);
        if (currentAttempts === 1) {
          await fastify.redis.expire(attemptKey, 1800); // Время жизни счетчика равно времени жизни кода восстановления (30 мин)
        }

        return reply.status(400).send(
          validationErrorResponse({
            issues: { code: [fieldIssue('error.register.codeInvalid')] },
          }),
        );
      }

      // 3. Обновление пароля в БД
      const hashedPassword = hashPassword(password);

      const res = await fastify.pg.query(
        `UPDATE users SET password = $1 WHERE username = $2 RETURNING id`,
        [hashedPassword, email],
      );

      if (res.rowCount === 0) {
        return reply
          .status(400)
          .send(
            validationErrorResponse({ issues: { email: [fieldIssue('error.user.notFound')] } }),
          );
      }

      request.audit({
        eventType: AUDIT_EVENT.PASSWORD_RESET_COMPLETED,
        actorUserId: res.rows[0]?.id,
        actorLogin: email,
        targetType: 'user',
        targetId: res.rows[0]?.id,
        affectedCount: 1,
      });

      // Удаляем код, кулдаун и счетчик попыток
      await fastify.redis.del(codeKey);
      await fastify.redis.del(cooldownKey);
      await fastify.redis.del(attemptKey);

      // Отправка уведомления об успешном изменении
      try {
        await fastify.nodemailer.sendMail(
          getMailConfig({
            to: email,
            type: 'restore-password-success',
            locale: await getEmailLocale(request, email),
          }),
        );
      } catch (err) {
        fastify.log.error(err, 'Error sending email: restore-password-verify');
        return reply.status(500).send(errorResponse({ code: 'error.emailSend' }));
      }

      return reply.send(successResponse({ code: 'success.restore.done' }));
    },
  );

  done();
}
