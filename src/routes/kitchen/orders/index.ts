import { error403Response, errorResponse, successResponse } from '../../../utils/response';
import { getSqlOrderItems, getSqlOrders } from '../../../utils/orders/queries.ts';

import type { OrderItemType } from '../../../models/orderItems.ts';
import type { FastifyInstance } from 'fastify';
import type { TDataResponse } from '../../../utils/response';
import type { TSessionPayload } from '../../../utils/auth/session.ts';
import type { OrderType } from '../../../models/orders.ts';

export function kitchenOrdersRoutes(fastify: FastifyInstance) {
  /**
   * GET ORDERS
   * */
  fastify.get<{
    Reply: TDataResponse<{ orders: OrderType[]; orderItems: OrderItemType[] }>;
  }>('/orders', async (request, reply) => {
    try {
      const currentUser = request.currentUser as TSessionPayload;
      if (!currentUser?.id || !['kitchen', 'bar'].includes(currentUser?.role)) {
        return reply.status(403).send(error403Response());
      }

      const resultOrders = await fastify.pg.query<OrderType>(
        getSqlOrders({ filterType: 'kitchen' }),
        [currentUser.companyId],
      );
      const orders = resultOrders.rows;
      const resultOrderItems = await fastify.pg.query<OrderItemType>(
        getSqlOrderItems({ filterType: 'kitchen' }),
        [currentUser.companyId, currentUser.role],
      );
      const orderItems = resultOrderItems.rows;

      return reply.send(successResponse({ data: { orders, orderItems } }));
    } catch (e: unknown) {
      const error = e as Error;
      fastify.log.error(error, 'kitchen getting orders internal error');
      reply.status(500).send(errorResponse());
    }
  });
}
