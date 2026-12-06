import { getDefaultLocale, normalizeLocale } from './consts.ts';

import type { TLocale } from './consts.ts';
import type { FastifyInstance } from 'fastify';
import type { PoolClient } from 'pg';

type TPg = FastifyInstance['pg'] | PoolClient;

/**
 * Локаль компании нужна там, где HTTP-заголовков нет: письма, SSE-рассылки,
 * вебхуки, генерация демо-данных. Значение меняется крайне редко, поэтому
 * кэшируем в памяти процесса на короткий TTL, чтобы не ходить в БД на каждое письмо.
 */
const TTL_MS = 5 * 60 * 1000;

const cache = new Map<number, { locale: TLocale; expiresAt: number }>();

export const invalidateCompanyLocale = (companyId: number) => {
  cache.delete(companyId);
};

export const getCompanyLocale = async (pg: TPg, companyId: number): Promise<TLocale> => {
  const cached = cache.get(companyId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.locale;
  }

  try {
    const res = await pg.query<{ locale: string | null }>(
      'SELECT locale FROM companies WHERE id = $1',
      [companyId],
    );
    const locale = normalizeLocale(res.rows[0]?.locale) ?? getDefaultLocale();
    cache.set(companyId, { locale, expiresAt: Date.now() + TTL_MS });
    return locale;
  } catch {
    // Локаль — не критичный для запроса атрибут: молча падаем на дефолт.
    return getDefaultLocale();
  }
};

/**
 * Локаль пользователя по его email — для писем восстановления пароля,
 * когда компания заранее неизвестна.
 */
export const getLocaleByEmail = async (pg: TPg, email: string): Promise<TLocale> => {
  try {
    const res = await pg.query<{ locale: string | null }>(
      `SELECT c.locale
         FROM users u
         JOIN companies c ON c.id = u.company_id
        WHERE u.username = $1
        LIMIT 1`,
      [email.toLowerCase()],
    );
    return normalizeLocale(res.rows[0]?.locale) ?? getDefaultLocale();
  } catch {
    return getDefaultLocale();
  }
};
