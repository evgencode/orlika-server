import type { CompanyType } from '../../models/companies.ts';
import type { FastifyInstance } from 'fastify';

export const queryCompany = async (pg: FastifyInstance['pg'], companyId: number) => {
  const sql = `
    SELECT
      id,
      name,
      description,
      image,
      created_dt,
      demo_data_generated,
      timezone,
      locale,
      menu_token,
      menu_enabled
    FROM companies WHERE id = $1;`;

  const companyResult = await pg.query<CompanyType>(sql, [companyId]);

  return companyResult.rows[0];
};
