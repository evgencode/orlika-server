import type { ZoneType } from '../../models/zones.ts';
import type { FastifyInstance } from 'fastify';

export const queryZones = async (pg: FastifyInstance['pg'], companyId: number) => {
  const sqlZones = `
      SELECT
        id,
        name,
        description,
        company_id,
        created_dt,
        sort,
        is_active
      FROM zones
      WHERE company_id = $1
      ORDER BY sort, id`;

  const zonesQuery = await pg.query<ZoneType>(sqlZones, [companyId]);

  return zonesQuery.rows;
};
