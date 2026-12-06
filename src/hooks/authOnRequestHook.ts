import { error401Response } from '../utils/response';
import { decryptToken, type TSessionPayload } from '../utils/auth/session.ts';
import { AUDIT_EVENT } from '../models/audit.ts';

import type { FastifyRequest, FastifyReply } from 'fastify';

/**
 * Окно дедупликации записей об отказе, секунды.
 *
 * Журнал append-only: лишнюю строку из него уже не убрать, поэтому цена
 * шумного события выше обычной. EventSource переподключается каждые несколько
 * секунд, и вытесненный планшет без ограничителя налил бы за ночь десятки
 * тысяч одинаковых строк. Пяти минут достаточно: нужен сам факт и время
 * первой попытки, а не поштучный счёт.
 */
const MISMATCH_AUDIT_TTL = 300;

/**
 * Отказ по несовпадению сессии — единственный случай в этом хуке, который
 * стоит журналировать.
 *
 * У клиента есть валидный JWT нашей подписи И кука sessionId, но сессия ему
 * больше не принадлежит. Так выглядит вытесненное вторым входом устройство —
 * и так же выглядит попытка воспользоваться угнанными куками. Остальные
 * ветки хука (нет заголовка Authorization, битый токен, пустой Redis-ключ)
 * срабатывают на каждом сканере и на каждом протухшем клиенте; писать их
 * в журнал значит утопить в них сигнал.
 */
async function auditSessionMismatch(
  request: FastifyRequest,
  currentUser: TSessionPayload,
  sessionId: string,
): Promise<void> {
  try {
    const key = `audit:mismatch:${currentUser.id}:${sessionId}`;
    const isFirst = await request.server.redis.set(key, '1', 'EX', MISMATCH_AUDIT_TTL, 'NX');
    if (!isFirst) return;
  } catch (err) {
    // Redis недоступен — пишем без дедупликации: потерять событие
    // безопасности хуже, чем продублировать строку.
    request.server.log.error(err, 'session mismatch audit dedup failed');
  }

  request.audit({
    eventType: AUDIT_EVENT.ACCESS_DENIED,
    result: 'denied',
    actorUserId: currentUser.id,
    actorRole: currentUser.role,
    companyId: currentUser.companyId,
    sessionId,
    details: { reason: 'session_mismatch', path: request.url },
  });
}

export async function authOnRequestHook(request: FastifyRequest, reply: FastifyReply) {
  // request.server.log.info(`onRequest triggered: ${request.method} ${request.url}`);

  const isSsePath = request.url.startsWith('/api/events');
  const isSseHeader = request.headers.accept === 'text/event-stream';
  const isSSE = isSsePath && isSseHeader;

  let accessToken = '';
  if (isSSE) {
    // --- Логика для EventSource ---
    // Здесь мы не можем проверить заголовок Authorization или CSRF
    // Берем accessToken напрямую из кук
    accessToken = request.cookies.accessToken ?? '';
  } else {
    // Проверка JWT accessToken из заголовка authorization. Для остальных запросов
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return reply.status(401).send(error401Response());
    }
    accessToken = authHeader.split(' ')[1];
  }

  let currentUser: TSessionPayload;
  try {
    currentUser = decryptToken<TSessionPayload>(accessToken);
  } catch {
    return reply.status(401).send(error401Response());
  }

  try {
    if (!isSSE) {
      // Проверка CSRF-токена из заголовка x-csrf-token. Кроме SSE
      const csrfToken = request.headers['x-csrf-token'];
      const storedCsrfToken = await request.server.redis.get(`csrf:${currentUser.id}`);
      if (!storedCsrfToken || storedCsrfToken !== csrfToken) {
        return reply.status(401).send(error401Response());
      }
    }

    // Проверяем валидность сессии
    const sessionId = request.cookies.sessionId;
    const storedSessionId = await request.server.redis.get(`session:${currentUser.id}`);
    // Явно отклоняем: отсутствующую куку, пустой Redis-ключ (истёк/сброшен), несовпадение
    if (!sessionId || !storedSessionId || sessionId !== storedSessionId) {
      // Журналируем только несовпадение — обоснование см. в auditSessionMismatch.
      if (sessionId && storedSessionId) {
        await auditSessionMismatch(request, currentUser, sessionId);
      }
      return reply.status(401).send(error401Response());
    }

    // Сохраняем данные пользователя в request
    request.currentUser = currentUser;
  } catch {
    return reply.status(401).send(error401Response());
  }
}
