import { buildWebhookBody } from '../../integrations/webhookTemplate.ts';
import { getServerT } from '../../../i18n';
import { statusName } from '../../../i18n/statuses.ts';
import { getCompanyLocale } from '../../../i18n/companyLocale.ts';
import { buildBackendWebhookHeaders } from '../../integrations/utils.ts';

import type {
  IntegrationOrderItemType,
  IntegrationOrderType,
  WebhookEventType,
} from '../../integrations/types.ts';
import type { FastifyInstance } from 'fastify';

type TriggerWebhookProps = {
  orderId: number;
  statusId: number;
  companyId: number;
  fastify: FastifyInstance;
};

export const webhookService = {
  /**
   * Основной входной метод. Запускается асинхронно, не блокируя роуты.
   */
  async trigger({ orderId, statusId, companyId, fastify }: TriggerWebhookProps): Promise<void> {
    const dbClient = await fastify.pg.connect();

    try {
      // 1. Проверяем, настроена ли интеграция у компании на этот статус заказа
      const integrationSql = `
        SELECT
          i.id,
          i.url,
          i.body_template,
          i.token,
          i.is_custom_template,
          os.status as event_status
        FROM integrations i
        JOIN integration_events ie ON i.id = ie.integration_id
        JOIN order_status os ON os.id = $2
        WHERE i.company_id = $1 AND ie.order_status_id = $2
      `;
      const integrationRes = await dbClient.query<{
        id: number;
        url: string;
        body_template: string | null;
        token: string;
        is_custom_template: boolean;
        event_status: string;
      }>(integrationSql, [companyId, statusId]);

      // Если интеграции нет или статус не выбран — мягко завершаем работу
      if (integrationRes.rows.length === 0) {
        return;
      }

      const integration = integrationRes.rows[0];

      // 2. Собираем агрегированные данные по заказу (Orders + Joins)
      const orderSql = `
        SELECT 
          o.id,
          o.order_uid as uid,
          os.status,
          o.created_dt,
          o.in_progress_dt,
          o.done_dt,
          o.cancel_dt,
          o.cancel_reason,
          COALESCE(o.discount, 0)::float as discount,
          u.name as user_name,
          p.name as place_name
        FROM orders o
        JOIN order_status os ON o.status_id = os.id
        LEFT JOIN users u ON o.user_id = u.id
        LEFT JOIN places p ON o.place_id = p.id
        WHERE o.id = $1
      `;
      const orderRes = await dbClient.query(orderSql, [orderId]);
      if (orderRes.rows.length === 0) {
        return;
      }
      const orderData = orderRes.rows[0];

      // 3. Получаем все позиции этого заказа (Order Items)
      const itemsSql = `
        SELECT 
          oi.id,
          oi.order_id,
          oi.product_name as name,
          oi.price::float, 
          ois.status,
          oi.created_dt,
          oi.in_progress_dt,
          oi.ready_dt,
          oi.done_dt,
          oi.cancel_dt,
          oi.cancel_reason
        FROM order_items oi
        JOIN order_items_status ois ON oi.status_id = ois.id
        WHERE oi.order_id = $1
      `;
      const itemsRes = await dbClient.query(itemsSql, [orderId]);

      // Локаль компании: вебхук уходит вне контекста HTTP-запроса, заголовков нет.
      const locale = await getCompanyLocale(fastify.pg, companyId);
      const t = getServerT(locale);

      const itemsData = itemsRes.rows.map(row => ({
        ...row,
        status_name: statusName(t, row.status),
      })) as IntegrationOrderItemType[];

      // 4. Рассчитываем финансовые показатели (Subtotal и Total)
      // Считаем сумму только тех позиций, которые НЕ отменены (предположим статус отмены имеет строку 'cancel')
      const activeItems = itemsData.filter(item => item.status !== 'cancel');
      const subtotal = activeItems.reduce((sum, item) => sum + item.price, 0);
      const total = Math.max(0, subtotal - orderData.discount);

      // Формируем плоский объект данных для шаблонизатора
      const order = {
        id: orderData.id,
        uid: orderData.order_uid,
        status: orderData.status,
        // Название статуса собирается по словарю: в БД его больше нет.
        status_name: statusName(t, orderData.status),
        created_dt: orderData.created_dt,
        in_progress_dt: orderData.in_progress_dt,
        done_dt: orderData.done_dt,
        cancel_dt: orderData.cancel_dt,
        cancel_reason: orderData.cancel_reason || '',
        user_name: orderData.user_name,
        // Заказ без стола — доставка.
        place_name: orderData.place_name ?? t('label.delivery'),
        pricing: {
          subtotal: subtotal,
          discount: orderData.discount,
          total: total,
        },
      } as IntegrationOrderType;
      const context = {
        event: `order.${integration.event_status}` as WebhookEventType,
        order: order,
        items: itemsData,
      };
      const requestBody = buildWebhookBody({
        bodyFormat: integration.is_custom_template ? 'custom' : 'standard',
        customTemplate: integration.body_template || '',
        context,
        locale,
      });

      const requestHeaders = buildBackendWebhookHeaders(requestBody, integration.token);

      // 6. Отправка сетевого запроса с защитой от зависания (Timeout 5 секунд)
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);

      const response = await fetch(integration.url, {
        method: 'POST',
        body: requestBody,
        headers: requestHeaders,
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        fastify.log.warn(`Webhook to ${integration.url} failed with status ${response.status}`);
      }
    } catch (error: any) {
      // Логируем ошибку, но ни в коем случае не роняем основное приложение
      fastify.log.error(`Error executing webhook for order ${orderId}:`, error?.message || error);
    } finally {
      dbClient.release(); // Освобождаем коннект к базе данных
    }
  },
};
