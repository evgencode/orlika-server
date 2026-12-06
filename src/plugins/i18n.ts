import fp from 'fastify-plugin';

import { getServerT, initI18n } from '../i18n';
import { localizeResponse } from '../i18n/localize.ts';
import { LOCALE_HEADER, resolveLocale } from '../i18n/resolveLocale.ts';

import type { FastifyInstance } from 'fastify';

/**
 * i18n-плагин.
 *
 * 1. onRequest — определяет локаль запроса и кладёт в request.locale/request.t.
 * 2. preSerialization — заполняет message в конверте ответа по code+params.
 *
 * Благодаря (2) роуты возвращают только коды и не знают про переводы вообще.
 * Плагин должен регистрироваться первым: его onRequest обязан отработать до
 * хуков rate-limit и авторизации, которые тоже отвечают локализованным текстом.
 */
async function i18nPlugin(fastify: FastifyInstance) {
  await initI18n();

  fastify.decorateRequest('locale', 'ru');
  fastify.decorateRequest('t', null as never);

  fastify.addHook('onRequest', (request, reply, done) => {
    request.locale = resolveLocale(request.headers);
    request.t = getServerT(request.locale);

    reply.header('Content-Language', request.locale);
    // Ответ зависит от языковых заголовков — иначе nginx/CDN отдаст чужой язык.
    reply.header('Vary', `${LOCALE_HEADER}, Accept-Language`);
    done();
  });

  fastify.addHook('preSerialization', (request, _reply, payload, done) => {
    // Запросы, отклонённые до onRequest (напр. некорректный HTTP), могут не иметь t.
    const t = request.t ?? getServerT(request.locale ?? 'ru');
    done(null, localizeResponse(payload, t));
  });
}

export default fp(i18nPlugin, { name: 'i18n' });
