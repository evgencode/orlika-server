import { authOnRequestHook } from '../hooks/authOnRequestHook.ts';
import { sseRoutes } from '../routes/sse';
import { initRoutes } from '../routes/init';
import { waiterOrdersRoutes } from '../routes/waiter/orders';
import { waiterPlacesRoutes } from '../routes/waiter/places';
import { kitchenOrdersRoutes } from '../routes/kitchen/orders';
import { orderItemsRoutes } from '../routes/orderItems';
import { userRoutes } from '../routes/user';
import { uploadRoutes } from '../routes/upload';
import { companyRoutes } from '../routes/company';
import { usersRoutes } from '../routes/users';
import { zonesRoutes } from '../routes/zones';
import { placesRoutes } from '../routes/places';
import { categoriesRoutes } from '../routes/categories';
import { productsRoutes } from '../routes/products';
import { ordersRoutes } from '../routes/orders';
import { supportRoutes } from '../routes/support';
import { adminIntegrationsRoutes } from '../routes/integrations';
import { dataRoutes } from '../routes/data';
import { dashboardRoutes } from '../routes/dashboard';

import type { FastifyInstance, FastifyPluginOptions } from 'fastify';

export default function protectedRoutesPlugin(
  fastify: FastifyInstance,
  _options: FastifyPluginOptions,
  done: () => void,
) {
  fastify.decorateRequest('currentUser');
  fastify.addHook('onRequest', authOnRequestHook);

  // SSE Routes /api/events
  fastify.register(sseRoutes);
  // Регистрируем маршруты внутри плагина
  // /api/init
  fastify.register(initRoutes);

  // Загрузка файлов
  fastify.register(uploadRoutes);
  // /api/me
  fastify.register(userRoutes);

  /** Order-Items Routes */
  // api/order-items/*
  fastify.register(orderItemsRoutes, { prefix: '/order-items' });

  /** Waiter Routes  */
  // api/waiter/orders/*
  fastify.register(waiterOrdersRoutes, { prefix: '/waiter' });
  // api/waiter/places/*
  fastify.register(waiterPlacesRoutes, { prefix: '/waiter' });

  /** Kitchen Routes */
  // api/kitchen/orders/*
  fastify.register(kitchenOrdersRoutes, { prefix: '/kitchen' });

  /** Admin Routes */
  // api/company/*
  fastify.register(companyRoutes, { prefix: '/company' });
  // api/users/*
  fastify.register(usersRoutes, { prefix: '/users' });
  // api/zones/*
  fastify.register(zonesRoutes, { prefix: '/zones' });
  // api/places/*
  fastify.register(placesRoutes, { prefix: '/places' });
  // api/categories/*
  fastify.register(categoriesRoutes, { prefix: '/categories' });
  // api/products/*
  fastify.register(productsRoutes, { prefix: '/products' });
  // api/orders/*
  fastify.register(ordersRoutes, { prefix: '/orders' });
  // api/support/*
  fastify.register(supportRoutes, { prefix: '/support' });
  // api/integrations/*
  fastify.register(adminIntegrationsRoutes, { prefix: '/integrations' });

  // api/data/generate
  fastify.register(dataRoutes, { prefix: '/data' });

  // api/dashboard/*
  fastify.register(dashboardRoutes, { prefix: '/dashboard' });

  done();
}
