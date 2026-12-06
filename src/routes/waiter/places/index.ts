import {
  error400Response,
  error403Response,
  errorResponse,
  successResponse,
} from '../../../utils/response';
import { checkUserPlace } from '../../../utils/places';
import { APP_EVENT } from '../../../sse/utils.ts';

import { getSqlPlaces } from './queries.ts';
import { placeAssignedEvent, placeFreeUpEvent } from './events.ts';

import type { PlaceType } from '../../../models/places.ts';
import type { FastifyInstance } from 'fastify';
import type { TDataResponse } from '../../../utils/response';
import type { TSessionPayload } from '../../../utils/auth/session.ts';

export function waiterPlacesRoutes(fastify: FastifyInstance) {
  /**
   * ASSIGN-ON-ME
   */
  fastify.post<{
    Body: { id: number };
    Reply: TDataResponse<PlaceType>;
  }>('/places/assign-on-me', async (request, reply) => {
    const client = await fastify.pg.connect(); // Получаем клиента из пула
    try {
      const currentUser = request.currentUser as TSessionPayload;
      const placeId = Number(request.body.id);
      if (!(await checkUserPlace({ placeId, client, currentUser }))) {
        return reply.status(403).send(error403Response());
      }

      await client.query('BEGIN'); // Начинаем транзакцию
      const sqlUpdatePlace = 'UPDATE places SET user_id = $2 WHERE id = $1';
      await client.query(sqlUpdatePlace, [placeId, currentUser?.id]);
      const sqlUpdateOrders = 'UPDATE orders SET user_id = $2 WHERE place_id = $1';
      await client.query(sqlUpdateOrders, [placeId, currentUser?.id]);
      const currentPlaceResult = await client.query<PlaceType>(getSqlPlaces({ filterType: 'id' }), [
        placeId,
      ]);
      await client.query('COMMIT');
      if (currentPlaceResult.rows?.[0]) {
        const currentPlace = currentPlaceResult.rows?.[0];
        await fastify.redis.publish(
          APP_EVENT,
          JSON.stringify(placeAssignedEvent(currentUser, currentPlace)),
        );
        return reply.send(
          successResponse({
            data: currentPlace,
          }),
        );
      }

      return reply.status(403).send(error403Response());
    } catch (err) {
      await client.query('ROLLBACK'); // Откатываем при ошибке
      fastify.log.error(err, 'place assign internal error');
      reply.status(500).send(errorResponse());
    } finally {
      client.release();
    }
  });

  /**
   * FREE UP TABLE
   */
  fastify.post<{
    Body: { id: number };
    Reply: TDataResponse<{ id: number }>;
  }>('/places/free-up', async (request, reply) => {
    const client = await fastify.pg.connect(); // Получаем клиента из пула
    try {
      const currentUser = request.currentUser as TSessionPayload;
      const placeId = Number(request.body.id);
      if (!(await checkUserPlace({ placeId, client, currentUser }))) {
        return reply.status(403).send(error403Response());
      }

      const checkOrdersResult = await client.query<{ count: number }>(
        'SELECT count(*) FROM orders WHERE place_id = $1 AND status_id NOT IN (3,4)',
        [placeId],
      );

      if (checkOrdersResult.rows[0].count > 0) {
        return reply.status(400).send(error400Response({ code: 'error.place.hasActiveOrders' }));
      }

      await client.query('BEGIN');
      const sqlUpdatePlace = 'UPDATE places SET user_id = NULL WHERE id = $1';
      await client.query(sqlUpdatePlace, [placeId]);
      await client.query('COMMIT');
      await fastify.redis.publish(
        APP_EVENT,
        JSON.stringify(placeFreeUpEvent(currentUser, placeId)),
      );
      return reply.send(
        successResponse({
          data: { id: placeId },
        }),
      );
    } catch (err) {
      await client.query('ROLLBACK'); // Откатываем при ошибке
      fastify.log.error(err, 'place free-up internal error');
      reply.status(500).send(errorResponse());
    } finally {
      client.release();
    }
  });
}
