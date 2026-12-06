import { siteConfig } from '../../site.ts';
import { sseBroker } from '../../sse/sseBroker.ts';

import type { SSEClient } from '../../sse/sseBroker.ts';
import type { TSessionPayload } from '../../utils/auth/session.ts';
import type { FastifyInstance } from 'fastify';

export function sseRoutes(fastify: FastifyInstance) {
  fastify.get('/events', (request, reply) => {
    const user = request.currentUser as TSessionPayload;

    // Ответ SSE пишется напрямую в reply.raw (writeHead), поэтому плагин
    // @fastify/cors до него не достаёт и CORS-заголовки на поток не попадают.
    // Выставляем их вручную: при credentials нужен конкретный origin, не '*'.
    const allowedOrigins = siteConfig().corsOrigins;
    const origin = request.headers.origin;

    const headers: Record<string, string> = {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no', // важно для nginx
    };

    if (origin && allowedOrigins.includes(origin)) {
      headers['Access-Control-Allow-Origin'] = origin;
      headers['Access-Control-Allow-Credentials'] = 'true';
      // eslint-disable-next-line dot-notation
      headers['Vary'] = 'Origin';
    }

    reply.raw.writeHead(200, headers);

    reply.raw.write(': connected\n\n');

    const client: SSEClient = {
      reply,
      role: user.role,
      userId: user.id,
    };

    sseBroker.add(user.companyId, client);

    request.raw.on('close', () => {
      sseBroker.remove(user.companyId, client);
    });
  });
}
