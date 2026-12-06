import type ruEmail from './locales/ru/email.json';
import type ruServer from './locales/ru/server.json';

/**
 * Типы ключей переводов выводятся из русских словарей — они источник правды.
 * Опечатка в коде сообщения падает на компиляции, а не в рантайме пустой строкой.
 */

/** Суффиксы плюрализации i18next: ключ 'error.zone.limit_few' — это ключ 'error.zone.limit'. */
type TPluralSuffix = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other';

type StripPlural<S> = S extends `${infer Base}_${TPluralSuffix}` ? Base : S;

type Paths<T> = T extends string
  ? never
  : {
      [K in keyof T & string]: T[K] extends string ? K : `${K}.${Paths<T[K]> & string}`;
    }[keyof T & string];

/** Все допустимые коды сообщений API (неймспейс `server`). */
export type TServerKey = StripPlural<Paths<typeof ruServer>>;

/** Все допустимые ключи писем (неймспейс `email`). */
export type TEmailKey = StripPlural<Paths<typeof ruEmail>>;

/** Параметры интерполяции: {{max}}, {{count}}, {{after}} и т.п. */
export type TMsgParams = Record<string, string | number | boolean | null | undefined>;

/**
 * Сущности, для которых в словаре есть пара `validation.<entity>.required` и
 * `validation.<entity>.max`. Используется фабриками zod-схем, чтобы нельзя было
 * передать сущность, у которой нет перевода.
 */
type ExtractRequiredEntity<T> = T extends `validation.${infer E}.required` ? E : never;
type ExtractMaxEntity<T> = T extends `validation.${infer E}.max` ? E : never;

export type TValidationEntity = ExtractRequiredEntity<TServerKey> & ExtractMaxEntity<TServerKey>;
export type TValidationMaxEntity = ExtractMaxEntity<TServerKey>;
