import {
  error400Response,
  error403Response,
  error409Response,
  errorResponse,
  getIssues,
  successResponse,
  validationErrorResponse,
} from '../../utils/response';
import { getCheckUser } from '../../utils/common.ts';
import { APP_EVENT } from '../../sse/utils.ts';

import { AddZoneSchema, EditZoneSchema } from './schema.ts';
import { zoneActivationEvent, zoneAddEvent, zoneDeleteEvent, zoneEditEvent } from './events.ts';

import type { ZoneType } from '../../models/zones.ts';
import type { AddZoneRequest, EditZoneRequest } from './models.ts';
import type { FastifyInstance } from 'fastify';
import type { ActivationRequest } from '../../models/common.ts';
import type { DatabaseError } from 'pg';

export function zonesRoutes(fastify: FastifyInstance) {
  /**
   * Добавить zone. Для админа
   * POST /api/zones/add
   * */
  fastify.post<AddZoneRequest>('/add', async (request, reply) => {
    const currentUser = request.currentUser;

    // Только админ может добавлять юзеров
    if (currentUser?.role !== 'admin') {
      return reply.status(403).send(error403Response());
    }

    const client = await fastify.pg.connect();

    try {
      // нельзя добавлять больше MAX_ZONES_ALLOWED зон
      const maxZonesAllowed = Number(process.env.MAX_ZONES_ALLOWED) || 0;
      const maxRes = await client.query<{ count: number }>(
        `SELECT count(*) from zones WHERE company_id = $1`,
        [currentUser.companyId],
      );

      if (maxRes.rows[0].count >= Number(maxZonesAllowed)) {
        return reply.status(403).send(
          error403Response({
            code: 'error.zone.limit',
            params: { count: Number(maxZonesAllowed) },
          }),
        );
      }

      const validatedFields = AddZoneSchema.safeParse(request.body);
      if (!validatedFields.success) {
        return reply.status(400).send(
          validationErrorResponse({
            issues: getIssues(validatedFields.error),
            data: undefined,
          }),
        );
      }

      const { name, description } = validatedFields.data;

      const result = await client.query<ZoneType>(
        `INSERT INTO zones (name, description, company_id)
         VALUES ($1, $2, $3)
         RETURNING *`,
        [name, description || null, currentUser.companyId],
      );

      await client.query('COMMIT');

      await fastify.redis.publish(
        APP_EVENT,
        JSON.stringify(zoneAddEvent(currentUser, result.rows[0])),
      );

      return reply.send(successResponse({ code: 'success.zone.add', data: result.rows[0] }));
    } catch (err) {
      fastify.log.error(err);
      await client.query('ROLLBACK');
      fastify.log.error(err, 'zone add internal error');
      return reply.status(500).send(errorResponse());
    } finally {
      client.release();
    }
  });

  /**
   * Добавить zone. Для админа
   * POST /api/zones/edit
   * */
  fastify.post<EditZoneRequest>('/edit', async (request, reply) => {
    const currentUser = request.currentUser;

    // Только админ может редактировать зоны
    if (currentUser?.role !== 'admin') {
      return reply.status(403).send(error403Response());
    }

    const validatedFields = EditZoneSchema.safeParse(request.body);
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
      const { id, name, description } = validatedFields.data;

      const checkUser = await getCheckUser({
        pg: client,
        id,
        table: 'zones',
      });
      // Можем редактировать только зоны своей компании
      if (checkUser?.company_id !== currentUser.companyId) {
        return reply.status(403).send(
          error403Response({
            code: 'error.zone.restrictEdit',
          }),
        );
      }

      const result = await client.query<ZoneType>(
        'UPDATE zones SET name = $2, description = $3 WHERE id = $1 RETURNING *',
        [id, name, description || null],
      );

      await client.query('COMMIT');

      await fastify.redis.publish(
        APP_EVENT,
        JSON.stringify(zoneEditEvent(currentUser, result.rows[0])),
      );

      return reply.send(successResponse({ code: 'success.zone.edit', data: result.rows[0] }));
    } catch (err) {
      await client.query('ROLLBACK');
      fastify.log.error(err, 'zone edit internal error');
      return reply.status(500).send(errorResponse());
    } finally {
      client.release();
    }
  });

  /**
   * Активация / деактивация зоны. Для админа
   * POST /api/zones/activation
   * */
  fastify.post<ActivationRequest<ZoneType>>('/activation', async (request, reply) => {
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
      const checkUser = await getCheckUser({ pg: fastify.pg, id, table: 'zones' });
      // Можем редактировать только зоны своей компании
      if (checkUser?.company_id !== currentUser.companyId) {
        return reply.status(403).send(
          error403Response({
            code: 'error.zone.restrictEdit',
          }),
        );
      }

      const result = await fastify.pg.query(
        'UPDATE zones SET is_active = $2 WHERE id = $1 RETURNING *',
        [id, type === 'on'],
      );

      await fastify.redis.publish(
        APP_EVENT,
        JSON.stringify(zoneActivationEvent(currentUser, result.rows[0])),
      );

      return reply.send(successResponse({ code: 'success.zone.edit', data: result.rows[0] }));
    } catch (err) {
      fastify.log.error(err, 'zone activation internal error');
      return reply.status(500).send(errorResponse());
    }
  });

  // DELETE ZONE
  fastify.post<ActivationRequest<ZoneType>>('/delete', async (request, reply) => {
    const currentUser = request.currentUser;
    const client = await fastify.pg.connect();
    // Только админ может добавлять юзеров
    if (currentUser?.role !== 'admin') {
      return reply.status(403).send(error403Response());
    }
    const id = Number(request.body.id);

    try {
      const checkUser = await getCheckUser({ pg: fastify.pg, id, table: 'zones' });
      // Можем редактировать только зоны своей компании
      if (checkUser?.company_id !== currentUser.companyId) {
        return reply.status(403).send(
          error403Response({
            code: 'error.zone.restrictEdit',
          }),
        );
      }

      const result = await client.query('DELETE FROM zones WHERE id = $1 RETURNING *', [id]);

      await fastify.redis.publish(
        APP_EVENT,
        JSON.stringify(zoneDeleteEvent(currentUser, result.rows[0])),
      );

      return reply.send(successResponse({ code: 'success.zone.edit', data: result.rows[0] }));
    } catch (err: unknown) {
      const error = err as DatabaseError;
      // Проверяем код ошибки базы данных
      // 23503 — это стандартный код PostgreSQL для Foreign Key Violation
      if (error.code === '23503') {
        // 409 conflict
        return reply.status(409).send(
          error409Response({
            code: 'error.zone.notEmpty',
          }),
        );
      }
      // Если случилась какая-то другая ошибка
      fastify.log.error(err, 'zone delete internal error');
      return reply.status(500).send(errorResponse());
    } finally {
      client.release();
    }
  });
}
