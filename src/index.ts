import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import dotenv from 'dotenv';
import Fastify from 'fastify';

import { authRoutes } from './routes/auth';
import { siteConfig } from './site.ts';
import { errorResponse, validationErrorResponse, error404Response } from './utils/response';
import { initVendorPlugins } from './plugins/vendors.ts';
import i18nPlugin from './plugins/i18n.ts';
import auditPlugin from './plugins/audit.ts';
import protectedRoutesPlugin from './plugins/protecterRoutes.ts';
import { registerRoutes } from './routes/register';
import { publicRoutes } from './routes/public';
// SSE
import { initRedisSubscriber } from './sse/initRedisSubscriber.ts';
import { startSSEHeartbeat } from './sse/startSSEHeartbeat.ts';

import type { FastifyRequest, FastifyReply, FastifyError } from 'fastify';
import type { TLocalizedMessage, TResponse } from './models/response.ts';

// Файлы, которые создаёт приложение при загрузке в STATIC_DIR, должны быть
// доступны для чтения группе nginx (каталог STATIC_DIR — setgid, группа nginx).
// umask 002 => каталоги 775, файлы 664 (группа получает чтение/запись).
process.umask(0o002);

const PORT = process.env.PORT ? Number(process.env.PORT) : 4000;
const mode = process.env.NODE_ENV || 'production';
// подгружаем файл с ENV переменными для dev и prod
dotenv.config({ path: `.env.${mode}` });

const site = siteConfig();

const genReqId = (req: { headers: Record<string, string | string[] | undefined> }): string => {
  const incoming = req.headers['x-request-id'];
  const value = Array.isArray(incoming) ? incoming[0] : incoming;
  // Заголовок приходит снаружи — ограничиваем длину и набор символов, чтобы
  // произвольная строка клиента не попала в логи и в колонку request_id.
  if (value && /^[\w-]{1,64}$/.test(value)) return value;
  return crypto.randomUUID();
};

const fastify = Fastify({
  logger: true, // Доверяем только локальному петлевому интерфейсу (или IP контейнера Nginx)
  trustProxy: '127.0.0.1',
  genReqId,
});

fastify.register(i18nPlugin);

// Vendor plugins
initVendorPlugins(fastify);

fastify.register(auditPlugin);

const METHODS_WITHOUT_BODY = ['DELETE', 'GET', 'HEAD', 'OPTIONS'];

/** Ошибка разбора тела в том же виде, в каком её отдаёт сам Fastify. */
const bodyParseError = (code: string, message: string) =>
  Object.assign(new Error(message), { statusCode: 400, code }) as FastifyError;

fastify.addContentTypeParser<string>(
  'application/json',
  { parseAs: 'string' },
  (request, body, done) => {
    if (body === '') {
      if (METHODS_WITHOUT_BODY.includes(request.method)) {
        done(null, undefined);
        return;
      }

      done(bodyParseError('FST_ERR_CTP_EMPTY_JSON_BODY', 'Body cannot be empty'), undefined);
      return;
    }

    try {
      done(null, JSON.parse(body));
    } catch {
      done(bodyParseError('FST_ERR_CTP_INVALID_JSON_BODY', 'Invalid JSON body'), undefined);
    }
  },
);

// XSS protection
fastify.addHook('onSend', (_request, reply, _payload, done) => {
  reply.header('Content-Security-Policy', "default-src 'self'; script-src 'self'");
  done();
});
// ROUTES
fastify.get('/', function (_, reply) {
  reply.send({ Orlika: 'Greetings from the Orlika API' });
});

fastify.register(authRoutes);
fastify.register(registerRoutes);
// Публичные маршруты без авторизации (QR-меню гостя)
fastify.register(publicRoutes, { prefix: '/public' });
fastify.register(protectedRoutesPlugin, { prefix: '/api' });

fastify.setNotFoundHandler(function (_request, reply) {
  reply.code(404).send(error404Response());
});

// Хук onError для обработки ошибок
fastify.setErrorHandler((error: FastifyError, request: FastifyRequest, reply: FastifyReply) => {
  const httpCode = error.statusCode || 500;

  if (error.validation) {
    const issues = error.validation.reduce((acc: Record<string, TLocalizedMessage[]>, err: any) => {
      const field = String(err.instancePath || '').replace('/', '') || 'unknown';
      acc[field] ??= [];
      acc[field].push({ code: 'error.validation', message: err.message ?? '' });
      return acc;
    }, {}) as TResponse['issues'];

    return reply.status(400).send(validationErrorResponse({ issues }));
  }

  if (httpCode >= 500) {
    fastify.log.error(error, 'unknown internal error');
    return reply.status(httpCode).send(errorResponse({ httpCode }));
  }

  fastify.log.warn(
    { code: error.code, method: request.method, url: request.url, err: error },
    'client error',
  );
  return reply.status(httpCode).send(errorResponse({ httpCode, code: 'error.badRequest' }));
});

fastify.addHook('onReady', function (done) {
  const staticDir = process.env.STATIC_DIR;
  if (staticDir) {
    // path.resolve нормализует случайные ../ в значении переменной окружения
    const resolvedDir = path.resolve(staticDir);
    if (!fs.existsSync(resolvedDir)) {
      fs.mkdirSync(resolvedDir, { recursive: true });
    }
  }
  done();
});

fastify.ready(err => {
  if (err) throw err;

  initRedisSubscriber(fastify);
  startSSEHeartbeat();
});

fastify.listen({ port: PORT, host: '127.0.0.1' }, function (err, _address) {
  if (err) {
    fastify.log.error(err);
    process.exit(1);
  }
  console.log(`The server is running on http://localhost:${PORT}`);

  console.log(
    `Domain: ${site.domain}, app: ${site.appUrl}, ` +
      `cookie: ${site.cookieDomain}, origins: ${site.corsOrigins.join(', ')}`,
  );
});
