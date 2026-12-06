import {
  type TDataResponse,
  error403Response,
  errorResponse,
  fieldIssue,
  successResponse,
  validationErrorResponse,
} from '../../utils/response';
import { normalizeLocale } from '../../i18n/consts.ts';
import { invalidateCompanyLocale } from '../../i18n/companyLocale.ts';
import { isSupportedTimeZone } from '../../utils/common.ts';
import { generateMenuToken } from '../../utils/publicMenu';

import type { CompanyType } from '../../models/companies.ts';
import type {
  CompanyEditBodyType,
  CompanyMenuBodyType,
  CompanyMenuResponseType,
} from './models.ts';
import type { FastifyInstance } from 'fastify';

export function companyRoutes(fastify: FastifyInstance) {
  /** COMPANY-EDIT*/
  fastify.post<{ Body: CompanyEditBodyType; Reply: TDataResponse<CompanyType> }>(
    '/edit',
    async (request, reply) => {
      const currentUser = request.currentUser;
      if (currentUser?.role !== 'admin') {
        return reply.status(403).send(error403Response());
      }
      const companyId = currentUser.companyId;
      const name = request.body.name ? String(request.body.name) : '';
      const description = request.body.description || null;

      // Язык компании необязателен: не передан — не трогаем текущее значение (COALESCE).
      const rawLocale = request.body.locale;
      if (rawLocale !== undefined && !normalizeLocale(rawLocale)) {
        return reply.status(400).send(
          validationErrorResponse({
            data: undefined,
            issues: { locale: [fieldIssue('error.badRequest')] },
          }),
        );
      }

      // Таймзона тоже необязательна: не передана — не трогаем (COALESCE).
      //
      // Принимается только зона России, которую знают и Node, и Postgres
      // (isSupportedTimeZone): чужая зона сдвинула бы границу суток в аналитике,
      // а мусор в companies.timezone уронил бы её на AT TIME ZONE.
      const rawTimezone = request.body.timezone;
      if (rawTimezone !== undefined && !(await isSupportedTimeZone(fastify.pg, rawTimezone))) {
        return reply.status(400).send(
          validationErrorResponse({
            data: undefined,
            issues: { timezone: [fieldIssue('error.badRequest')] },
          }),
        );
      }

      const client = await fastify.pg.connect(); // Получаем клиента из пула
      try {
        await client.query('BEGIN');
        const result = await client.query<CompanyType>(
          `UPDATE companies
             SET name = $2,
                 description = $3,
                 locale = COALESCE($4, locale),
                 timezone = COALESCE($5, timezone)
           WHERE id = $1
           RETURNING id, name, description, image, created_dt, timezone, locale`,
          [companyId, name, description, normalizeLocale(rawLocale) ?? null, rawTimezone ?? null],
        );
        await client.query('COMMIT');
        // Сбрасываем кэш локали: письма и вебхуки должны сразу уйти на новом языке.
        invalidateCompanyLocale(companyId);
        return reply.send(successResponse({ data: result.rows[0] }));
      } catch (err) {
        await client.query('ROLLBACK'); // Откатываем при ошибке
        fastify.log.error(err, 'company edit internal error');
        reply.status(500).send(errorResponse());
      } finally {
        client.release();
      }
    },
  );

  /**
   * QR-МЕНЮ: включить/выключить и (пере)выпустить ссылку. Для админа.
   * POST /api/company/menu  { enabled?: boolean, regenerate?: boolean }
   *
   * Токен создаётся при первом включении. Перевыпуск делает старый QR-код
   * нерабочим сразу: публичный маршрут проверяет токен в БД мимо кэша.
   */
  fastify.post<{ Body: CompanyMenuBodyType; Reply: TDataResponse<CompanyMenuResponseType> }>(
    '/menu',
    async (request, reply) => {
      const currentUser = request.currentUser;
      if (currentUser?.role !== 'admin') {
        return reply.status(403).send(error403Response());
      }

      const rawEnabled = request.body?.enabled;
      if (rawEnabled !== undefined && typeof rawEnabled !== 'boolean') {
        return reply.status(400).send(
          validationErrorResponse({
            data: undefined,
            issues: { enabled: [fieldIssue('error.badRequest')] },
          }),
        );
      }
      const regenerate = request.body?.regenerate === true;

      try {
        const current = await fastify.pg.query<CompanyMenuResponseType>(
          'SELECT menu_token, menu_enabled FROM companies WHERE id = $1',
          [currentUser.companyId],
        );
        const company = current.rows[0];
        if (!company) {
          return reply.status(403).send(error403Response());
        }

        const enabled = rawEnabled ?? company.menu_enabled;
        // Токен нужен, как только меню включают; перевыпуск — по запросу.
        const needToken = regenerate || (enabled && !company.menu_token);
        const token = needToken ? generateMenuToken() : company.menu_token;

        const result = await fastify.pg.query<CompanyMenuResponseType>(
          `UPDATE companies
              SET menu_enabled = $2,
                  menu_token = $3,
                  updated_dt = NOW()
            WHERE id = $1
        RETURNING menu_token, menu_enabled`,
          [currentUser.companyId, enabled, token],
        );
        return reply.send(successResponse({ data: result.rows[0] }));
      } catch (err) {
        fastify.log.error(err, 'company menu internal error');
        return reply.status(500).send(errorResponse());
      }
    },
  );
}
