import {
  error404Response,
  errorResponse,
  rateLimitResponse,
  successResponse,
} from '../../utils/response';
import { filterVisibleCategories, isMenuTokenFormat } from '../../utils/publicMenu';

import type { FastifyInstance, FastifyPluginOptions } from 'fastify';
import type { TDataResponse } from '../../utils/response';
import type {
  PublicMenuCategoryType,
  PublicMenuCompanyType,
  PublicMenuProductType,
  PublicMenuType,
} from '../../models/publicMenu.ts';

type CompanyByTokenRow = PublicMenuCompanyType & { id: number };

/**
 * Витрина меню: активные категории, у которых активна вся цепочка родителей,
 * и активные блюда из них (плюс блюда без категории — в админке они лежат в корне).
 * Два простых запроса по company_id (оба покрыты индексами), отбор — в памяти.
 */
async function queryPublicMenu(
  fastify: FastifyInstance,
  companyId: number,
): Promise<Omit<PublicMenuType, 'company'>> {
  const [categoriesRes, productsRes] = await Promise.all([
    fastify.pg.query<PublicMenuCategoryType>(
      `SELECT id, parent_id, name, description, image, sort
         FROM categories
        WHERE company_id = $1 AND is_active = TRUE
        ORDER BY sort, id`,
      [companyId],
    ),
    fastify.pg.query<PublicMenuProductType>(
      `SELECT id, category_id, name, description, image, price, sort
         FROM products
        WHERE company_id = $1 AND is_active = TRUE
        ORDER BY sort, id`,
      [companyId],
    ),
  ]);

  const categories = filterVisibleCategories(categoriesRes.rows);
  const visibleIds = new Set(categories.map(category => category.id));

  return {
    categories,
    products: productsRes.rows
      .filter(product => product.category_id === null || visibleIds.has(product.category_id))
      // numeric из pg приходит строкой
      .map(product => ({ ...product, price: Number(product.price) })),
  };
}

/**
 * Публичные маршруты: без авторизации, CSRF и сессии.
 * Регистрируются вне protectedRoutesPlugin, префикс /public.
 */
export function publicRoutes(
  fastify: FastifyInstance,
  _options: FastifyPluginOptions,
  done: () => void,
) {
  /**
   * QR-меню ресторана.
   * GET /public/menu/:token
   */
  fastify.get<{ Params: { token: string }; Reply: TDataResponse<PublicMenuType> }>(
    '/menu/:token',
    {
      config: {
        rateLimit: {
          // Гости заведения сидят на одном Wi-Fi, то есть за одним IP.
          // Общий лимит (60/мин на IP) положил бы меню уже на полном зале,
          // поэтому здесь свой — щедрый, но всё ещё отсекающий перебор токенов.
          max: 300,
          timeWindow: '1 minute',
          keyGenerator: request => `rl:public-menu:${request.ip}`,
          errorResponseBuilder: (_request, context) => rateLimitResponse(context.after),
        },
      },
    },
    async (request, reply) => {
      const token = request.params.token;
      if (!isMenuTokenFormat(token)) {
        return reply.status(404).send(error404Response());
      }

      try {
        // Выключенное меню, перевыпущенная ссылка или истёкшая подписка — 404.
        const companyRes = await fastify.pg.query<CompanyByTokenRow>(
          `SELECT id, name, description, image
             FROM companies
            WHERE menu_token = $1
              AND menu_enabled = TRUE
              AND expiration_dt > NOW()`,
          [token],
        );
        const companyRow = companyRes.rows[0];
        if (!companyRow) {
          return reply.status(404).send(error404Response());
        }
        const { id: companyId, ...company } = companyRow;

        const content = await queryPublicMenu(fastify, companyId);

        return reply.send(successResponse({ data: { company, ...content } }));
      } catch (err) {
        fastify.log.error(err, 'public menu failed');
        return reply.status(500).send(errorResponse());
      }
    },
  );

  done();
}
