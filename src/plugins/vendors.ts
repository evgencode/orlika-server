import fastifyJwt from '@fastify/jwt';
import fastifyCookie from '@fastify/cookie';
import fastifyRedis from '@fastify/redis';
import fastifyPostgres from '@fastify/postgres';
import fastifyCors from '@fastify/cors';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyMultipart from '@fastify/multipart';
import pg from 'pg';

import { siteConfig } from '../site.ts';
import { rateLimitResponse } from '../utils/response';

import mailerPlugin from './mailer.ts';

import type { FastifyInstance } from 'fastify';

export function initVendorPlugins(fastify: FastifyInstance) {
  // REDIS плагин
  const redisHost = process.env.REDIS_HOST;
  const redisPort = Number(process.env.REDIS_PORT);
  const redisPassword = process.env.REDIS_PASSWORD;

  if (redisHost && redisPort && redisPassword) {
    fastify.register(fastifyRedis, {
      host: redisHost,
      port: redisPort,
      password: redisPassword,
    });
  }
  // Postgres плагин
  fastify.register(fastifyPostgres, {
    connectionString: process.env.DATABASE_URL,
    max: 10, // максимальное количество соединений в пуле
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000, // время простоя перед закрытием соединения
  });
  // Настраиваем парсер: 1700 — это OID для типа NUMERIC
  pg.types.setTypeParser(1700, val => {
    return val === null ? null : parseFloat(val);
  });
  // JWT плагин
  if (!process.env.JWT_SECRET) {
    throw new Error('FATAL: JWT_SECRET is not defined in environment variables!');
  }
  fastify.register(fastifyJwt, { secret: process.env.JWT_SECRET });

  fastify.register(fastifyCors, {
    origin: siteConfig().corsOrigins,
    credentials: true,
    allowedHeaders: ['Authorization', 'X-CSRF-Token', 'Content-Type', 'Accept', 'X-Locale'],
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'], // Добавьте OPTIONS
    preflightContinue: false, // Fastify сам ответит на OPTIONS
  });

  // Cookie плагин
  fastify.register(fastifyCookie, { logLevel: 'error' });

  fastify.register(fastifyRateLimit, {
    max: 60, // Лимит запросов
    timeWindow: '1 minute', // На минуту
    redis: fastify.redis, // Используем существующий Redis
    // Единый конверт ответа + локализация (см. utils/response/rateLimitResponse)
    errorResponseBuilder: (_request, context) => rateLimitResponse(context.after),
  });

  const maxFileSize = Number(process.env.STATIC_MAX_FILE_SIZE);
  const maxFilesLimit = Number(process.env.MAX_FILES_LIMIT);
  // multipart для загрузки файлов
  fastify.register(fastifyMultipart, {
    limits: {
      fileSize: maxFileSize * 1024 * 1024, // 4MB
      files: maxFilesLimit,
      fields: 10,
      fieldSize: 2024,
    },
  });

  // Почтовый плагин: единый переиспользуемый transporter с пулом соединений.
  fastify.register(mailerPlugin);
}
