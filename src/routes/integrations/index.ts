import { type FastifyInstance } from 'fastify';

import {
  error400Response,
  error403Response,
  errorResponse,
  rateLimitResponse,
  successResponse,
} from '../../utils/response';
import { validateWebhookUrl } from '../../utils/ssrf.ts';

import { buildWebhookBody } from './webhookTemplate.ts';
import { buildBackendWebhookHeaders } from './utils.ts';

import type { TDataResponse } from '../../utils/response';
import type {
  WebhookEventType,
  WebhookIntegrationFormType,
  WebhookIntegrationType,
  WebhookTestResultType,
} from './types';
import type { TSessionPayload } from '../../utils/auth/session.ts';

export function adminIntegrationsRoutes(fastify: FastifyInstance) {
  /**
   * 1. Получение интеграции компании
   * GET /webhook
   */
  fastify.get<{
    Reply: TDataResponse<{ integration: WebhookIntegrationType | null }>;
  }>('/webhook', async (request, reply) => {
    const currentUser = request.currentUser as TSessionPayload;
    if (!currentUser?.id || currentUser.role !== 'admin') {
      return reply.status(403).send(error403Response());
    }

    const companyId = currentUser.companyId;
    if (!companyId) {
      return reply.status(400).send(error400Response({ code: 'error.company.notFound' }));
    }

    // Получаем основную запись интеграции
    const integrationResult = await fastify.pg.query(
      `SELECT id, name, url, body_template, token, is_custom_template 
         FROM integrations 
         WHERE company_id = $1`,
      [companyId],
    );

    if (integrationResult.rowCount === 0) {
      return reply.send(successResponse({ data: { integration: null } }));
    }

    const integrationRow = integrationResult.rows[0];

    // Получаем активные события для этой интеграции
    const eventsResult = await fastify.pg.query(
      `SELECT os.status 
         FROM integration_events ie
         JOIN order_status os ON ie.order_status_id = os.id
         WHERE ie.integration_id = $1`,
      [integrationRow.id],
    );

    // Маппим статусы из БД обратно в формат WebhookEventType (например, 'done' -> 'order.done')
    const events: WebhookEventType[] = eventsResult.rows.map(
      row => `order.${row.status}` as WebhookEventType,
    );

    const integration: WebhookIntegrationType = {
      id: integrationRow.id,
      name: integrationRow.name,
      url: integrationRow.url,
      has_token: !!integrationRow.token,
      body_format: integrationRow.is_custom_template ? 'custom' : 'standard',
      custom_template: integrationRow.body_template,
      events: events,
    };

    return reply.send(successResponse({ data: { integration } }));
  });

  /**
   * 2. Добавление / Обновление интеграции компании
   * POST /webhook
   */
  fastify.post<{
    Body: WebhookIntegrationFormType;
    Reply: TDataResponse<{ integration: WebhookIntegrationType }>;
  }>('/webhook', async (request, reply) => {
    const currentUser = request.currentUser as TSessionPayload;
    if (!currentUser?.id || currentUser.role !== 'admin') {
      return reply.status(403).send(error403Response());
    }

    const companyId = currentUser.companyId;
    if (!companyId) {
      return reply.status(400).send(error400Response({ code: 'error.company.notFound' }));
    }

    const {
      name,
      url,
      token,
      hasStoredToken,
      body_format,
      custom_template,
      event_order_done,
      event_order_cancel,
    } = request.body;

    const urlValidation = validateWebhookUrl(url);
    if (!urlValidation.ok) {
      return reply.status(400).send(error400Response({ code: urlValidation.code }));
    }

    const isCustomTemplate = body_format === 'custom';

    // Открываем клиент БД для работы с транзакцией
    const client = await fastify.pg.connect();

    try {
      await client.query('BEGIN');

      // Ищем существующую интеграцию
      const existingResult = await client.query(
        'SELECT id, token FROM integrations WHERE company_id = $1',
        [companyId],
      );
      const existingIntegration = existingResult.rows[0];

      // Логика сохранения токена: если флаг true и запись есть — сохраняем старый токен
      let tokenToSave = token;
      if (hasStoredToken && existingIntegration) {
        tokenToSave = existingIntegration.token;
      }

      if (!tokenToSave) {
        await client.query('ROLLBACK');
        return reply
          .status(400)
          .send(error400Response({ code: 'error.integration.tokenRequired' }));
      }

      let integrationId: number;

      if (existingIntegration) {
        // UPDATE существующих данных
        const updateResult = await client.query(
          `UPDATE integrations 
             SET name = $1, url = $2, body_template = $3, token = $4, is_custom_template = $5, updated_dt = NOW()
             WHERE company_id = $6
             RETURNING id`,
          [name, url, custom_template, tokenToSave, isCustomTemplate, companyId],
        );
        integrationId = updateResult.rows[0].id;
      } else {
        // INSERT новой интеграции
        const insertResult = await client.query(
          `INSERT INTO integrations (company_id, name, url, body_template, token, is_custom_template)
             VALUES ($1, $2, $3, $4, $5, $6)
             RETURNING id`,
          [companyId, name, url, custom_template, tokenToSave, isCustomTemplate],
        );
        integrationId = insertResult.rows[0].id;
      }

      // Обновление событий в таблице integration_events
      // 1. Очищаем старые привязки
      await client.query('DELETE FROM integration_events WHERE integration_id = $1', [
        integrationId,
      ]);

      // 2. Собираем массив выбранных текстовых статусов
      const activeStatuses: string[] = [];
      if (event_order_done) activeStatuses.push('done');
      if (event_order_cancel) activeStatuses.push('cancel');

      if (activeStatuses.length > 0) {
        // Получаем ID статусов из таблицы order_status
        const statusesResult = await client.query(
          'SELECT id FROM order_status WHERE status = ANY($1)',
          [activeStatuses],
        );

        // Связываем интеграцию со статусами одним INSERT
        const statusIds = statusesResult.rows.map(row => row.id);
        const valuePlaceholders = statusIds.map((_, i) => `($1, $${i + 2})`).join(', ');
        await client.query(
          `INSERT INTO integration_events (integration_id, order_status_id) VALUES ${valuePlaceholders}`,
          [integrationId, ...statusIds],
        );
      }

      await client.query('COMMIT');

      // Формируем актуальный массив событий для ответа фронтенду
      const responseEvents: WebhookEventType[] = activeStatuses.map(
        status => `order.${status}` as WebhookEventType,
      );

      const resultIntegration: WebhookIntegrationType = {
        id: integrationId,
        name,
        url,
        has_token: !!tokenToSave,
        body_format,
        custom_template: custom_template || null,
        events: responseEvents,
      };

      return reply.send(successResponse({ data: { integration: resultIntegration } }));
    } catch (error) {
      await client.query('ROLLBACK');
      fastify.log.error(error);
      return reply.status(500).send(errorResponse({ code: 'error.integration.saveFailed' }));
    } finally {
      client.release();
    }
  });

  fastify.post<{
    Body: WebhookIntegrationFormType;
    Reply: TDataResponse<{ result: WebhookTestResultType }>;
  }>(
    '/test',
    {
      config: {
        rateLimit: {
          max: 5, // Не более 5 запросов
          timeWindow: '1 minute', // в минуту
          // Опционально: группируем лимит по компании, а не по IP
          keyGenerator: request => {
            const currentUser = request.currentUser as TSessionPayload;
            return currentUser?.companyId
              ? `rate-limit-test-webhook:${currentUser.companyId}`
              : `rate-limit-test-webhook:${request.ip}`;
          },
          errorResponseBuilder: (_request, context) =>
            rateLimitResponse(context.after, 'error.rateLimitTest'),
        },
      },
    },
    async (request, reply) => {
      const currentUser = request.currentUser as TSessionPayload;
      if (!currentUser?.id || currentUser.role !== 'admin') {
        return reply.status(403).send(error403Response());
      }

      const companyId = currentUser.companyId;
      if (!companyId) {
        return reply.status(400).send(error400Response({ code: 'error.company.notFound' }));
      }

      const { url, token, body_format, custom_template, hasStoredToken } = request.body;

      const urlValidation = validateWebhookUrl(url);
      if (!urlValidation.ok) {
        return reply.status(400).send(error400Response({ code: urlValidation.code }));
      }

      // Определяем, какой токен использовать для подписи
      let tokenToUse = token;

      if (hasStoredToken) {
        // Если фронтенд говорит, что токен сохранен в БД, запрашиваем его
        const existingResult = await fastify.pg.query<{ token: string }>(
          'SELECT token FROM integrations WHERE company_id = $1',
          [companyId],
        );
        const existingIntegration = existingResult.rows[0];

        if (existingIntegration) {
          tokenToUse = existingIntegration.token;
        }
      }

      // Если токена нет ни в запросе, ни в базе данных — возвращаем ошибку
      if (!tokenToUse) {
        return reply
          .status(400)
          .send(error400Response({ code: 'error.integration.tokenRequiredForSign' }));
      }

      // 1. Формируем тело запроса на основе выбранного формата и шаблона
      const requestBody = buildWebhookBody({
        bodyFormat: body_format,
        customTemplate: custom_template,
        locale: request.locale,
      });

      // 2. Генерируем заголовки и подпись
      const requestHeaders = buildBackendWebhookHeaders(requestBody, tokenToUse);

      // Инициализируем дефолтный объект ответа
      const testResult: WebhookTestResultType = {
        success: false,
      };

      // 3. Запускаем контролируемый запрос к серверу клиента
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000); // Таймаут 5 секунд

      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: requestHeaders,
          body: requestBody,
          signal: controller.signal,
        });

        clearTimeout(timeoutId);

        // Читаем тело ответа (ограничим первые 6000 символов на случай, если клиент вернет терабайт логов)
        const responseText = await response.text();

        testResult.success = response.ok;
        testResult.http_status = response.status;
        testResult.response_body = responseText.substring(0, 6000);

        if (!response.ok) {
          testResult.error = `Server responded with status ${response.status}`;
        }
      } catch (error: any) {
        clearTimeout(timeoutId);

        testResult.success = false;
        if (error.name === 'AbortError') {
          testResult.error = request.t('error.integration.timeout', { seconds: 5 });
        } else {
          testResult.error = `Network Error: ${error.message || String(error)}`;
        }
      }

      return reply.send(successResponse({ data: { result: testResult } }));
    },
  );
}
