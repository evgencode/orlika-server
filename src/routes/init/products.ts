import type { ProductType } from '../../models/products.ts';
import type { FastifyInstance } from 'fastify';

type PropsType = {
  pg: FastifyInstance['pg'];
  companyId: number;
};

export const queryProducts = async ({ pg, companyId }: PropsType) => {
  const sqlProducts = `
      SELECT
        p.id,
        p.company_id,
        p.category_id,
        p.area,
        p.name,
        p.description,
        p.image,
        p.price,
        p.sort,
        p.sla,
        p.is_active
      FROM products AS p
      WHERE p.company_id = $1
      ORDER BY p.id DESC, p.sort`;

  const productsQuery = await pg.query<ProductType>(sqlProducts, [companyId]);

  return productsQuery.rows;
};
