import fs from 'node:fs';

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
import { APP_EVENT } from '../../sse/utils.ts';
import { handleError } from '../../utils/error';

import { AddCategorySchema, EditCategorySchema } from './schema.ts';
import {
  categoryActivationEvent,
  categoryAddEvent,
  categoryDeletingEvent,
  categoryEditEvent,
} from './events.ts';

import type {
  AddCategoryRequest,
  DeleteCategoryRequest,
  EditCategoryRequest,
  FieldsType,
} from './models.ts';
import type { FastifyError, FastifyInstance } from 'fastify';
import type { ActivationRequest } from '../../models/common.ts';
import type { CategoryType } from '../../models/categories.ts';
import type { DatabaseError } from 'pg';

const returningFields = [
  'id',
  'parent_id',
  'name',
  'description',
  'sort',
  'image',
  'is_active',
  'created_dt',
  'updated_dt',
];

export function categoriesRoutes(fastify: FastifyInstance) {
  /**
   * Добавить категорию. Для админа
   * POST /api/categories/add
   * */
  fastify.post<AddCategoryRequest>('/add', async (request, reply) => {
    const currentUser = request.currentUser;

    // Только админ может добавлять категории
    if (currentUser?.role !== 'admin') {
      return reply.status(403).send(error403Response());
    }

    const client = await fastify.pg.connect();
    let savedImageFileName: string | null = null;

    try {
      // проверяем на максимально допустимое число категорий
      const maxAllowed = Number(process.env.MAX_CATEGORIES_ALLOWED) || 0;
      const maxRes = await client.query<{ count: number }>(
        `SELECT count(*) from categories WHERE company_id = $1`,
        [currentUser.companyId],
      );

      if (maxRes.rows[0].count >= Number(maxAllowed)) {
        return reply
          .status(403)
          .send(error403Response({ code: 'error.category.limit', params: { count: maxAllowed } }));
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

      const validatedFields = AddCategorySchema.safeParse(fields);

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
          type: 'category-image',
        });
        // записываем путь к картинке в fields
        image = dbFileName;
        savedImageFileName = fileName;
      }

      const result = await client.query(
        `INSERT INTO categories (company_id, parent_id, name, description, image) 
           VALUES ($1, $2, $3, $4, $5)
           RETURNING ${returningFields.join()}`,
        [
          currentUser.companyId,
          Number(fields.parent_id) || null,
          fields.name,
          fields.description || null,
          image, // картинка
        ],
      );

      await client.query('COMMIT');

      const category = result.rows[0];
      await fastify.redis.publish(
        APP_EVENT,
        JSON.stringify(categoryAddEvent(currentUser, category)),
      );

      return reply.send(successResponse({ code: 'success.category.add', data: category }));
    } catch (err) {
      return await handleError({
        client,
        reply,
        error: err as FastifyError,
        context: 'category image upload',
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
   * Редактировать категорию. Для админа
   * POST /api/categories/edit
   * */
  fastify.post<EditCategoryRequest>('/edit', async (request, reply) => {
    const currentUser = request.currentUser;

    // Только админ может добавлять категории
    if (currentUser?.role !== 'admin') {
      return reply.status(403).send(error403Response());
    }

    const validatedFields = EditCategorySchema.safeParse(request.body);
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
      const { id, parent_id, name, description } = validatedFields.data;
      // Можем редактировать только свои категории
      const checkRes = await client.query<{ id: number; company_id: number; name: string }>(
        'SELECT id, company_id, name from categories WHERE id = $1',
        [id],
      );
      const check = checkRes.rows[0];
      if (check?.company_id !== currentUser.companyId) {
        return reply.status(403).send(
          error403Response({
            code: 'error.category.restrictEdit',
          }),
        );
      }

      // Проверка на циклические зависимости. Когда parent_id двух категорий ссылаются друг на друга
      // ищем дочернюю категорию, у которой parent_id
      const checkCyclicDepsRes = await client.query<{ id: number; parent_id: number }>(
        'SELECT id, parent_id from categories WHERE id = $1',
        [parent_id],
      );
      const checkCyclicDeps = checkCyclicDepsRes.rows[0];
      if (checkCyclicDeps && checkCyclicDeps.parent_id == id) {
        return reply.status(400).send(
          error400Response({
            code: 'error.category.cyclicParent',
          }),
        );
      }
      const result = await client.query(
        `UPDATE categories 
            SET name = $2, description = $3, parent_id = $4, updated_dt = NOW() 
            WHERE id = $1 RETURNING ${returningFields.join()}`,
        [check.id, name, description || null, parent_id || null],
      );

      await client.query('COMMIT');

      const category = result.rows[0];
      await fastify.redis.publish(
        APP_EVENT,
        JSON.stringify(categoryEditEvent(currentUser, category)),
      );

      return reply.send(successResponse({ code: 'success.category.edit', data: category }));
    } catch (err) {
      await client.query('ROLLBACK');
      fastify.log.error(err, 'category edit internal error');
      return reply.status(500).send(errorResponse());
    } finally {
      client.release();
    }
  });

  /**
   * Активировать / деактивировать категорию. Для админа
   * POST /api/categories/activation
   * */
  fastify.post<ActivationRequest<CategoryType>>('/activation', async (request, reply) => {
    const currentUser = request.currentUser;

    // Только админ может добавлять категории
    if (currentUser?.role !== 'admin') {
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
        'SELECT id, company_id FROM categories WHERE id = $1',
        [id],
      );
      const check = checkRes.rows[0];
      // Можем редактировать категории только своей компании
      if (check?.company_id !== currentUser.companyId) {
        return reply.status(403).send(
          error403Response({
            code: 'error.category.restrictEdit',
          }),
        );
      }

      const result = await client.query(
        `UPDATE categories SET is_active = $2 WHERE id = $1 RETURNING ${returningFields.join()}`,
        [id, type === 'on'],
      );

      // отключаем дочерние категории
      if (type === 'off') {
        await client.query(`UPDATE categories SET is_active = $2 WHERE parent_id = $1`, [
          id,
          'off',
        ]);
      }

      await client.query('COMMIT');

      const category = result.rows[0];
      await fastify.redis.publish(
        APP_EVENT,
        JSON.stringify(categoryActivationEvent(currentUser, category)),
      );

      return reply.send(
        successResponse({
          code: type === 'on' ? 'success.category.activate' : 'success.category.deactivate',
          data: category,
        }),
      );
    } catch (err) {
      await client.query('ROLLBACK');
      fastify.log.error(err, 'category activation edit internal error');
      return reply.status(500).send(errorResponse());
    } finally {
      client.release();
    }
  });

  /**
   * Удалить категорию. Для админа
   * POST /api/categories/delete
   * */
  fastify.post<DeleteCategoryRequest>('/delete', async (request, reply) => {
    const currentUser = request.currentUser;

    // Только админ может добавлять категории
    if (currentUser?.role !== 'admin') {
      return reply.status(403).send(error403Response());
    }
    const id = Number(request.body.id);

    try {
      const checkRes = await fastify.pg.query<Pick<CategoryType, 'id' | 'company_id' | 'image'>>(
        'SELECT id, company_id, image FROM categories WHERE id = $1',
        [id],
      );
      const checkCategory = checkRes.rows[0];
      // Можем удалять категории только своей компании
      if (checkCategory?.company_id !== currentUser.companyId) {
        return reply.status(403).send(
          error403Response({
            code: 'error.category.restrictDelete',
          }),
        );
      }

      const result = await fastify.pg.query('DELETE FROM categories WHERE id = $1', [id]);

      // Если ни одна строка не удалена (id не найден)
      if (result.rowCount === 0) {
        return reply.code(404).send(
          error400Response({
            code: 'error.category.notFound',
          }),
        );
      }

      // удаляем картинку
      if (checkCategory?.image) {
        const image = checkCategory?.image;
        const staticDir = getStaticDir();
        const imageFullPath = staticDir + image;
        try {
          fs.unlinkSync(imageFullPath);
        } catch (err) {
          fastify.log.error(err);
        }
      }

      await fastify.redis.publish(
        APP_EVENT,
        JSON.stringify(categoryDeletingEvent(currentUser, id)),
      );
      return reply.send(successResponse({ code: 'success.category.delete', data: { id } }));
      // eslint-disable-next-l2 q ine @typescript-eslint/no-unused-vars
    } catch (err: unknown) {
      const error = err as DatabaseError;
      // Проверяем код ошибки базы данных
      // 23503 — это стандартный код PostgreSQL для Foreign Key Violation
      if (error.code === '23503') {
        return reply.status(400).send(
          error400Response({
            code: 'error.category.notEmpty',
          }),
        );
      }
      fastify.log.error(err, 'category delete internal error');
      return reply.status(500).send(errorResponse());
    }
  });
}
