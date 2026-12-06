import fp from 'fastify-plugin';
import { createTransport } from 'nodemailer';

import { getSMTPConfig } from '../routes/register/utils.ts';

import type { FastifyInstance } from 'fastify';

/**
 * Плагин почты.
 *
 * transporter создаётся ОДИН раз при старте приложения и декорируется на
 * инстанс Fastify как `fastify.nodemailer`. Дальше во всех роутах он
 * переиспользуется через `fastify.nodemailer.sendMail(...)` — без пересоздания
 * на каждый запрос.
 *
 * pool: true включает keep-alive пул SMTP-соединений, что ускоряет отправку.
 * При остановке приложения пул корректно закрывается в хуке onClose.
 */
export default fp(
  function mailerPlugin(fastify: FastifyInstance, _opts: unknown, done: () => void) {
    const transporter = createTransport({
      pool: true,
      maxConnections: 5,
      ...getSMTPConfig(),
    });

    fastify.decorate('nodemailer', transporter);

    fastify.addHook('onClose', (_instance, hookDone) => {
      transporter.close();
      hookDone();
    });

    done();
  },
  { name: 'mailer' },
);
