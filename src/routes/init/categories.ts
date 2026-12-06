import type { CategoryType } from '../../models/categories.ts';
import type { FastifyInstance } from 'fastify';

type PropsType = {
  pg: FastifyInstance['pg'];
  companyId: number;
};

export const queryCategories = async ({ pg, companyId }: PropsType) => {
  const sqlCategories = `
      SELECT
        cat.id,
        cat.parent_id,
        cat.company_id,
        cat.name,
        cat.description,
        cat.sort,
        cat.image,
        cat.is_active
      FROM categories AS cat
      WHERE cat.company_id = $1
      ORDER BY cat.id DESC, cat.sort`;

  const categoriesQuery = await pg.query<CategoryType>(sqlCategories, [companyId]);

  return categoriesQuery.rows;
};
