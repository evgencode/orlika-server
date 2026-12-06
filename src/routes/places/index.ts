import {
  error400Response,
  error403Response,
  error409Response,
  errorResponse,
  getIssues,
  successResponse,
  type TDataResponse,
  validationErrorResponse,
} from '../../utils/response';
import { getCheckUser } from '../../utils/common.ts';
import { APP_EVENT } from '../../sse/utils.ts';
import {
  placeActivationEvent,
  placeAddEvent,
  placeDeleteEvent,
  placeEditEvent,
} from '../waiter/places/events.ts';
import { queryPlaces } from '../../utils/places/queries.ts';

import { EditPlaceSchema } from './schema.ts';

import type { RawPlaceType } from '../../models/places.ts';
import type { AddPlaceRequest, EditPlaceRequest } from './models.ts';
import type { FastifyInstance } from 'fastify';
import type { ActivationRequest } from '../../models/common.ts';
import type { DatabaseError } from 'pg';

export function placesRoutes(fastify: FastifyInstance) {
  /**
   * Добавить zone. Для админа
   * POST /api/places/add
   * */
  fastify.post<AddPlaceRequest>('/add', async (request, reply) => {
    const currentUser = request.currentUser;

    // Только админ может добавлять столы
    if (currentUser?.role !== 'admin') {
      return reply.status(403).send(error403Response());
    }

    const client = await fastify.pg.connect();

    try {
      // нельзя добавлять больше MAX_PLACES_ALLOWED столов
      const maxAllowed = Number(process.env.MAX_PLACES_ALLOWED) || 0;
      const maxRes = await client.query<{ count: number }>(
        `SELECT count(*) from places WHERE company_id = $1`,
        [currentUser.companyId],
      );

      if (maxRes.rows[0].count >= Number(maxAllowed)) {
        return reply
          .status(403)
          .send(
            error403Response({ code: 'error.place.limit', params: { count: Number(maxAllowed) } }),
          );
      }

      const validatedFields = EditPlaceSchema.safeParse(request.body);
      if (!validatedFields.success) {
        return reply.status(400).send(
          validationErrorResponse({
            issues: getIssues(validatedFields.error),
            data: undefined,
          }),
        );
      }

      const { name, description, zone_id } = validatedFields.data;

      const result = await client.query<RawPlaceType>(
        `INSERT INTO places (name, description, user_id, zone_id, company_id)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, name, description, user_id, zone_id, company_id, is_active, created_dt, sort`,
        [name, description || null, null, zone_id, currentUser.companyId],
      );

      await client.query('COMMIT');

      const place = {
        ...result.rows[0],
        user_name: null,
        user_username: null,
        user_avatar: null,
        user_image: null,
      };

      await fastify.redis.publish(APP_EVENT, JSON.stringify(placeAddEvent(currentUser, place)));

      return reply.send(successResponse({ code: 'success.place.add', data: place }));
    } catch (err) {
      fastify.log.error(err);
      await client.query('ROLLBACK');
      return reply.status(500).send(errorResponse());
    } finally {
      client.release();
    }
  });

  /**
   * редактирование place. Для админа
   * POST /api/places/edit
   * */
  fastify.post<EditPlaceRequest>('/edit', async (request, reply) => {
    const currentUser = request.currentUser;

    // Только админ может добавлять юзеров
    if (currentUser?.role !== 'admin') {
      return reply.status(403).send(error403Response());
    }

    const validatedFields = EditPlaceSchema.safeParse(request.body);
    if (!validatedFields.success) {
      return reply.status(400).send(
        validationErrorResponse({
          issues: getIssues(validatedFields.error),
          data: undefined,
        }),
      );
    }

    const client = await fastify.pg.connect();

    try {
      const { id: requestId, name, description, zone_id } = validatedFields.data;

      const id = Number(requestId);

      if (!id) {
        return reply.status(400).send(error400Response());
      }

      const checkUser = await getCheckUser({ pg: client, id, table: 'places' });
      // Можем редактировать только зоны своей компании
      if (checkUser?.company_id !== currentUser.companyId) {
        return reply.status(403).send(
          error403Response({
            code: 'error.place.restrictEdit',
          }),
        );
      }

      const update = await client.query<RawPlaceType>(
        'UPDATE places SET name = $2, description = $3, zone_id = $4 WHERE id = $1 RETURNING *',
        [id, name, description || null, zone_id],
      );
      const places = await queryPlaces(client, {
        companyId: currentUser.companyId,
        id: update.rows[0].id,
      });

      await client.query('COMMIT');

      await fastify.redis.publish(
        APP_EVENT,
        JSON.stringify(placeEditEvent(currentUser, places[0])),
      );

      return reply.send(successResponse({ code: 'success.place.edit', data: places[0] }));
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (err) {
      await client.query('ROLLBACK');
      return reply.status(500).send(errorResponse());
    } finally {
      client.release();
    }
  });

  /**
   * Активация / деактивация места. Для админа
   * POST /api/places/activation
   * */
  fastify.post<ActivationRequest<RawPlaceType>>('/activation', async (request, reply) => {
    const currentUser = request.currentUser;

    // Только админ может добавлять юзеров
    if (currentUser?.role !== 'admin') {
      return reply.status(403).send(error403Response());
    }

    const type = request.body.type; // on | off
    const id = Number(request.body.id);

    if (!['on', 'off'].includes(type) || !id) {
      return reply.status(400).send(error400Response());
    }

    try {
      const checkUser = await getCheckUser({ pg: fastify.pg, id, table: 'places' });
      // Можем редактировать только зоны своей компании
      if (checkUser?.company_id !== currentUser.companyId) {
        return reply.status(403).send(
          error403Response({
            code: 'error.place.restrictEdit',
          }),
        );
      }

      if (type === 'off') {
        const checkAssigneeResult = await fastify.pg.query<{ user_id: number | null }>(
          'SELECT user_id FROM places WHERE id = $1',
          [id],
        );
        if (checkAssigneeResult.rows[0].user_id) {
          return reply.status(409).send(error409Response({ code: 'error.place.inUse' }));
        }
      }

      const update = await fastify.pg.query(
        'UPDATE places SET is_active = $2 WHERE id = $1 RETURNING id',
        [id, type === 'on'],
      );

      const places = await queryPlaces(fastify.pg, {
        companyId: currentUser.companyId,
        id: update.rows[0].id,
      });

      await fastify.redis.publish(
        APP_EVENT,
        JSON.stringify(placeActivationEvent(currentUser, places[0])),
      );

      return reply.send(successResponse({ code: 'success.place.edit', data: places[0] }));
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (err) {
      return reply.status(500).send(errorResponse());
    }
  });

  // DELETE PLACE (admin)
  fastify.post<{
    Body: { id: number };
    Reply: TDataResponse<{ id: number }>;
  }>('/delete', async (request, reply) => {
    const client = await fastify.pg.connect(); // Получаем клиента из пула
    const currentUser = request.currentUser;
    // Только админ может добавлять юзеров
    if (currentUser?.role !== 'admin') {
      return reply.status(403).send(error403Response());
    }
    const id = Number(request.body.id);
    try {
      const checkUser = await getCheckUser({ pg: fastify.pg, id, table: 'places' });
      // Можем редактировать только зоны своей компании
      if (checkUser?.company_id !== currentUser.companyId) {
        return reply.status(403).send(
          error403Response({
            code: 'error.place.restrictDelete',
          }),
        );
      }

      const checkAssigneeResult = await client.query<{ user_id: number | null }>(
        'SELECT user_id FROM places WHERE id = $1',
        [id],
      );
      if (checkAssigneeResult.rows[0].user_id) {
        return reply.status(409).send(error409Response({ code: 'error.place.inUse' }));
      }

      const checkOrdersResult = await client.query<{ count: number }>(
        'SELECT count(*) FROM orders WHERE place_id = $1 AND status_id NOT IN (3,4)',
        [id],
      );
      if (checkOrdersResult.rows[0].count > 0) {
        return reply.status(409).send(error409Response({ code: 'error.place.inUse' }));
      }

      await client.query('BEGIN');

      await client.query('UPDATE orders SET place_id = NULL WHERE place_id = $1', [id]);
      await client.query('DELETE FROM places WHERE id = $1', [id]);

      await client.query('COMMIT');

      await fastify.redis.publish(APP_EVENT, JSON.stringify(placeDeleteEvent(currentUser, id)));
      return reply.send(
        successResponse({
          data: { id },
        }),
      );
    } catch (err) {
      await client.query('ROLLBACK'); // Откатываем при ошибке
      const error = err as DatabaseError;
      // Проверяем код ошибки базы данных
      // 23503 — это стандартный код PostgreSQL для Foreign Key Violation
      if (error.code === '23503') {
        return reply.status(409).send(
          error409Response({
            code: 'error.place.inUse',
          }),
        );
      }
      // Если случилась какая-то другая ошибка
      fastify.log.error(err);
      return reply.status(500).send(errorResponse());
    } finally {
      client.release();
    }
  });
}
