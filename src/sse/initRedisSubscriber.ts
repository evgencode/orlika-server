// sse/redisSubscriber.ts
import { getServerT } from '../i18n';
import { getCompanyLocale } from '../i18n/companyLocale.ts';
import { localizeStatuses } from '../i18n/statuses.ts';

import { sseBroker } from './sseBroker';
import { APP_EVENT } from './utils.ts';

import type { FastifyInstance } from 'fastify';

export function initRedisSubscriber(fastify: FastifyInstance) {
  const subscriber = fastify.redis.duplicate();

  subscriber.subscribe(APP_EVENT);

  subscriber.on('message', async (channel: string, message: string) => {
    if (channel !== APP_EVENT) return;

    try {
      const { companyId, event, roles, excludeUserId } = JSON.parse(message);

      // Событие уходит всей компании сразу, локали конкретного получателя тут нет,
      // поэтому названия статусов рендерим на языке компании (companies.locale).
      // Машинный код статуса в payload не меняется — клиент может рисовать и по нему.
      const t = getServerT(await getCompanyLocale(fastify.pg, companyId));
      localizeStatuses(event?.payload, t);

      sseBroker.broadcast({ companyId, event, roles, excludeUserId });
    } catch (e: unknown) {
      const error = e as Error;
      fastify.log.error(error);
    }
  });

  fastify.addHook('onClose', async () => {
    await subscriber.quit();
  });
}
