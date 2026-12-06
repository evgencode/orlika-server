import type { TUser } from '../../models/user.ts';
import type { FastifyInstance } from 'fastify';

export const queryUser = async (pg: FastifyInstance['pg'], userId: number) => {
  const sqlUser = `
      SELECT
        u.id,
        u.username,
        u.company_id,
        u.role,
        u.is_active,
        u.name,
        u.avatar,
        u.image,
        co.name as company_name,
        co.description as company_description,
        co.image as company_image
      FROM users u
      INNER JOIN companies co ON u.company_id = co.id
      WHERE u.id = $1`;

  const zonesResult = await pg.query<TUser>(sqlUser, [userId]);

  return zonesResult.rows[0];
};
