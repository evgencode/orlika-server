import fs from 'node:fs';

import {
  error400Response,
  error403Response,
  errorResponse,
  successResponse,
} from '../../utils/response';
import { ALLOWED_IMAGE_TYPES } from '../../utils/conts.ts';
import { getStaticDir, performImage } from '../../utils/upload';
import { handleError } from '../../utils/error';
import { returningFields } from '../../utils/products';
import { getSqlUsers } from '../users/queries.ts';
// import { AUDIT_EVENT } from '../../models/audit.ts';

import type { ProductType } from '../../models/products.ts';
import type {
  UploadCategoryImageRequest,
  UploadCompanyImageRequest,
  UploadProductImageRequest,
  UploadUserImageRequest,
} from './types.ts';
import type { TSessionPayload } from '../../utils/auth/session.ts';
import type { FastifyError, FastifyInstance } from 'fastify';
import type { CompanyType } from '../../models/companies.ts';
import type { TUser } from '../../models/user.ts';
import type { CategoryType } from '../../models/categories.ts';
import type { PoolClient } from 'pg';

/**
 * Чьё фото меняем: администратор может менять фото сотрудника своей компании
 * (id в query), все остальные — только своё. Возвращает null, если такого
 * пользователя нет.
 */
const resolveTargetUser = async ({
  client,
  currentUser,
  queryUserId,
}: {
  client: PoolClient;
  currentUser: TSessionPayload;
  queryUserId?: number;
}): Promise<{ userId: number; companyId: number } | null> => {
  if (currentUser.role !== 'admin' || !queryUserId) {
    return { userId: currentUser.id, companyId: currentUser.companyId };
  }

  const userId = Number(queryUserId);
  const res = await client.query<{ company_id: number }>(
    'SELECT company_id FROM users WHERE id = $1',
    [userId],
  );
  if (res.rows.length === 0) {
    return null;
  }
  return { userId, companyId: res.rows[0].company_id };
};

export function uploadRoutes(fastify: FastifyInstance) {
  /**
   * Загрузка картинки для компании
   * */
  fastify.post<UploadCompanyImageRequest>('/upload/company-image', async (request, reply) => {
    const currentUser = request.currentUser;
    if (currentUser?.role !== 'admin') {
      return reply.status(403).send(error403Response());
    }

    const client = await fastify.pg.connect();

    try {
      const data = await request.file();

      if (!data) {
        return reply.code(400).send(error400Response({ code: 'error.file.notFound' }));
      }

      if (!ALLOWED_IMAGE_TYPES.includes(data.mimetype)) {
        return reply.code(400).send(error400Response({ code: 'error.file.mimetype' }));
      }
      // Обрабатываем и сохраняем на диск изображение из буффера
      const buffer = await data.toBuffer();
      const { dbFileName, staticDir } = await performImage({
        buffer,
        companyId: currentUser.companyId,
        type: 'company-image',
      });

      const res = await client.query<CompanyType>(`SELECT id, image FROM companies WHERE id=$1`, [
        currentUser.companyId,
      ]);
      const company = res.rows[0];
      // Удалить предыдущую картинку
      if (company.image) {
        try {
          fs.unlinkSync(`${staticDir}${company.image}`);
        } catch (err) {
          fastify.log.error(err);
        }
      }
      const update = await client.query<CompanyType>(
        `UPDATE companies SET image = $2, 
         updated_dt = NOW()
         WHERE id=$1 RETURNING id, name, description, image, created_dt`,
        [currentUser.companyId, dbFileName],
      );
      await client.query('COMMIT');
      return reply.send(successResponse({ code: 'success.file.upload', data: update.rows[0] }));
    } catch (err) {
      return await handleError({
        client,
        reply,
        error: err as FastifyError,
        context: 'company image upload',
      });
    } finally {
      client.release();
    }
  });

  /**
   * Загрузка фотографии пользователя.
   *
   * ВАЖНО: фотография сотрудника — персональные данные (а если её когда-нибудь
   * начнут сверять для установления личности — ещё и биометрические, см.
   * разъяснения РКН). Она не обязательна: если фото нет, показывается
   * users.avatar — иконка из набора или картинка, посчитанная из логина.
   * Поэтому `avatar` при загрузке НЕ сбрасывается: удалив фото, человек
   * возвращается к своей иконке.
   */
  fastify.post<UploadUserImageRequest>('/upload/user-image', async (request, reply) => {
    const currentUser = request.currentUser as TSessionPayload;
    const { id: queryUserId } = request.query;

    const client = await fastify.pg.connect();

    try {
      const data = await request.file();

      if (!data) {
        return reply.code(400).send(error400Response({ code: 'error.file.notFound' }));
      }

      if (!ALLOWED_IMAGE_TYPES.includes(data.mimetype)) {
        return reply.code(400).send(error400Response({ code: 'error.file.mimetype' }));
      }

      const target = await resolveTargetUser({ client, currentUser, queryUserId });
      if (!target) {
        return reply.code(400).send(error400Response({ code: 'error.user.notFound' }));
      }
      if (target.companyId !== currentUser.companyId) {
        return reply.code(403).send(error403Response());
      }

      // Обрабатываем и сохраняем на диск изображение из буффера
      const buffer = await data.toBuffer();
      const { dbFileName, staticDir } = await performImage({
        buffer,
        companyId: target.companyId,
        type: 'user-image',
      });

      const res = await client.query<{ image: string | null }>(
        `SELECT image FROM users WHERE id = $1`,
        [target.userId],
      );
      // Удалить предыдущую картинку
      const previousImage = res.rows[0]?.image;
      if (previousImage) {
        try {
          fs.unlinkSync(`${staticDir}${previousImage}`);
        } catch (err) {
          fastify.log.error(err);
        }
      }

      await client.query('BEGIN');
      await client.query(`UPDATE users SET image = $2 WHERE id = $1`, [target.userId, dbFileName]);
      const updated = await client.query<TUser>(getSqlUsers({ filterType: 'id' }), [target.userId]);
      await client.query('COMMIT');

      // Фотография сотрудника — самая чувствительная категория ПДн в системе
      // (см. комментарий к AVATAR_GENERATED в utils/conts.ts). Загрузку
      // администратором чужого фото нужно уметь отличить от загрузки своего.
      // request.audit({
      //   eventType: AUDIT_EVENT.USER_IMAGE_UPLOADED,
      //   targetType: 'user',
      //   targetId: target.userId,
      //   affectedCount: 1,
      //   details: {
      //     selfEdit: target.userId === currentUser.id,
      //     replacedPrevious: Boolean(previousImage),
      //   },
      // });

      return reply.send(successResponse({ code: 'success.file.upload', data: updated.rows[0] }));
    } catch (err) {
      return await handleError({
        client,
        reply,
        error: err as FastifyError,
        context: 'user image upload',
      });
    } finally {
      client.release();
    }
  });

  /**
   * Удаление фотографии пользователя — возврат к иконке из набора.
   * Симметрично загрузке: срабатывает сразу, а не по кнопке «Сохранить».
   */
  fastify.delete<UploadUserImageRequest>('/upload/user-image', async (request, reply) => {
    const currentUser = request.currentUser as TSessionPayload;
    const { id: queryUserId } = request.query;

    const client = await fastify.pg.connect();

    try {
      const target = await resolveTargetUser({ client, currentUser, queryUserId });
      if (!target) {
        return reply.code(400).send(error400Response({ code: 'error.user.notFound' }));
      }
      if (target.companyId !== currentUser.companyId) {
        return reply.code(403).send(error403Response());
      }

      await client.query('BEGIN');
      const deleted = await client.query<{ image: string | null }>(
        `UPDATE users SET image = NULL WHERE id = $1 RETURNING image`,
        [target.userId],
      );
      const updated = await client.query<TUser>(getSqlUsers({ filterType: 'id' }), [target.userId]);
      await client.query('COMMIT');

      // request.audit({
      //   eventType: AUDIT_EVENT.USER_IMAGE_DELETED,
      //   targetType: 'user',
      //   targetId: target.userId,
      //   affectedCount: 1,
      //   details: { selfEdit: target.userId === currentUser.id },
      // });

      // Файл убираем после COMMIT: если транзакция откатится, картинка не
      // должна исчезнуть с диска раньше, чем ссылка на неё из базы.
      const previousImage = deleted.rows[0]?.image;
      if (previousImage) {
        try {
          fs.unlinkSync(`${getStaticDir()}${previousImage}`);
        } catch (err) {
          fastify.log.error(err);
        }
      }

      return reply.send(successResponse({ code: 'success.file.delete', data: updated.rows[0] }));
    } catch (err) {
      await client.query('ROLLBACK');
      fastify.log.error(err, 'user image delete internal error');
      return reply.status(500).send(errorResponse());
    } finally {
      client.release();
    }
  });

  /**
   * Загрузка картинки для категории
   * */
  fastify.post<UploadCategoryImageRequest>('/upload/category-image', async (request, reply) => {
    const currentUser = request.currentUser;
    const categoryId = Number(request.query.id);
    if (currentUser?.role !== 'admin' || !categoryId) {
      return reply.status(403).send(error403Response());
    }

    const client = await fastify.pg.connect();

    try {
      const data = await request.file();

      if (!data) {
        return reply.code(400).send(error400Response({ code: 'error.file.notFound' }));
      }

      if (!ALLOWED_IMAGE_TYPES.includes(data.mimetype)) {
        return reply.code(400).send(error400Response({ code: 'error.file.mimetype' }));
      }

      const checkUser = await client.query<{ company_id: number }>(
        'SELECT company_id FROM categories WHERE id = $1',
        [categoryId],
      );
      const companyId = checkUser.rows[0]?.company_id;
      // только у категорий своей компании можем обновлять картинки
      if (companyId !== currentUser.companyId) {
        return reply.code(403).send(error403Response());
      }

      // Обрабатываем и сохраняем на диск изображение из буффера
      const buffer = await data.toBuffer();
      const { dbFileName, staticDir } = await performImage({
        buffer,
        companyId: currentUser.companyId,
        type: 'category-image',
      });

      const res = await client.query<CategoryType>(`SELECT id, image FROM categories WHERE id=$1`, [
        categoryId,
      ]);
      const category = res.rows[0];
      // Удалить предыдущую картинку
      if (category?.image) {
        try {
          fs.unlinkSync(`${staticDir}${category.image}`);
        } catch (err) {
          fastify.log.error(err);
        }
      }
      const update = await client.query<CategoryType>(
        `UPDATE categories SET image = $2, updated_dt = NOW() WHERE id=$1 
        RETURNING id, parent_id, company_id, name, description, sort, image, is_active, created_dt`,
        [categoryId, dbFileName],
      );
      await client.query('COMMIT');
      return reply.send(successResponse({ code: 'success.file.upload', data: update.rows[0] }));
    } catch (err) {
      return await handleError({
        client,
        reply,
        error: err as FastifyError,
        context: 'category image upload',
      });
    } finally {
      client.release();
    }
  });

  /**
   * Загрузка картинки для продукта
   * */
  fastify.post<UploadProductImageRequest>('/upload/product-image', async (request, reply) => {
    const currentUser = request.currentUser;
    const productId = Number(request.query.id);
    if (currentUser?.role !== 'admin' || !productId) {
      return reply.status(403).send(error403Response());
    }

    const client = await fastify.pg.connect();

    try {
      const data = await request.file();

      if (!data) {
        return reply.code(400).send(error400Response({ code: 'error.file.notFound' }));
      }

      if (!ALLOWED_IMAGE_TYPES.includes(data.mimetype)) {
        return reply.code(400).send(error400Response({ code: 'error.file.mimetype' }));
      }

      const checkUser = await client.query<{ company_id: number }>(
        'SELECT company_id FROM products WHERE id = $1',
        [productId],
      );
      const companyId = checkUser.rows[0]?.company_id;
      // только у продуктов своей компании можем обновлять картинки
      if (companyId !== currentUser.companyId) {
        return reply.code(403).send(error403Response());
      }

      // Обрабатываем и сохраняем на диск изображение из буффера
      const buffer = await data.toBuffer();
      const { dbFileName, staticDir } = await performImage({
        buffer,
        companyId: currentUser.companyId,
        type: 'product-image',
      });

      const res = await client.query<ProductType>(`SELECT id, image FROM products WHERE id=$1`, [
        productId,
      ]);
      const product = res.rows[0];
      // Удалить предыдущую картинку
      if (product?.image) {
        try {
          fs.unlinkSync(`${staticDir}${product.image}`);
        } catch (err) {
          fastify.log.error(err);
        }
      }

      const update = await client.query<ProductType>(
        `UPDATE products SET image = $2, updated_dt = NOW() WHERE id=$1 
        RETURNING ${returningFields.join()}`,
        [productId, dbFileName],
      );
      await client.query('COMMIT');
      return reply.send(successResponse({ code: 'success.file.upload', data: update.rows[0] }));
    } catch (err) {
      return await handleError({
        client,
        reply,
        error: err as FastifyError,
        context: 'product image upload',
      });
    } finally {
      client.release();
    }
  });
}
