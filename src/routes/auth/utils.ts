import crypto from 'crypto';

import { createToken } from '../../utils/auth/session.ts';
import { siteConfig } from '../../site.ts';

import type { FastifyInstance } from 'fastify';
import type { CookieSerializeOptions } from '@fastify/cookie';
import type { TSessionPayload } from '../../utils/auth/session.ts';

const cookieTTL = 604800000; // 7d
const accessTokenExpiresIn = '2d';
const refreshTokenExpiresIn = '14d';
export const csrfTokenRedisTTL = 604800; // 7d

type TGetTokensProps = {
  payload: Omit<TSessionPayload, 'sessionId'>;
  fastify: FastifyInstance;
  sessionId?: string;
  csrfToken?: string;
};
export async function handleTokens({
  payload: { id, companyId, role },
  fastify,
  sessionId: existingSessionId,
  csrfToken: existingCsrfToken,
}: TGetTokensProps) {
  const isProd = process.env.NODE_ENV === 'production';
  // Создание JWT
  const csrfToken = existingCsrfToken ?? crypto.randomUUID();
  const sessionId = existingSessionId ?? crypto.randomUUID();
  const tokenData = { id, companyId, role, sessionId };
  const accessToken = createToken<TSessionPayload>(tokenData, { expiresIn: accessTokenExpiresIn });
  const refreshToken = createToken<TSessionPayload>(tokenData, {
    expiresIn: refreshTokenExpiresIn,
  });
  const expires = new Date(Date.now() + cookieTTL); // 7 days
  const cookieOptions = {
    httpOnly: true,
    secure: isProd,
    expires,
    path: '/',
    domain: isProd ? siteConfig().cookieDomain : undefined,
    sameSite: 'lax',
  } as CookieSerializeOptions;

  // Сохранение CSRF-токена в Redis с TTL 7 дней
  await fastify.redis.set(`csrf:${id}`, csrfToken, 'EX', csrfTokenRedisTTL);
  // Сохранение токена сессии в redis
  await fastify.redis.set(`session:${id}`, sessionId, 'EX', csrfTokenRedisTTL);

  return { accessToken, refreshToken, csrfToken, sessionId, cookieOptions };
}
