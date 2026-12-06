import fp from 'fastify-plugin';
import pg from 'pg';

import type { TAuditEvent, TAuditRecord } from '../models/audit.ts';
import type { FastifyInstance, FastifyPluginOptions, FastifyRequest } from 'fastify';

const { Pool } = pg;

/**
 * Журнал событий безопасности (см. sql_scripts/2026-08-26_audit_log.sql).
 *
 * ── Почему отдельный пул, а не fastify.pg ──────────────────────────────────
 *
 * Журнал лежит в ОТДЕЛЬНОЙ базе (orlika_audit), а подключение идёт под ролью
 * audit_writer, у которой есть только INSERT и нет SELECT/UPDATE/DELETE.
 * Компрометация DATABASE_URL приложения не даёт ни стереть журнал, ни выкачать
 * историю действий: роль приложения к базе журнала даже не подключится.
 * Если бы запись шла через основной пул, роль приложения обязана была бы иметь
 * права на схему audit — и весь замысел пропал бы.
 *
 * Отдельная база (а не просто отдельная схема) выбрана в первую очередь из-за
 * бэкапов: `pg_dump -d orlika` от суперпользователя утаскивал бы журнал в один
 * файл с данными приложения, а восстановление из этого файла дописывало бы
 * старые строки дублями или откатывало журнал к дате бэкапа. Подробности —
 * в шапке sql_scripts/2026-08-26_audit_log.sql.
 *
 * Заодно журнал не занимает соединения из основного пула (max: 10), а его
 * недоступность не выглядит для приложения как исчерпание пула.
 *
 * ── Почему fire-and-forget ────────────────────────────────────────────────
 *
 * Запись не должна ни задерживать ответ, ни ронять запрос: если журнал
 * недоступен, пользователь всё равно должен иметь возможность войти в систему.
 * Плата за это — теоретическая потеря события при жёстком убийстве процесса.
 * Она закрыта двумя способами: незавершённые записи дожидаются в onClose
 * (pm2 reload и deploy идут именно так), а провалившаяся запись целиком
 * уходит в pino на уровне error, то есть попадает хотя бы в pm2 error.log.
 */

/**
 * Ключи, которые не должны оказаться в журнале ни при каких обстоятельствах.
 * Проверка по подстроке, без учёта регистра: ловит и `password`, и
 * `newPassword`, и `refreshToken`.
 */
const FORBIDDEN_KEY_PARTS = ['password', 'token', 'secret', 'code', 'csrf', 'cookie', 'hash'];

/** Ограничители: журнал не место для тел запросов. */
const MAX_STRING_LENGTH = 512;
const MAX_LOGIN_LENGTH = 128;
const MAX_DEPTH = 4;

const isForbiddenKey = (key: string) => {
  const lower = key.toLowerCase();
  return FORBIDDEN_KEY_PARTS.some(part => lower.includes(part));
};

/**
 * Рекурсивно вычищает из details секреты и подрезает длинные строки.
 *
 * Это не защита, а страховка от невнимательности: основной контракт — «не
 * класть секреты в details» — остаётся на вызывающем коде. Но цена ошибки
 * здесь высокая (пароль, осевший в append-only таблице, оттуда уже не
 * удалить), поэтому дублируем.
 */
function sanitizeDetails(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return null;

  if (typeof value === 'string') {
    return value.length > MAX_STRING_LENGTH ? `${value.slice(0, MAX_STRING_LENGTH)}…` : value;
  }

  if (typeof value === 'number' || typeof value === 'boolean') return value;

  // Глубже не идём: вложенность такого уровня в журнале означает, что кто-то
  // пытается записать целиком объект запроса или ошибки.
  if (depth >= MAX_DEPTH) return '[depth limit]';

  if (Array.isArray(value)) {
    return value.slice(0, 50).map(item => sanitizeDetails(item, depth + 1));
  }

  if (typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      result[key] = isForbiddenKey(key) ? '[redacted]' : sanitizeDetails(item, depth + 1);
    }
    return result;
  }

  // Функции, символы, bigint — в журнале им делать нечего.
  return null;
}

/** Обрезает строку до лимита; пустое значение превращает в null. */
const trim = (value: string | null | undefined, max: number): string | null => {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
};

/**
 * `request.ip` при доверенном прокси уже содержит реальный адрес клиента
 * (trustProxy в src/index.ts). Пустое значение отдаём как null: колонка inet
 * пустую строку не примет и уронит вставку.
 */
const normalizeIp = (ip: string | undefined): string | null => (ip ? ip : null);

const INSERT_SQL = `
  INSERT INTO audit.audit_log (
    request_id,
    event_type,
    result,
    actor_user_id,
    actor_role,
    actor_login,
    company_id,
    session_id,
    ip,
    user_agent,
    target_type,
    target_id,
    affected_count,
    details
  ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`;

function auditPlugin(fastify: FastifyInstance, _options: FastifyPluginOptions, done: () => void) {
  const connectionString = process.env.AUDIT_DATABASE_URL;

  if (!connectionString) {
    // В production работать без журнала нельзя: незалогированная система —
    // это ровно тот сценарий, ради которого журнал и заводится. Лучше не
    // подняться при деплое, чем месяц писать в никуда и обнаружить это
    // в момент, когда РКН запросит выгрузку.
    if (process.env.NODE_ENV === 'production') {
      throw new Error('FATAL: AUDIT_DATABASE_URL is not defined in environment variables!');
    }
    fastify.log.warn('AUDIT_DATABASE_URL is not set — audit events go to pino only');
  }

  const pool = connectionString
    ? new Pool({
        connectionString,
        // Пул намеренно маленький: вставки короткие, а отнимать соединения
        // у основного пула (max: 10) ради журнала не нужно.
        max: 4,
        connectionTimeoutMillis: 3000,
        idleTimeoutMillis: 30000,
      })
    : null;

  // Без этого обработчика ошибка на простаивающем соединении (перезапуск
  // postgres, разрыв сети) поднимается как unhandled error и валит воркер.
  pool?.on('error', err => fastify.log.error(err, 'audit pool error'));

  /**
   * Незавершённые вставки. Нужны, чтобы onClose дождался их перед закрытием
   * пула: deploy.sh делает pm2 reload, то есть штатное завершение, и на нём
   * терять события незачем.
   */
  const inFlight = new Set<Promise<unknown>>();

  const write = (record: TAuditRecord): void => {
    const params = [
      trim(record.requestId, 64),
      record.eventType,
      record.result ?? 'success',
      record.actorUserId ?? null,
      trim(record.actorRole, 32),
      trim(record.actorLogin, MAX_LOGIN_LENGTH),
      record.companyId ?? null,
      trim(record.sessionId, 64),
      normalizeIp(record.ip ?? undefined),
      trim(record.userAgent, MAX_STRING_LENGTH),
      trim(record.targetType, 64),
      record.targetId === null || record.targetId === undefined ? null : String(record.targetId),
      record.affectedCount ?? null,
      JSON.stringify(sanitizeDetails(record.details ?? {}) ?? {}),
    ];

    if (!pool) {
      // Режим разработки без отдельной базы: событие всё равно должно быть
      // видно, иначе расстановку вызовов невозможно проверить.
      fastify.log.info({ audit: record }, 'audit event (no AUDIT_DATABASE_URL)');
      return;
    }

    // Аннотация типа обязательна: внутри .finally переменная ссылается сама
    // на себя, и без неё tsc не может вывести тип.
    const task: Promise<unknown> = pool
      .query(INSERT_SQL, params)
      .catch(err => {
        // Запасной канал. Строка в pm2 error.log — не append-only журнал, но
        // это лучше, чем бесследно потерянное событие безопасности.
        fastify.log.error(
          { err, audit: record },
          'audit write failed — event kept in application log only',
        );
      })
      .finally(() => {
        inFlight.delete(task);
      });

    inFlight.add(task);
  };

  /**
   * Запись события вне контекста запроса — фоновые задачи, обработчики
   * очередей. В обычном коде роутов пользуйтесь `request.audit()`:
   * он сам подставит адрес, идентификатор запроса и текущего пользователя.
   */
  fastify.decorate('audit', (record: TAuditRecord) => write(record));

  /**
   * Запись события из обработчика.
   *
   * Контекст запроса (id, ip, user-agent) и актор берутся автоматически:
   * то, что подставляется само, невозможно забыть указать. Явно переданные
   * поля имеют приоритет — это нужно для входа и восстановления пароля, где
   * currentUser ещё не существует, и для действий администратора над чужой
   * учёткой, где актор и цель — разные люди.
   */
  fastify.decorateRequest('audit', function (this: FastifyRequest, event: TAuditEvent): void {
    write({
      ...event,
      requestId: this.id,
      ip: this.ip,
      userAgent: this.headers['user-agent'] ?? null,
      actorUserId: event.actorUserId ?? this.currentUser?.id ?? null,
      actorRole: event.actorRole ?? this.currentUser?.role ?? null,
      companyId: event.companyId ?? this.currentUser?.companyId ?? null,
      sessionId: event.sessionId ?? this.currentUser?.sessionId ?? null,
    });
  });

  fastify.addHook('onClose', async () => {
    // allSettled, а не all: провалившиеся вставки уже обработаны в .catch,
    // и падение одной не должно мешать дождаться остальных.
    await Promise.allSettled([...inFlight]);
    await pool?.end();
  });

  done();
}

// fastify-plugin: без него декораторы остались бы внутри локального контекста
// плагина и не были бы видны ни в authRoutes, ни в защищённых маршрутах.
export default fp(auditPlugin, { name: 'audit' });
