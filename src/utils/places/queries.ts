import type { PoolClient } from 'pg';
import type { PlaceType } from '../../models/places.ts';
import type { FastifyInstance } from 'fastify';

type QueryPlacesFilter = {
  companyId: number;
  id?: number;
  isActive?: boolean;
};
export const queryPlaces = async (
  client: FastifyInstance['pg'] | PoolClient,
  filter: QueryPlacesFilter,
) => {
  const { companyId, id, isActive } = filter;
  let where = `pl.${id ? 'id' : 'company_id'} = $1`;
  const params: (number | boolean)[] = id ? [id] : [companyId];
  if (typeof isActive === 'boolean') {
    where += ' AND pl.is_active = $2';
    params.push(Boolean(isActive));
  }
  const sqlPlaces = `SELECT
       pl.id,
       pl.name,
       pl.description,
       pl.user_id,
       pl.company_id,
       pl.zone_id,
       pl.sort,
       pl.is_active,
       u.name user_name,
       u.username user_username,
       u.avatar user_avatar,
       u.image user_image,
       u.role user_role
   FROM places pl
   LEFT JOIN users u ON pl.user_id = u.id
   WHERE ${where}
   ORDER BY pl.user_id DESC, pl.sort`;

  const placesQuery = await client.query<PlaceType>(sqlPlaces, params);

  return placesQuery.rows;
};
