import { customAlphabet } from 'nanoid';

import {
  error400Response,
  error403Response,
  errorResponse,
  successResponse,
} from '../../../utils/response';
import { getPlaceholders } from '../../../utils/db';
import { getSqlOrderItems, getSqlOrders } from '../../../utils/orders/queries.ts';
import { ORDER_STATUS } from '../../../utils/orders';
import { APP_EVENT } from '../../../sse/utils.ts';

import { checkOrderUser } from './helpers.ts';
import {
  orderAddEvent,
  orderAddNote,
  orderCancelEvent,
  orderCompleteEvent,
  orderItemsAddEvent,
  orderPrecheckEvent,
} from './events.ts';
import { webhookService } from './webhookService.ts';

import type { AddOrderItemsRequestType, OrderItemType } from '../../../models/orderItems.ts';
import type { FastifyInstance } from 'fastify';
import type { OrderType, AddOrderRequestType } from '../../../models/orders.ts';
import type { TDataResponse } from '../../../utils/response';
import type { TSessionPayload } from '../../../utils/auth/session.ts';

export function waiterOrdersRoutes(fastify: FastifyInstance) {
  /**
   * GET ORDERS + ORDER_ITEMS
   * */
  fastify.get<{
    Reply: TDataResponse<{ orders: OrderType[]; orderItems: OrderItemType[] }>;
    Params: { placeId?: string };
  }>('/orders/:placeId?', async (request, reply) => {
    try {
      const rawPlaceId = request.params?.placeId;
      const placeId = rawPlaceId === undefined ? null : Number(rawPlaceId);
      const currentUser = request.currentUser as TSessionPayload;
      if (
        !currentUser?.id ||
        !currentUser?.companyId ||
        (placeId !== null && !Number.isFinite(placeId)) ||
        currentUser.role !== 'waiter'
      ) {
        return reply.status(403).send(error403Response());
      }

      const resultOrders = await fastify.pg.query<OrderType>(
        getSqlOrders({ filterType: placeId === null ? 'placeNull' : 'place' }),
        placeId === null ? [currentUser.companyId] : [placeId, currentUser.companyId],
      );
      const orders = resultOrders.rows;
      const orderIds = orders.map(order => order.id);
      let orderItems: OrderItemType[] = [];
      if (orderIds.length) {
        const resultOrderItems = await fastify.pg.query<OrderItemType>(
          getSqlOrderItems({ filterType: 'orderIds', colCount: orderIds.length }),
          orderIds,
        );
        orderItems = resultOrderItems.rows;
      }

      return reply.send(successResponse({ data: { orders, orderItems } }));
    } catch (err) {
      fastify.log.error(err, 'get orders failed');
      reply.status(500).send(errorResponse());
    }
  });
  /**
   * ADD NEW ORDER
   * */
  fastify.post<{ Body: AddOrderRequestType; Reply: TDataResponse<OrderType> }>(
    '/orders/add',
    async (request, reply) => {
      const client = await fastify.pg.connect();
      try {
        const currentUser = request.currentUser as TSessionPayload;
        const placeId = Number(request.body.place_id) || null;
        if (
          !currentUser?.id ||
          (placeId !== null && !Number.isFinite(placeId)) ||
          currentUser.role !== 'waiter'
        ) {
          return reply.status(403).send(error403Response());
        }
        let orderNumber = null;
        // Заказ на столе
        if (placeId) {
          const checkPlaceSql = `SELECT id, user_id FROM places WHERE id = $1 AND user_id = $2`;
          const checkPlaceRes = await client.query(checkPlaceSql, [placeId, currentUser.id]);
          if (!checkPlaceRes.rows[0]) {
            // нельзя открывать счета на чужие столы
            return reply.status(403).send(error403Response());
          }
          const resCount = await client.query<{ max: number | null }>(
            // открытые заказы стола: new(1), in_progress(2), precheck(5)
            `select max(order_number) from orders where user_id = $1 AND place_id = $2 AND status_id IN(1, 2, 5);`,
            [currentUser.id, placeId],
          );
          orderNumber = Number(resCount.rows[0].max || 0) + 1;
        }

        const nanoid = customAlphabet('123456789ABCDEFGHJKLMNPQRSTUVWXYZ', 10);
        const orderUid = nanoid();
        await client.query('BEGIN');
        const sqlAddOrder = `
          INSERT INTO orders (user_id, status_id, place_id, company_id, order_number, order_uid) 
          VALUES ($1, $2, $3, $4, $5, $6)
          RETURNING
            id,
            user_id,
            status_id,
            discount,
            created_dt,
            place_id,
            company_id,
            cancel_reason,
            in_progress_dt,
            done_dt,
            cancel_dt,
            note,
            order_number,
            order_uid
        `;
        const result = await client.query<OrderType>(sqlAddOrder, [
          currentUser.id,
          1, // new
          placeId,
          currentUser.companyId,
          orderNumber,
          orderUid,
        ]);
        await client.query('COMMIT');
        const order: OrderType = { ...result.rows[0], status: 'new' };

        await fastify.redis.publish(APP_EVENT, JSON.stringify(orderAddEvent(currentUser, order)));

        return reply.send(successResponse({ data: order }));
      } catch (err) {
        fastify.log.error(err);
        await client.query('ROLLBACK');
        fastify.log.error(err, 'orders add internal error');
        reply.status(500).send(errorResponse());
      }
    },
  );

  /**
   * ADD-ITEMS (set Order in progress)
   * */
  fastify.post<{ Body: AddOrderItemsRequestType; Reply: TDataResponse<OrderItemType[]> }>(
    '/orders/add-items',
    async (request, reply) => {
      const client = await fastify.pg.connect(); // Получаем клиента из пула
      try {
        const currentUser = request.currentUser as TSessionPayload;
        await client.query('BEGIN'); // Начинаем транзакцию
        const orderItems = request.body.orderItems;
        if (!orderItems?.length) {
          await client.query('ROLLBACK'); // Откатываем перед возвратом ошибки
          return reply.status(400).send(error400Response({ code: 'error.order.emptyItems' }));
        }

        const orderIds = [...new Set(orderItems.map(item => item.order_id))];

        if (!(await checkOrderUser({ currentUser, orderIds, client }))) {
          await client.query('ROLLBACK');
          return reply.status(403).send(error403Response());
        }

        // вставить order items со статусом Новый
        const insertSql = `INSERT INTO 
          order_items (order_id, product_id, price, status_id, product_name) VALUES 
          ${getPlaceholders({ rowCount: orderItems.length, colCount: 5 })} RETURNING id`;

        const inserts = orderItems.flatMap(item => [
          item.order_id,
          item.product_id,
          Number(item.price),
          1,
          item.product_name,
        ]);

        const newOrderItems = await client.query(insertSql, inserts);

        const updateSql = `UPDATE orders SET status_id = 2, in_progress_dt = NOW() 
              WHERE id IN ${getPlaceholders({ rowCount: 1, colCount: orderIds.length })}`;

        await client.query<OrderType>(updateSql, orderIds);
        const ids = newOrderItems.rows.map(item => item.id);
        const resultOrderItems = await client.query<OrderItemType>(
          getSqlOrderItems({ filterType: 'ids', colCount: ids.length }),
          ids,
        );
        await client.query('COMMIT'); // Фиксируем транзакцию

        await fastify.redis.publish(
          APP_EVENT,
          JSON.stringify(orderItemsAddEvent(currentUser, resultOrderItems.rows)),
        );

        return reply.send(successResponse({ data: resultOrderItems.rows }));
      } catch (err) {
        await client.query('ROLLBACK'); // Откатываем при ошибке
        fastify.log.error(err);
        fastify.log.error(err, 'orders add items internal error');
        reply.status(500).send(errorResponse());
      } finally {
        client.release(); // Всегда освобождаем клиента обратно в пул
      }
    },
  );

  /**
   * CANCEL-ORDER
   */
  fastify.post<{
    Body: { orderId: number; cancelReason?: string };
    Reply: TDataResponse<OrderType>;
  }>('/orders/cancel-order', async (request, reply) => {
    const client = await fastify.pg.connect(); // Получаем клиента из пула
    try {
      const orderId = Number(request.body.orderId);
      const cancelReason = request.body.cancelReason ? String(request.body.cancelReason) : null;
      const currentUser = request.currentUser as TSessionPayload;
      await client.query('BEGIN'); // Начинаем транзакцию
      if (!(await checkOrderUser({ currentUser, orderIds: [orderId], client }))) {
        await client.query('ROLLBACK');
        return reply.status(403).send(error403Response());
      }
      // Если счет пустой, в нем нет order_items - удаляем. Если не пустой, ствим статус "cancel в orders и order_items"
      const count = await client.query<{ count: number }>(
        `SELECT count(*) FROM order_items WHERE order_id = $1`,
        [orderId],
      );
      if (count.rows[0]?.count > 0) {
        await client.query<OrderType>(
          `UPDATE orders SET status_id = 4, cancel_dt = NOW(), cancel_reason = $2 WHERE id = $1`,
          [orderId, cancelReason],
        );
        await client.query<OrderType>(
          `UPDATE order_items SET status_id = 4, cancel_dt = NOW() WHERE order_id = $1`,
          [orderId],
        );
      } else {
        await client.query<OrderType>(`DELETE FROM orders WHERE id = $1`, [orderId]);
      }
      await client.query('COMMIT'); // Фиксируем транзакцию

      const result = await client.query<OrderType>(getSqlOrders({ filterType: 'id' }), [orderId]);
      const order = result.rows[0];

      // ТРИГГЕР ВЕБХУКА: Если заказ был обновлен (а не удален, если был пустой)
      if (order) {
        await fastify.redis.publish(
          APP_EVENT,
          JSON.stringify(orderCancelEvent(currentUser, order)),
        );
        webhookService
          .trigger({
            orderId: orderId,
            statusId: 4, // 'cancel'
            companyId: currentUser.companyId,
            fastify,
          })
          .catch(err => fastify.log.error('Background webhook error:', err));
      }

      return reply.send(successResponse({ data: order }));
    } catch (err) {
      fastify.log.error(err, 'cancel-order failed');
      await client.query('ROLLBACK'); // Откатываем при ошибке
      reply.status(500).send(errorResponse());
    } finally {
      client.release();
    }
  });

  /**
   * COMPLETE-ORDER
   */
  fastify.post<{
    Body: { orderId: number; discount?: number };
    Reply: TDataResponse<OrderType>;
  }>('/orders/complete-order', async (request, reply) => {
    const client = await fastify.pg.connect(); // Получаем клиента из пула
    try {
      const orderId = Number(request.body.orderId);
      const discount = Number(request.body.discount) || 0;
      const currentUser = request.currentUser as TSessionPayload;
      await client.query('BEGIN');
      if (!(await checkOrderUser({ currentUser, orderIds: [orderId], client }))) {
        await client.query('ROLLBACK');
        return reply.status(403).send(error403Response());
      }
      // Если в заказе присутствуют не только done и cancel позиции, не даем закрыть
      const count = await client.query<{ count: number }>(
        `SELECT count(*) FROM order_items WHERE order_id = $1 AND status_id NOT IN ($2, $3)`,
        [orderId, 4, 5],
      );
      if (count.rows[0]?.count > 0) {
        return reply.status(400).send(error400Response({ code: 'error.order.openItems' }));
      } else {
        // считаем только в статусе done
        const checkSum = await client.query<{ sum: number }>(
          `SELECT SUM(price) FROM order_items where order_id = $1 AND status_id = 5`,
          [orderId],
        );
        if (discount && discount > Number(checkSum.rows[0]?.sum)) {
          return reply.status(400).send(error400Response({ code: 'error.order.discountTooBig' }));
        }
        // закрываем заказ
        await client.query<OrderType>(
          `UPDATE orders SET status_id = 3, done_dt = NOW(), discount = $2 WHERE id = $1`,
          [orderId, discount],
        );
      }
      await client.query('COMMIT'); // Фиксируем транзакцию

      const result = await client.query<OrderType>(getSqlOrders({ filterType: 'id' }), [orderId]);
      const order = result.rows[0];

      await fastify.redis.publish(
        APP_EVENT,
        JSON.stringify(orderCompleteEvent(currentUser, order)),
      );

      // ТРИГГЕР ВЕБХУКА: Запускаем отправку уведомления о завершении
      webhookService
        .trigger({
          orderId: orderId,
          statusId: 3, // 'done'
          companyId: currentUser.companyId,
          fastify,
        })
        .catch(err => fastify.log.error('Background webhook error:', err));

      return reply.send(successResponse({ data: order }));
    } catch (err) {
      fastify.log.error(err, 'complete-order failed');
      await client.query('ROLLBACK'); // Откатываем при ошибке
      reply.status(500).send(errorResponse());
    } finally {
      client.release();
    }
  });

  /**
   * PRECHECK-ORDER
   * Перевод заказа в статус «Пречек» (предварительный счёт) или возврат из него.
   * Body: { orderId, revert? } — revert=true возвращает заказ в работу.
   * Переходы: in_progress(2) -> precheck(5) и обратно precheck(5) -> in_progress(2).
   * Заказ остаётся открытым (стол занят), в выручку не попадает.
   */
  fastify.post<{
    Body: { orderId: number; revert?: boolean };
    Reply: TDataResponse<OrderType>;
  }>('/orders/precheck', async (request, reply) => {
    const client = await fastify.pg.connect();
    try {
      const orderId = Number(request.body.orderId);
      const revert = Boolean(request.body.revert);
      const currentUser = request.currentUser as TSessionPayload;

      if (!Number.isFinite(orderId) || currentUser.role !== 'waiter') {
        return reply.status(403).send(error403Response());
      }

      await client.query('BEGIN');
      // нельзя менять НЕ свой order
      if (!(await checkOrderUser({ currentUser, orderIds: [orderId], client }))) {
        await client.query('ROLLBACK');
        return reply.status(403).send(error403Response());
      }

      // проверяем текущий статус заказа
      const current = await client.query<{ status_id: number }>(
        `SELECT status_id FROM orders WHERE id = $1`,
        [orderId],
      );
      const currentStatusId = current.rows[0]?.status_id;

      const targetStatusId = revert ? ORDER_STATUS.in_progress : ORDER_STATUS.precheck;
      const allowedFrom = revert ? ORDER_STATUS.precheck : ORDER_STATUS.in_progress;

      if (currentStatusId !== allowedFrom) {
        await client.query('ROLLBACK');
        return reply.status(400).send(
          error400Response({
            code: revert
              ? 'error.order.revertFromPrecheckOnly'
              : 'error.order.precheckFromInProgressOnly',
          }),
        );
      }

      await client.query<OrderType>(`UPDATE orders SET status_id = $2 WHERE id = $1`, [
        orderId,
        targetStatusId,
      ]);
      await client.query('COMMIT');

      const result = await client.query<OrderType>(getSqlOrders({ filterType: 'id' }), [orderId]);
      const order = result.rows[0];

      await fastify.redis.publish(
        APP_EVENT,
        JSON.stringify(orderPrecheckEvent(currentUser, order)),
      );

      // ТРИГГЕР ВЕБХУКА: уведомляем интеграции о выставлении пречека
      if (!revert) {
        webhookService
          .trigger({
            orderId,
            statusId: ORDER_STATUS.precheck, // 'precheck'
            companyId: currentUser.companyId,
            fastify,
          })
          .catch(err => fastify.log.error('Background webhook error:', err));
      }

      return reply.send(successResponse({ data: order }));
    } catch (err) {
      fastify.log.error(err, 'precheck-order failed');
      await client.query('ROLLBACK');
      reply.status(500).send(errorResponse());
    } finally {
      client.release();
    }
  });

  /**
   * ADD-NOTE
   */
  fastify.post<{ Body: { orderId: number; note?: string }; Reply: TDataResponse<OrderType> }>(
    '/orders/note',
    async (request, reply) => {
      const client = await fastify.pg.connect(); // Получаем клиента из пула
      const orderId = Number(request.body.orderId);
      const note = request.body.note ? String(request.body.note) : null;
      const currentUser = request.currentUser as TSessionPayload;
      try {
        await client.query('BEGIN');
        // нельзя менять НЕ свой order
        if (!(await checkOrderUser({ currentUser, orderIds: [orderId], client }))) {
          await client.query('ROLLBACK');
          return reply.status(403).send(error403Response());
        }
        await client.query<OrderType>(`UPDATE orders SET note = $2 WHERE id = $1`, [orderId, note]);
        const result = await client.query<OrderType>(getSqlOrders({ filterType: 'id' }), [orderId]);
        await client.query('COMMIT'); // Фиксируем транзакцию
        const order = result.rows[0];
        await fastify.redis.publish(APP_EVENT, JSON.stringify(orderAddNote(currentUser, order)));
        return reply.send(successResponse({ data: order }));
      } catch (err) {
        fastify.log.error(err, 'add-note failed internal error');
        await client.query('ROLLBACK'); // Откатываем при ошибке
        reply.status(500).send(errorResponse());
      } finally {
        client.release();
      }
    },
  );
}
