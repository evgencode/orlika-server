import fs from 'node:fs';

import { siteConfig } from '../site.ts';

import type { PoolClient } from 'pg';
import type { FastifyInstance } from 'fastify';

export function sleep(ms: number) {
  return new Promise(resolve => {
    setTimeout(resolve, ms);
  });
}

// Функция для создания директорий с правильными правами
export const checkCreateDir = (dirPath: string) => {
  if (dirPath && !fs.existsSync(dirPath)) {
    // Создаем директории рекурсивно
    fs.mkdirSync(dirPath, { recursive: true });
    // Устанавливаем правильные права для директорий (775)
    fs.chmodSync(dirPath, 0o775);
  }
};

// Проверки пользователя
type CheckUserPropsType = {
  pg: FastifyInstance['pg'] | PoolClient;
  id: number;
  table: string;
  additionalFields?: string[];
};
export const getCheckUser = async <Add>({
  pg,
  id,
  table,
  additionalFields = [],
}: CheckUserPropsType) => {
  const checkUserRes = await pg.query<{ company_id: number } & Add>(
    `SELECT company_id ${additionalFields?.length ? `, ${additionalFields.join(', ')}` : ''} FROM ${table} WHERE id = $1`,
    [id],
  );
  return checkUserRes.rows[0];
};

// --- Таймзоны -------------------------------------------------------------

// IANA-таймзона по умолчанию (DEFAULT_TIMEZONE в config/site.ts): используется,
// если у компании не задана или невалидна таймзона, и проставляется компании
// при регистрации, если браузер не сообщил свою. Аналитика считает календарные периоды в таймзоне компании;
// это безопасный фолбэк.
//
// Функция, а не константа: siteConfig() читает process.env, а dotenv.config()
// вызывается в теле src/index.ts — то есть уже после того, как исполнились тела
// всех импортированных модулей. Константа на верхнем уровне модуля увидела бы
// пустое окружение (ровно так и вело себя прежнее process.env.DEFAULT_TZ).
export const getDefaultTimeZone = (): string => siteConfig().defaultTimezone;

// Проверка, что строка — валидное IANA-имя таймзоны (напр. 'Europe/Moscow',
// 'Europe/Berlin'). Иначе AT TIME ZONE упадёт в рантайме.
export const isValidTimeZone = (tz: unknown): tz is string => {
  if (typeof tz !== 'string' || !tz) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

type TQueryable = Pick<PoolClient, 'query'>;

let pgTimeZones: Promise<Set<string>> | undefined;

/**
 * Зона, которую можно записать в companies.timezone: из закрытого списка
 * (TIMEZONES в config/site.ts: Россия, Армения, Грузия, Сербия), валидна для
 * Intl и известна Postgres.
 *
 * Список закрытый: произвольная зона сдвинула бы границу суток в аналитике
 * куда угодно. Проверка по Node и Postgres нужна
 * потому, что у них разные копии tzdata: зону, которую принял Intl, но не знает
 * база, первый же отчёт уронит на AT TIME ZONE.
 *
 * Список зон Postgres читается один раз и кэшируется на процесс: он меняется
 * только с обновлением сервера БД. Неудачное чтение не кэшируется.
 */
export const isSupportedTimeZone = async (db: TQueryable, tz: unknown): Promise<boolean> => {
  if (!isValidTimeZone(tz) || !siteConfig().timezones.includes(tz)) return false;
  pgTimeZones ??= db
    .query<{ name: string }>('SELECT name FROM pg_timezone_names')
    .then(res => new Set(res.rows.map(row => row.name)))
    .catch((err: unknown) => {
      pgTimeZones = undefined;
      throw err;
    });
  return (await pgTimeZones).has(tz);
};

// Валидное значение таймзоны или дефолт.
export const normalizeTimeZone = (tz: unknown): string =>
  isValidTimeZone(tz) ? tz : getDefaultTimeZone();
