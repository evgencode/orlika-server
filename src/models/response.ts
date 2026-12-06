import type { TMsgParams, TServerKey } from '../i18n/keys.ts';

/**
 * Локализуемая единица ответа: стабильный код + параметры интерполяции +
 * отрендеренный сервером текст.
 *
 * Клиент показывает `t(code, { ...params, defaultValue: message })`:
 * код — контракт, message — фолбэк (если клиент не знает ключа) и текст для логов,
 * писем и сторонних потребителей API.
 */
export type TLocalizedMessage = {
  code: string;
  params?: TMsgParams;
  message: string;
};

export type TResponse<T = undefined> = {
  status: 'success' | 'error';
  httpCode: number;
  /** Код сообщения, см. src/i18n/locales/ru/server.json */
  code: TServerKey;
  params?: TMsgParams;
  /** Заполняется хуком preSerialization по code+params и локали запроса. */
  message: string;
  /** Ошибки валидации по полям в виде кодов. */
  issues?: Record<string, TLocalizedMessage[] | undefined>;
  /**
   * @deprecated Оставлено для обратной совместимости на время миграции клиента:
   * заполняется автоматически отрендеренными текстами из `issues`.
   * Удалить после того, как клиент перейдёт на `issues`.
   */
  validationErrors?: Record<string, string[] | undefined>;
  data?: T;
};

export type TErrorResponse<T = undefined> = TResponse<T> & {
  status: 'error';
};
