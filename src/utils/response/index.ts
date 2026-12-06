import { z } from 'zod';

import { parseIssue } from '../../i18n/issue.ts';

import type { TMsgParams, TServerKey } from '../../i18n/keys.ts';
import type { TLocalizedMessage, TResponse } from '../../models/response.ts';

/**
 * Ответы собираются из кодов, а не из текста: `message` заполняет хук
 * preSerialization (см. plugins/i18n.ts) по локали конкретного запроса.
 */

/** Одна ошибка поля: код + параметры. Текст подставится позже. */
export const fieldIssue = (code: TServerKey, params?: TMsgParams): TLocalizedMessage => ({
  code,
  params,
  message: '',
});

/**
 * Преобразует ошибку валидации Zod в объект вида { поле: [{ code, params }] }.
 * Сообщения схем хранят код перевода (см. i18n/issue.ts), поэтому здесь их
 * достаточно распарсить.
 */
export function getIssues(error: z.ZodError<unknown>): TResponse['issues'] {
  const fieldErrors = z.flattenError(error).fieldErrors as Record<string, string[] | undefined>;

  return Object.fromEntries(
    Object.entries(fieldErrors).map(([field, messages]) => [
      field,
      (messages ?? []).map(raw => {
        const { code, params } = parseIssue(raw);
        return { code, params, message: '' };
      }),
    ]),
  );
}

export type TDataResponse<T> = Partial<TResponse<T>> | undefined;

type TResponseProps<T> = {
  code?: TServerKey;
  params?: TMsgParams;
  data?: T;
};

export function response<T>({
  status,
  httpCode,
  code,
  params,
  issues,
  data,
}: Omit<TResponse<T>, 'message'>): TResponse<T> {
  return {
    status,
    httpCode,
    code,
    params,
    // Заполняется в preSerialization; здесь — только контракт типа.
    message: '',
    issues,
    data,
  };
}

export function successResponse<T = undefined>({
  code = 'common.ok',
  params,
  data,
}: TResponseProps<T> = {}) {
  return response({ status: 'success', httpCode: 200, code, params, data });
}

type TErrorResponseProps<T> = TResponseProps<T> & {
  httpCode?: number;
  issues?: TResponse['issues'];
};

export function errorResponse<T = undefined>({
  code = 'error.internal',
  httpCode = 500,
  params,
  issues,
  data,
}: TErrorResponseProps<T> = {}) {
  return response({ status: 'error', httpCode, code, params, issues, data });
}

export function validationErrorResponse<T = undefined>({
  issues,
  data,
}: {
  issues: TResponse['issues'];
  data?: T;
}) {
  return errorResponse({ httpCode: 400, code: 'error.validation', issues, data });
}

export function error400Response<T = undefined>({
  code = 'error.badRequest',
  params,
  data,
}: TResponseProps<T> = {}) {
  return errorResponse({ httpCode: 400, code, params, data });
}

export function error401Response<T = undefined>({
  code = 'error.unauthorized',
  params,
  data,
}: TResponseProps<T> = {}) {
  return errorResponse({ httpCode: 401, code, params, data });
}

export function error403Response<T = undefined>({
  code = 'error.forbidden',
  params,
  data,
}: TResponseProps<T> = {}) {
  return errorResponse({ httpCode: 403, code, params, data });
}

export function error404Response<T = undefined>({
  code = 'error.notFound',
  params,
  data,
}: TResponseProps<T> = {}) {
  return errorResponse({ httpCode: 404, code, params, data });
}

export function error409Response<T = undefined>({
  code = 'error.conflict',
  params,
  data,
}: TResponseProps<T> = {}) {
  return errorResponse({ httpCode: 409, code, params, data });
}

export function error413Response<T = undefined>({
  code = 'error.badRequest',
  params,
  data,
}: TResponseProps<T> = {}) {
  return errorResponse({ httpCode: 413, code, params, data });
}

/**
 * Ответ @fastify/rate-limit. Плагин ожидает объект со statusCode/error,
 * поэтому к нашему конверту добавляются его служебные поля.
 */
export function rateLimitResponse(after: string, code: TServerKey = 'error.rateLimit') {
  return {
    ...errorResponse({ httpCode: 429, code, params: { after } }),
    statusCode: 429,
    error: 'Too Many Requests',
  };
}
