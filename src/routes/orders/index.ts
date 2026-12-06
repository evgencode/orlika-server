import {
  error403Response,
  error404Response,
  errorResponse,
  successResponse,
  type TDataResponse,
} from '../../utils/response';
import { buildOrdersQuery, getSqlOrderItems, getSqlOrders } from '../../utils/orders/queries.ts';

import type {
  IOrdersQuery,
  OrderRowType,
  OrderType,
  TOrdersResponse,
} from '../../models/orders.ts';
import type { FastifyInstance } from 'fastify';
import type { TSessionPayload } from '../../utils/auth/session.ts';
import type { OrderItemType } from '../../models/orderItems.ts';

export function ordersRoutes(fastify: FastifyInstance) {
  fastify.get<{
    Reply: TOrdersResponse; // Используем обновленный тип
    Querystring: IOrdersQuery;
  }>('/', async (request, reply) => {
    const currentUser = request.currentUser;

    if (currentUser?.role !== 'admin') {
      return reply.status(403).send(error403Response());
    }

    const companyId = currentUser.companyId;
    const queryParams = request.query;

    // Генерируем SQL для обоих запросов
    const { countSql, countValues, dataSql, dataValues } = buildOrdersQuery(companyId, queryParams);

    try {
      // Выполняем запросы параллельно
      const [dataResult, countResult] = await Promise.all([
        fastify.pg.query<OrderRowType>(dataSql, dataValues),
        fastify.pg.query<{ count: string }>(countSql, countValues),
      ]);

      // Postgres возвращает count как string (bigint), приводим к числу
      const total = parseInt(countResult.rows[0]?.count || '0', 10);
      // сумма позиций лежит в orders.amount и поддерживается триггером на order_items,
      // отдельный запрос по order_items больше не нужен
      const orders = dataResult.rows;

      return reply.send(successResponse({ data: { orders, total } }));
    } catch (err) {
      fastify.log.error(err, 'orders getting internal error');
      return reply.status(500).send(errorResponse());
    }
  });

  fastify.get<{
    Reply: TDataResponse<{ order: OrderType }>;
    Params: { orderId: string };
  }>('/detail/:orderId', async (request, reply) => {
    const rawOrderId = request.params?.orderId;
    const orderId = Number(rawOrderId?.trim()) || null;
    const currentUser = request.currentUser as TSessionPayload;

    if (currentUser?.role !== 'admin' || !Number.isFinite(orderId)) {
      return reply.status(403).send(error403Response());
    }

    try {
      const resultOrder = await fastify.pg.query<OrderType>(getSqlOrders({ filterType: 'id' }), [
        orderId,
      ]);
      const order = resultOrder.rows[0];

      if (!order?.id) {
        return reply.code(404).send(error404Response({ code: 'error.order.notFound' }));
      }

      if (order.company_id !== currentUser.companyId) {
        return reply.status(403).send(
          error403Response({
            code: 'error.order.accessDenied',
          }),
        );
      }

      return reply.send(successResponse({ data: { order } }));
    } catch (e) {
      const error = e as Error;
      fastify.log.error(error, 'orders detail internal error');
      reply.status(500).send(errorResponse());
    }
  });

  fastify.get<{
    Reply: TDataResponse<{ orderItems: OrderItemType[] }>;
    Params: { orderId: string };
  }>('/detail/:orderId/items', async (request, reply) => {
    const rawOrderId = request.params?.orderId;
    const orderId = Number(rawOrderId?.trim()) || null;
    const currentUser = request.currentUser as TSessionPayload;

    if (currentUser?.role !== 'admin' || !Number.isFinite(orderId)) {
      return reply.status(403).send(error403Response());
    }

    try {
      const orderIds = [orderId];
      const resultOrderItems = await fastify.pg.query<OrderItemType>(
        getSqlOrderItems({ filterType: 'orderIds', colCount: orderIds.length }),
        orderIds,
      );

      const orderItems = resultOrderItems.rows;

      if (orderItems.length > 0 && orderItems[0].company_id !== currentUser.companyId) {
        return reply.status(403).send(
          error403Response({
            code: 'error.order.accessDenied',
          }),
        );
      }

      return reply.send(successResponse({ data: { orderItems } }));
    } catch (err) {
      fastify.log.error(err, 'orders items getting internal error');
      reply.status(500).send(errorResponse());
    }
  });
}
