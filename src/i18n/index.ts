import i18next from 'i18next';

import { FALLBACK_LOCALE, getDefaultLocale, SUPPORTED_LOCALES } from './consts.ts';
import enEmail from './locales/en/email.json';
import enServer from './locales/en/server.json';
import ruEmail from './locales/ru/email.json';
import ruServer from './locales/ru/server.json';

import type { TLocale } from './consts.ts';
import type { TEmailKey, TMsgParams, TServerKey } from './keys.ts';

export type { TLocale } from './consts.ts';
export type { TEmailKey, TMsgParams, TServerKey } from './keys.ts';

/**
 * Функция перевода с типизированными ключами. i18next возвращает `any`-подобный
 * тип, поэтому оборачиваем его в узкий контракт: только наши ключи, только строка.
 */
export type TServerT = (key: TServerKey, params?: TMsgParams) => string;
export type TEmailT = (key: TEmailKey, params?: TMsgParams) => string;

export const NS_SERVER = 'server';
export const NS_EMAIL = 'email';

const i18n = i18next.createInstance();

let initPromise: Promise<unknown> | undefined;

/**
 * Инициализация i18next. Ресурсы подключаются статически (JSON бандлится вместе
 * с кодом), поэтому инициализация фактически синхронна и не ходит в файловую
 * систему — это важно для production-сборки pkgroll, где src/ рядом нет.
 */
export const initI18n = () => {
  initPromise ??= i18n.init({
    lng: getDefaultLocale(),
    fallbackLng: FALLBACK_LOCALE,
    supportedLngs: SUPPORTED_LOCALES,
    ns: [NS_SERVER, NS_EMAIL],
    defaultNS: NS_SERVER,
    // Ответы API и письма — не HTML-контекст, экранирование только мешает.
    interpolation: { escapeValue: false },
    resources: {
      en: { [NS_SERVER]: enServer, [NS_EMAIL]: enEmail },
      ru: { [NS_SERVER]: ruServer, [NS_EMAIL]: ruEmail },
    },
  });

  return initPromise;
};

/** Переводчик ответов API для конкретной локали. */
export const getServerT = (locale: TLocale): TServerT =>
  i18n.getFixedT(locale, NS_SERVER) as unknown as TServerT;

/** Переводчик писем для конкретной локали. */
export const getEmailT = (locale: TLocale): TEmailT =>
  i18n.getFixedT(locale, NS_EMAIL) as unknown as TEmailT;
