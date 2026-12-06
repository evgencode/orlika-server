import fs from 'node:fs';

import uniq from 'lodash/uniq';

import {
  error400Response,
  error403Response,
  errorResponse,
  getIssues,
  successResponse,
  validationErrorResponse,
} from '../../utils/response';
import { getStaticDir, performImage } from '../../utils/upload';
import { ALLOWED_IMAGE_TYPES } from '../../utils/conts.ts';
import { returningFields } from '../../utils/products';
import { APP_EVENT } from '../../sse/utils.ts';
import { handleError } from '../../utils/error';

import { AddProductSchema, EditProductSchema } from './schema.ts';
import {
  productActivateEvent,
  productAddEvent,
  productDeletingEvent,
  productEditEvent,
} from './events.ts';

import type { ProductType } from '../../models/products.ts';
import type { AddProductRequest, EditProductRequest, FieldsType } from './models.ts';
import type { FastifyError, FastifyInstance } from 'fastify';
import type { ActivationRequest } from '../../models/common.ts';
import type { TSessionPayload } from '../../utils/auth/session.ts';

export function productsRoutes(fastify: FastifyInstance) {
  /**
   * Добавить продукт. Для админа
   * POST /api/products/add
   * */
  fastify.post<AddProductRequest>('/add', async (request, reply) => {
    const currentUser = request.currentUser;

    // Только админ может добавлять продукты
    if (currentUser?.role !== 'admin') {
      return reply.status(403).send(error403Response());
    }

    const client = await fastify.pg.connect();
    let savedImageFileName: string | null = null;

    try {
      // проверяем на максимально допустимое число категорий
      const maxAllowed = Number(process.env.MAX_PRODUCTS_ALLOWED) || 0;
      const maxRes = await client.query<{ count: number }>(
        `SELECT count(*) from products WHERE company_id = $1`,
        [currentUser.companyId],
      );

      if (maxRes.rows[0].count >= Number(maxAllowed)) {
        return reply
          .status(403)
          .send(error403Response({ code: 'error.product.limit', params: { count: maxAllowed } }));
      }

      const parts = request.parts();
      let buffer: Buffer | undefined;
      let mimetype;
      const fields = {} as FieldsType;
      for await (const part of parts) {
        if (part.type === 'file') {
          buffer = await part.toBuffer();
          mimetype = part.mimetype;
        } else {
          fields[part.fieldname] = part.value;
        }
      }

      if (mimetype && !ALLOWED_IMAGE_TYPES.includes(mimetype)) {
        return reply.code(400).send(error400Response({ code: 'error.file.mimetype' }));
      }

      const validatedFields = AddProductSchema.safeParse(fields);

      if (!validatedFields.success) {
        const issues = getIssues(validatedFields.error);
        return reply.status(400).send(validationErrorResponse({ issues, data: undefined }));
      }

      // Обрабатываем и сохраняем на диск изображение из буффера
      let image = null;
      if (buffer) {
        const { dbFileName, fileName } = await performImage({
          buffer,
          companyId: currentUser.companyId,
          type: 'product-image',
        });
        // записываем путь к картинке в fields
        image = dbFileName;
        savedImageFileName = fileName;
      }

      const category_id = Number(fields.category_id) || null;
      const price = Number(fields.price);
      const sla = Number(fields.sla) || 1800;
      const sort = Number(fields.sort) || 100;
      const is_active = String(fields.is_active) === 'true';

      const result = await client.query(
        `INSERT INTO products (company_id, category_id, area, name, description, image, price, sort, sla, is_active) 
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           RETURNING ${returningFields.join()}`,
        [
          currentUser.companyId,
          category_id,
          fields.area,
          fields.name,
          fields.description || null,
          image,
          price,
          sort,
          sla,
          is_active,
        ],
      );

      await client.query('COMMIT');

      const product = result.rows[0];

      await fastify.redis.publish(APP_EVENT, JSON.stringify(productAddEvent(currentUser, product)));

      return reply.send(successResponse({ code: 'success.product.add', data: product }));
    } catch (err) {
      return await handleError({
        client,
        reply,
        error: err as FastifyError,
        context: 'product image upload',
        afterRollback: async () => {
          if (!savedImageFileName) {
            return;
          }

          try {
            await fs.promises.rm(savedImageFileName, { force: true });
          } catch (unlinkError) {
            fastify.log.error(unlinkError);
          }
        },
      });
    } finally {
      client.release();
    }
  });

  /**
   * Редактировать продукт. Для админа
   * POST /api/products/edit
   * */
  fastify.post<EditProductRequest>('/edit', async (request, reply) => {
    const currentUser = request.currentUser;

    // Только админ может добавлять продукты
    if (currentUser?.role !== 'admin') {
      return reply.status(403).send(error403Response());
    }

    const validatedFields = EditProductSchema.safeParse(request.body);
    if (!validatedFields.success) {
      return reply.status(400).send(
        validationErrorResponse({
          issues: getIssues(validatedFields.error),
          data: undefined,
        }),
      );
    }

    const client = await fastify.pg.connect();

    try {
      const {
        id,
        category_id: requestCategoryId,
        area,
        name,
        description,
        price: requestPrice,
        sla: requestSla,
        sort: requestSort,
        is_active,
      } = validatedFields.data;
      // Можем редактировать только свои продукты
      const checkRes = await client.query<{ id: number; company_id: number; name: string }>(
        'SELECT id, company_id, name from products WHERE id = $1',
        [id],
      );
      const check = checkRes.rows[0];
      if (check?.company_id !== currentUser.companyId) {
        return reply.status(403).send(
          error403Response({
            code: 'error.product.restrictEdit',
          }),
        );
      }

      const price = parseFloat(requestPrice.toFixed(2));
      const sla = Number(requestSla) || 1800;
      const sort = Number(requestSort) || 100;

      let category_id = Number(requestCategoryId) || null;
      if (category_id && category_id <= 0) {
        category_id = null;
      }
      const result = await client.query(
        `UPDATE products 
            SET category_id = $2, area = $3, name = $4, description = $5, price = $6, sort = $7, sla = $8, is_active = $9, updated_dt = NOW() 
            WHERE id = $1 RETURNING ${returningFields.join()}`,
        [
          check.id,
          category_id || null,
          area,
          name,
          description || null,
          price,
          sort,
          sla,
          is_active,
        ],
      );

      // обновить имя в заказах
      if (check?.name !== name) {
        await client.query('UPDATE order_items SET product_name = $1 WHERE product_id = $2', [
          name,
          check.id,
        ]);
      }

      await client.query('COMMIT');

      const product = result.rows[0];

      await fastify.redis.publish(
        APP_EVENT,
        JSON.stringify(productEditEvent(currentUser, product)),
      );

      return reply.send(successResponse({ code: 'success.product.edit', data: product }));
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (err) {
      await client.query('ROLLBACK');
      return reply.status(500).send(errorResponse());
    } finally {
      client.release();
    }
  });

  /**
   * Активировать / деактивировать продукт. Для админа
   * POST /api/products/activation
   * */
  fastify.post<ActivationRequest<ProductType>>('/activation', async (request, reply) => {
    const currentUser = request.currentUser as TSessionPayload;

    // Только админ и кухня могут отключать продукты
    if (!['admin', 'kitchen'].includes(currentUser?.role)) {
      return reply.status(403).send(error403Response());
    }

    const type = request.body.type;
    const id = Number(request.body.id);

    if (!['on', 'off'].includes(type) || !id) {
      return reply.status(400).send(error400Response());
    }

    const client = await fastify.pg.connect();

    try {
      const checkRes = await client.query<{ id: number; company_id: number }>(
        'SELECT id, company_id FROM products WHERE id = $1',
        [id],
      );
      const check = checkRes.rows[0];
      if (check?.company_id !== currentUser.companyId) {
        return reply.status(403).send(
          error403Response({
            code: 'error.product.restrictEdit',
          }),
        );
      }

      const result = await client.query(
        `UPDATE products SET is_active = $2 WHERE id = $1 RETURNING ${returningFields.join()}`,
        [id, type === 'on'],
      );
      const product = result.rows[0];

      await client.query('COMMIT');

      await fastify.redis.publish(
        APP_EVENT,
        JSON.stringify(productActivateEvent(currentUser, product)),
      );
      return reply.send(successResponse({ code: 'success.product.edit', data: product }));
    } catch (err) {
      await client.query('ROLLBACK');
      fastify.log.error(err);
      return reply.status(500).send(errorResponse());
    } finally {
      client.release();
    }
  });

  /**
   * Активировать / деактивировать продукт. Для админа
   * POST /api/products/delete
   * */
  fastify.post<ActivationRequest<{ id: number }>>('/delete', async (request, reply) => {
    const currentUser = request.currentUser;

    // Только админ может добавлять продукты
    if (currentUser?.role !== 'admin') {
      return reply.status(403).send(error403Response());
    }
    const id = Number(request.body.id);

    const client = await fastify.pg.connect();

    try {
      const checkRes = await client.query<{ id: number; order_status_id: number }>(
        `SELECT orders.id, orders.status_id as order_status_id
            FROM order_items 
            JOIN orders ON order_items.order_id = orders.id WHERE order_items.product_id = $1`,
        [id],
      );
      const check = checkRes.rows[0];
      // если заказ продукта НЕ в статусе done (Завершен) или cancel (Отменен)
      if (check && ![3, 4].includes(check.order_status_id)) {
        return reply.status(400).send(
          error400Response({
            code: 'error.product.usedInOrders',
            params: { orders: uniq(checkRes.rows.map(o => o.id)).join() },
          }),
        );
      }

      await client.query(`UPDATE order_items SET product_id = NULL WHERE product_id = $1`, [id]);

      const deleteRes = await client.query<{ image: string | null }>(
        `DELETE FROM products WHERE id = $1 RETURNING image`,
        [id],
      );

      await client.query('COMMIT');

      // удаляем картинку, ежели есть
      if (deleteRes.rows[0] && deleteRes.rows[0].image) {
        const { image } = deleteRes.rows[0];
        const staticDir = getStaticDir();
        const imageFullPath = staticDir + image;
        try {
          fs.unlinkSync(imageFullPath);
        } catch (err) {
          fastify.log.error(err);
        }
      }

      await fastify.redis.publish(APP_EVENT, JSON.stringify(productDeletingEvent(currentUser, id)));

      return reply.send(successResponse({ code: 'success.product.delete', data: { id } }));
    } catch {
      await client.query('ROLLBACK');
      return reply.status(500).send(errorResponse());
    } finally {
      client.release();
    }
  });
}
