/**
 * Поддерживаемые локали сервера.
 *
 * Порядок разрешения локали запроса (см. resolveLocale.ts):
 *   1. заголовок X-Locale        — язык, который прямо сейчас выбран в UI клиента;
 *   2. заголовок Accept-Language — сторонние потребители API, SSR, браузер по умолчанию;
 *   3. DEFAULT_LOCALE            — переменная окружения;
 *   4. FALLBACK_LOCALE           — язык, на котором гарантированно есть все ключи.
 *
 * Для внезапросных сценариев (письма, SSE-рассылки, вебхуки) заголовков нет —
 * там локаль берётся из companies.locale (см. companyLocale.ts).
 */
export const SUPPORTED_LOCALES = ['en', 'ru'] as const;

export type TLocale = (typeof SUPPORTED_LOCALES)[number];

/**
 * Язык-источник ключей: в нём всегда есть все переводы, и он же — язык по
 * умолчанию, когда клиент не сказал ничего внятного о своём языке.
 */
export const FALLBACK_LOCALE: TLocale = 'en';

export const isLocale = (value: unknown): value is TLocale =>
  typeof value === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(value);

/**
 * Читается лениво: dotenv.config() в index.ts выполняется уже после того,
 * как модули проинициализированы, поэтому значение нельзя фиксировать в константе.
 */
export const getDefaultLocale = (): TLocale =>
  isLocale(process.env.DEFAULT_LOCALE) ? process.env.DEFAULT_LOCALE : FALLBACK_LOCALE;

/**
 * Приводит 'ru-RU', 'RU', 'en_US' к поддерживаемой локали или undefined.
 */
export const normalizeLocale = (value: unknown): TLocale | undefined => {
  if (typeof value !== 'string') return undefined;
  const primary = value.trim().toLowerCase().split(/[_-]/)[0];
  return isLocale(primary) ? primary : undefined;
};
