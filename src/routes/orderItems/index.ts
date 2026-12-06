import { error400Response, errorResponse, successResponse } from '../../utils/response';
import {
  getAssigneeField,
  getCancelReasonField,
  getDtFieldByStatus,
  mapOrderItemStatus,
} from '../../utils/orders';
import { getSqlOrderItems } from '../../utils/orders/queries.ts';
import { APP_EVENT } from '../../sse/utils.ts';
import { orderItemsStatusEvent } from '../waiter/orders/events.ts';

import type { OrderItemStatusType, OrderItemType } from '../../models/orderItems.ts';
import type { FastifyInstance } from 'fastify';
import type { TDataResponse } from '../../utils/response';
import type { TSessionPayload } from '../../utils/auth/session.ts';

export function orderItemsRoutes(fastify: FastifyInstance) {
  /**
   * ORDER-ITEM-STATUS
   * /api/order-items/status
   */
  fastify.post<{
    Body: { id: number; status: OrderItemStatusType; cancelReason?: string };
    Reply: TDataResponse<OrderItemType>;
  }>('/status', async (request, reply) => {
    const client = await fastify.pg.connect(); // Получаем клиента из пула
    try {
      const orderItemId = Number(request.body.id);
      const statusId = mapOrderItemStatus({
        status: String(request.body.status) as OrderItemStatusType,
      });
      const cancelReason =
        request.body.cancelReason && statusId === 4 ? String(request.body.cancelReason) : null;
      const currentUser = request.currentUser as TSessionPayload;
      const isKitchenUser = currentUser.role === 'kitchen' || currentUser.role === 'bar';

      if (!orderItemId || !statusId || !currentUser?.id || !currentUser.companyId || statusId > 5) {
        return reply.status(400).send(error400Response());
      }

      await client.query('BEGIN'); // Начинаем транзакцию
      const resultOrderItem = await client.query<OrderItemType>(
        getSqlOrderItems({ filterType: 'id' }),
        [orderItemId],
      );
      const orderItem = resultOrderItem.rows[0];

      if (!orderItem || orderItem.company_id !== currentUser.companyId) {
        await client.query('ROLLBACK');
        return reply.status(400).send(error400Response());
      }

      // В статус Done (Завершен) может переводить только waiter. Кухне и бару нельзя
      if (isKitchenUser && statusId == 5) {
        await client.query('ROLLBACK');
        return reply.status(400).send(error400Response());
      }

      // нельзя понижать статус
      if (orderItem?.status_id > statusId) {
        await client.query('ROLLBACK');
        return reply.status(400).send(error400Response());
      }

      const params: Array<string | number> = [orderItemId, statusId];
      if (isKitchenUser) {
        // assignee_id
        params.push(currentUser.id);
      }
      if (cancelReason) {
        params.push(cancelReason);
      }

      const query = `UPDATE order_items SET status_id = $2 ${getDtFieldByStatus(statusId) + getAssigneeField(isKitchenUser, 3) + getCancelReasonField(cancelReason, isKitchenUser ? 4 : 3)} WHERE id = $1 AND order_id IN (SELECT id FROM orders WHERE company_id = $${params.length + 1})`;
      params.push(currentUser.companyId);
      // set a new status
      await client.query(query, params);

      const result = await client.query<OrderItemType>(getSqlOrderItems({ filterType: 'id' }), [
        orderItemId,
      ]);
      await client.query('COMMIT'); // Фиксируем транзакцию
      const item = result.rows[0];
      await fastify.redis.publish(
        APP_EVENT,
        JSON.stringify(orderItemsStatusEvent(currentUser, item)),
      );
      return reply.send(successResponse({ data: item }));
    } catch (err) {
      fastify.log.error(err, 'order-item status update failed');
      await client.query('ROLLBACK'); // Откатываем при ошибке
      reply.status(500).send(errorResponse());
    } finally {
      client.release();
    }
  });
}
