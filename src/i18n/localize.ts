import { localizeStatuses } from './statuses.ts';

import type { TServerT } from './index.ts';
import type { TServerKey } from './keys.ts';
import type { TLocalizedMessage, TResponse } from '../models/response.ts';

const isEnvelope = (payload: unknown): payload is TResponse<unknown> => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  const candidate = payload as Partial<TResponse<unknown>>;
  return (
    typeof candidate.httpCode === 'number' &&
    (candidate.status === 'success' || candidate.status === 'error')
  );
};

const renderIssue = (issue: TLocalizedMessage, t: TServerT): TLocalizedMessage => ({
  ...issue,
  message: issue.message || t(issue.code as TServerKey, issue.params),
});

/**
 * Единственное место, где ответ превращается из кодов в текст.
 *
 * Вызывается из хука preSerialization, поэтому роутам не нужно тащить в себя
 * `request.t` — они возвращают только коды, а забыть локализацию невозможно.
 * Всё, что не похоже на наш конверт ответа (сырые массивы, потоки SSE и т.п.),
 * проходит насквозь без изменений.
 */
export const localizeResponse = (payload: unknown, t: TServerT): unknown => {
  if (!isEnvelope(payload)) return payload;

  const localized: TResponse<unknown> = { ...payload };

  if (payload.code) {
    localized.message = t(payload.code, payload.params);
  }

  if (payload.issues) {
    const issues: Record<string, TLocalizedMessage[]> = {};
    const legacy: Record<string, string[]> = {};

    for (const [field, list] of Object.entries(payload.issues)) {
      if (!list?.length) continue;
      const rendered = list.map(issue => renderIssue(issue, t));
      issues[field] = rendered;
      legacy[field] = rendered.map(issue => issue.message);
    }

    localized.issues = issues;
    // Совместимость со старым клиентом: он читает плоские строки.
    localized.validationErrors = { ...legacy, ...(payload.validationErrors ?? {}) };
  }

  // Названия статусов заказов и позиций: в SQL их больше нет, собираем по словарю.
  localizeStatuses(localized.data, t);

  return localized;
};
