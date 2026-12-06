import { successResponse } from '../../utils/response';

import type { FastifyInstance } from 'fastify';

export function userRoutes(fastify: FastifyInstance) {
  // "api/me" ROUTE
  fastify.get('/me', (request, reply) => {
    return reply.send(successResponse({ data: request.currentUser }));
  });
}
