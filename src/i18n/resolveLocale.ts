import { getDefaultLocale, normalizeLocale } from './consts.ts';

import type { TLocale } from './consts.ts';
import type { IncomingHttpHeaders } from 'node:http';

/** Заголовок, который клиент проставляет из i18n.language. */
export const LOCALE_HEADER = 'x-locale';

/**
 * Разбор Accept-Language с учётом q-весов: 'en-US,en;q=0.9,ru;q=0.8'.
 * Возвращает первую поддерживаемую локаль по убыванию веса.
 */
const localeFromAcceptLanguage = (header: string | undefined): TLocale | undefined => {
  if (!header) return undefined;

  const candidates = header
    .split(',')
    .map(part => {
      const [tag, ...params] = part.trim().split(';');
      const qParam = params.find(p => p.trim().startsWith('q='));
      const q = qParam ? Number.parseFloat(qParam.trim().slice(2)) : 1;
      return { tag, q: Number.isFinite(q) ? q : 0 };
    })
    .filter(item => item.tag && item.q > 0)
    .sort((a, b) => b.q - a.q);

  for (const { tag } of candidates) {
    const locale = normalizeLocale(tag);
    if (locale) return locale;
  }

  return undefined;
};

/**
 * Локаль, которую клиент явно или неявно указал в заголовках: X-Locale -> Accept-Language.
 * Возвращает undefined, если заголовков нет или они не про поддерживаемые языки —
 * это позволяет отличить «клиент промолчал» от «клиент попросил дефолтный язык»
 * и подставить в таком случае язык компании (см. письма в routes/register).
 */
export const localeFromHeaders = (headers: IncomingHttpHeaders): TLocale | undefined => {
  const explicit = normalizeLocale(headers[LOCALE_HEADER]);
  if (explicit) return explicit;

  const acceptLanguage = headers['accept-language'];
  return localeFromAcceptLanguage(
    Array.isArray(acceptLanguage) ? acceptLanguage[0] : acceptLanguage,
  );
};

/**
 * Локаль запроса: X-Locale -> Accept-Language -> DEFAULT_LOCALE.
 * companies.locale здесь намеренно не используется — это стоило бы запроса в БД
 * на каждый HTTP-запрос, а браузер всегда присылает хотя бы Accept-Language.
 * Для писем и других внезапросных сценариев см. getCompanyLocale().
 */
export const resolveLocale = (headers: IncomingHttpHeaders): TLocale =>
  localeFromHeaders(headers) ?? getDefaultLocale();
