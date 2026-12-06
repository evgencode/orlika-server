import { error401Response, errorResponse, successResponse } from '../../utils/response';
import { queryPlaces } from '../../utils/places/queries.ts';

import { queryZones } from './zones.ts';
import { queryUser } from './user.ts';
import { queryCategories } from './categories.ts';
import { queryProducts } from './products.ts';
import { queryCompany } from './company.ts';

import type { FastifyInstance } from 'fastify';
import type { TSessionPayload } from '../../utils/auth/session.ts';

export function initRoutes(fastify: FastifyInstance) {
  fastify.post('/init', async (request, reply) => {
    const currentUser = request.currentUser as TSessionPayload;
    if (!currentUser?.id) {
      return reply.status(401).send(error401Response());
    }

    const companyId = currentUser.companyId;
    const isAdmin = currentUser.role === 'admin';

    try {
      const [places, zones, user, categories, products, company] = await Promise.all([
        queryPlaces(fastify.pg, {
          companyId: currentUser.companyId,
          isActive: isAdmin ? undefined : true,
        }),
        queryZones(fastify.pg, currentUser.companyId),
        queryUser(fastify.pg, currentUser.id),
        queryCategories({ pg: fastify.pg, companyId }),
        queryProducts({ pg: fastify.pg, companyId }),
        queryCompany(fastify.pg, currentUser.companyId),
      ]);
      const data = {
        places,
        zones,
        user,
        categories,
        products,
        company,
      };

      return reply.send(successResponse({ data }));
    } catch (err) {
      fastify.log.error(err, 'init failed');
      reply.status(500).send(errorResponse());
    }
  });
}
