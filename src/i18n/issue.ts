import type { TMsgParams, TServerKey } from './keys.ts';

/**
 * zod-схемы — модульные константы, `t` в них не передать: они создаются один раз
 * на старте, а локаль известна только в момент запроса. Поэтому в message схемы
 * кладём не текст, а код перевода (+ параметры интерполяции), а рендер делает
 * хук preSerialization уже с локалью конкретного запроса.
 *
 * Формат: `code` либо `code|{"max":64}` — читаемо в логах и в отладке.
 */
const SEPARATOR = '|';

export const issue = (code: TServerKey, params?: TMsgParams): string =>
  params ? `${code}${SEPARATOR}${JSON.stringify(params)}` : code;

export type TParsedIssue = { code: string; params?: TMsgParams };

export const parseIssue = (raw: string): TParsedIssue => {
  const index = raw.indexOf(SEPARATOR);
  if (index === -1) return { code: raw };

  try {
    return { code: raw.slice(0, index), params: JSON.parse(raw.slice(index + 1)) as TMsgParams };
  } catch {
    // Строка с '|' — не наш формат (например, чужое сообщение из AJV). Отдаём как есть.
    return { code: raw };
  }
};
