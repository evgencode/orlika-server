/**
 * Словарь событий журнала аудита.
 *
 * Набор намеренно закрытый и плоский: строки попадают в audit.audit_log
 * как есть, и по ним потом строятся выборки для отчёта в РКН. Свободная
 * строка вместо константы означает, что событие однажды напишут с опечаткой
 * и оно потеряется в выборке ровно тогда, когда понадобится.
 *
 * Именование: `<домен>.<сущность>.<что произошло>`, прошедшее время.
 * Префикс позволяет выбирать группой: `WHERE event_type LIKE 'auth.%'`.
 */
export const AUDIT_EVENT = {
  /** ── Аутентификация ────────────────────────────────────── */
  /** Успешный вход. Единственное место, где фиксируется начало сессии. */
  LOGIN_SUCCESS: 'auth.login.success',
  /** Неудачный вход. Основной материал для детекта перебора. */
  LOGIN_FAILURE: 'auth.login.failure',
  LOGOUT: 'auth.logout',
  /**
   * Прежняя сессия вытеснена новым входом.
   *
   * Модель «одно устройство на пользователя» (ключ session:<id> в Redis один,
   * см. handleTokens) делает увод пароля НАБЛЮДАЕМЫМ: злоумышленник, войдя,
   * физически выбивает владельца, и тот идёт логиниться заново. При обычной
   * многосессионной модели такой вход не оставил бы следа вовсе.
   *
   * Событие пишется на ВЫТЕСНЕННУЮ сессию: поиск по её session_id должен
   * упираться в строку, объясняющую, почему сеанс оборвался. Идентификатор
   * новой сессии — в details.replacedBy.
   */
  SESSION_EVICTED: 'auth.session.evicted',
  /** Обновление пары токенов — продление доступа без ввода пароля. */
  TOKEN_REFRESHED: 'auth.token.refreshed',
  /**
   * Отказ в обновлении токена. Важнее, чем кажется: сюда попадает попытка
   * воспользоваться украденным или отозванным refresh-токеном.
   */
  TOKEN_REJECTED: 'auth.token.rejected',
  /**
   * Отказ в доступе к защищённому ресурсу (403). Штатная работа проверок
   * прав, но всплеск таких записей от одного актора — сигнал разведки.
   */
  ACCESS_DENIED: 'auth.access.denied',

  /** ── Учётная запись владельца компании ─────────────────── */
  REGISTER_REQUESTED: 'account.register.requested',
  REGISTER_COMPLETED: 'account.register.completed',
  PASSWORD_RESET_REQUESTED: 'account.password.reset.requested',
  PASSWORD_RESET_COMPLETED: 'account.password.reset.completed',

  /** ── Действия с ПДн сотрудников ────────────────────────── */
  USER_CREATED: 'user.created',
  USER_UPDATED: 'user.updated',
  /** Отдельно от USER_UPDATED: смена роли — это изменение объёма доступа. */
  USER_ROLE_CHANGED: 'user.role.changed',
  USER_ACTIVATION_CHANGED: 'user.activation.changed',
  USER_DELETED: 'user.deleted',
  USER_IMAGE_UPLOADED: 'user.image.uploaded',
  USER_IMAGE_DELETED: 'user.image.deleted',

  /** ── Прочее ────────────────────────────────────────────── */
  /** Обращение в поддержку: содержит телефон и произвольный текст. */
  SUPPORT_CREATED: 'support.created',
} as const;

export type TAuditEventType = (typeof AUDIT_EVENT)[keyof typeof AUDIT_EVENT];

/** Чем закончилось событие. Соответствует CHECK-констрейнту в миграции. */
export type TAuditResult = 'success' | 'failure' | 'denied';

/**
 * Событие в том виде, в каком его передаёт прикладной код.
 *
 * Полей про запрос (request_id, ip, user-agent) здесь нет намеренно: их
 * подставляет `request.audit()` из самого запроса, чтобы каждый вызывающий
 * не таскал их руками и не мог забыть.
 */
export type TAuditEvent = {
  eventType: TAuditEventType;
  /** По умолчанию 'success'. */
  result?: TAuditResult;
  /**
   * Актор. Если не задан — подставляется из request.currentUser.
   * Задавать явно нужно там, где currentUser ещё нет: вход, регистрация,
   * восстановление пароля.
   */
  actorUserId?: number | null;
  actorRole?: string | null;
  actorLogin?: string | null;
  companyId?: number | null;
  sessionId?: string | null;
  /** Над чем совершено действие: 'user', 'company', 'support'. */
  targetType?: string | null;
  targetId?: string | number | null;
  /** Сколько записей с ПДн затронуто. */
  affectedCount?: number | null;
  /**
   * Подробности. Пароли, токены и коды подтверждения сюда класть нельзя —
   * такие ключи вычищаются, но полагаться на это как на защиту не стоит.
   */
  details?: Record<string, unknown>;
};

/**
 * Событие вместе с контекстом запроса — то, что реально ложится в строку
 * таблицы. Прикладной код этот тип почти не использует: контекст подставляет
 * `request.audit()`. Он нужен для записи вне запроса (фоновые задачи).
 */
export type TAuditRecord = TAuditEvent & {
  requestId?: string | null;
  ip?: string | null;
  userAgent?: string | null;
};
