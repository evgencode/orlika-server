import { getEmailT } from '../../i18n';
import { siteConfig } from '../../site.ts';

import type { TLocale } from '../../i18n/consts.ts';
import type { TEmailKey } from '../../i18n/keys.ts';

type GetEMailType =
  | 'register-code'
  | 'register-success'
  | 'restore-password'
  | 'restore-password-success';

/** Тексты писем живут в src/i18n/locales/<lng>/email.json. */
const EMAIL_KEYS: Record<GetEMailType, { subject: TEmailKey; text: TEmailKey }> = {
  'register-code': { subject: 'register.code.subject', text: 'register.code.text' },
  'register-success': { subject: 'register.success.subject', text: 'register.success.text' },
  'restore-password': { subject: 'restore.code.subject', text: 'restore.code.text' },
  'restore-password-success': {
    subject: 'restore.success.subject',
    text: 'restore.success.text',
  },
};

type GetEmailBodyPropsType = {
  type: GetEMailType;
  code?: string;
  locale: TLocale;
};

export const getEmailBody = ({ type, code, locale }: GetEmailBodyPropsType) => {
  const t = getEmailT(locale);
  const keys = EMAIL_KEYS[type];

  return {
    subject: t(keys.subject),
    // Ссылка в письме ведёт в приложение:
    // адрес берётся из конфигурации контура, а не из константы в коде.
    text: t(keys.text, { code, appUrl: siteConfig().appUrl }),
  };
};

type GetMailConfigType = {
  to: string;
  code?: string;
  type: GetEMailType;
  /** Язык письма: локаль компании получателя либо локаль запроса при регистрации. */
  locale: TLocale;
};

export const getMailConfig = ({ to, code, type, locale }: GetMailConfigType) => {
  return {
    from: `Orlika App <${process.env.SMTP_USER}>`,
    to,
    ...getEmailBody({ type, code, locale }),
  };
};

/** Порт по умолчанию: implicit TLS, как у большинства провайдеров. */
const DEFAULT_SMTP_PORT = 465;

const CONNECTION_TIMEOUT_MS = 12_000;
const GREETING_TIMEOUT_MS = 12_000;
const SOCKET_TIMEOUT_MS = 30_000;

/**
 * Настройки SMTP-транспорта.
 *
 * На DEV используется локальный maildev (`pnpm dlx maildev`), письма видны в
 * веб-интерфейсе http://localhost:1080. Он слушает 1025 без TLS и без AUTH,
 * поэтому в .env.development нужен SMTP_PORT=1025.
 *
 * SMTP_HOST задаётся именно как 127.0.0.1, а НЕ localhost. Nodemailer резолвит
 * имя сам — через dns.resolve4/resolve6, то есть запросом к DNS-серверу, минуя
 * hosts-файл. На Windows DNS про localhost ничего не знает и ответа не шлёт,
 * запрос повисает, а connectionTimeout это не ловит: сокет ещё не создан.
 * Для IP-адреса резолв не выполняется вовсе (см. shared/resolveHostname).
 *
 * Диагностика подключения: scripts/smtp-check.mjs.
 */
export const getSMTPConfig = () => {
  const port = parseInt(process.env.SMTP_PORT || String(DEFAULT_SMTP_PORT), 10);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  return {
    host: process.env.SMTP_HOST,
    port,
    secure: port === DEFAULT_SMTP_PORT, // implicit TLS только на 465
    // Явные таймауты вместо дефолтных (2 мин на connect, 10 мин на сокет):
    // недоступный SMTP не должен держать HTTP-запрос пользователя минутами,
    // лучше быстро отдать 500 и написать причину в лог.
    connectionTimeout: CONNECTION_TIMEOUT_MS,
    greetingTimeout: GREETING_TIMEOUT_MS,
    socketTimeout: SOCKET_TIMEOUT_MS,
    // auth передаётся, только когда креды заданы. Пустой auth nodemailer всё
    // равно отправит серверу, который анонсирует AUTH, и мы получим 535 вместо
    // внятного «переменные окружения не заполнены».
    ...(user && pass ? { auth: { user, pass } } : {}),
  };
};
