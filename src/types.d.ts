import 'fastify';
import type { onRequestHookHandler } from 'fastify';
import type { Transporter } from 'nodemailer';
import type { TSessionPayload } from './utils/auth/session.ts';
import type { TLocale, TServerT } from './i18n';
import type { TAuditEvent, TAuditRecord } from './models/audit.ts';

declare module 'fastify' {
  interface FastifyRequest {
    currentUser?: TSessionPayload;
    // Локаль запроса: X-Locale -> Accept-Language -> DEFAULT_LOCALE (см. plugins/i18n.ts)
    locale: TLocale;
    // Переводчик ответов API для локали запроса
    t: TServerT;
    /**
     * Запись события в журнал аудита (см. plugins/audit.ts).
     * Не возвращает промис намеренно: вызов не должен задерживать ответ,
     * и `await` перед ним был бы ошибкой, а не улучшением.
     */
    audit(event: TAuditEvent): void;
  }
  interface FastifyInstance {
    // Регистрируем ваш кастомный хук в интерфейсе
    authOnRequestHook: onRequestHookHandler;
    // Также добавим метод broadcast, который мы создали в предыдущем шаге
    broadcast(companyId: number, data: any): void;
    // Единый переиспользуемый nodemailer transporter (см. plugins/mailer.ts)
    nodemailer: Transporter;
    /**
     * Запись в журнал аудита вне контекста запроса (фоновые задачи).
     * В роутах используйте request.audit — он подставляет ip и актора сам.
     */
    audit(record: TAuditRecord): void;
  }
}
