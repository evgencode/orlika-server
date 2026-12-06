import fs from 'node:fs';
import path from 'node:path';

import { error403Response, errorResponse, successResponse } from '../../utils/response';
import { hashPassword } from '../../utils/auth/session.ts';
import { getCompanyLocale } from '../../i18n/companyLocale.ts';

import { DEMO_USERS, getDemoContent, getDemoPeopleByRole } from './consts.ts';
import {
  generatePassword,
  generateUniqueLogin,
  randomAvatar,
  randomItem,
  seedImageFromDisk,
} from './utils.ts';

import type { FastifyInstance } from 'fastify';
import type { TSessionPayload } from '../../utils/auth/session.ts';
import type { TDataResponse } from '../../utils/response';

// Папка с демо-данными.
// В dev (tsx запускает исходники) import.meta.dirname === src/routes/data,
// поэтому ../../demo-data === src/demo-data и всё работает.
// В production код собран pkgroll в один бандл index.mjs, и import.meta.dirname
// указывает на папку с бандлом (корень деплоя), а не на src — относительный путь
// ../../demo-data ломается и папка не находится. Поэтому в production путь
// задаётся явно через переменную окружения DEMO_DATA_DIR (см. .env.production),
// а относительный fallback остаётся только для локального dev-режима.
const DEMO_DATA_DIR =
  process.env.DEMO_DATA_DIR ?? path.resolve(import.meta.dirname, '../../demo-data');

type GenerateReply = TDataResponse<{
  zones: number;
  places: number;
  users: number;
  categories: number;
  products: number;
}>;

export function dataRoutes(fastify: FastifyInstance) {
  /**
   * Наполнить базу демо-данными. Для админа.
   * POST /api/data/generate
   */
  fastify.post<{ Reply: GenerateReply }>('/generate', async (request, reply) => {
    const currentUser = request.currentUser as TSessionPayload;

    // Только админ может наполнять демо-данными
    if (currentUser?.role !== 'admin') {
      return reply.status(403).send(error403Response());
    }

    // Без папки demo-data продукты не создадутся и картинки не сгенерируются.
    // Падаем явно, а не «тихим» частичным успехом (см. комментарий к DEMO_DATA_DIR).
    if (!fs.existsSync(DEMO_DATA_DIR)) {
      fastify.log.error(`demo generate: DEMO_DATA_DIR not found: ${DEMO_DATA_DIR}`);
      return reply.status(500).send(errorResponse());
    }

    const companyId = currentUser.companyId;
    // Демо-контент создаётся на языке компании (companies.locale), а не на языке
    // текущего запроса: это данные в БД, их увидит вся команда ресторана.
    const demo = getDemoContent(await getCompanyLocale(fastify.pg, companyId));
    const client = await fastify.pg.connect();
    // пути к сохранённым на диск картинкам — для отката при ошибке
    const savedImages: string[] = [];

    try {
      await client.query('BEGIN');

      // 1. Зоны
      const zoneIds: number[] = [];
      for (const zone of demo.zones) {
        const res = await client.query<{ id: number }>(
          `INSERT INTO zones (name, description, company_id)
           VALUES ($1, $2, $3)
           RETURNING id`,
          [zone.name, zone.description || null, companyId],
        );
        zoneIds.push(res.rows[0].id);
      }

      // 2. Столы (places) — привязаны к зонам по zoneIndex
      let placesCount = 0;
      for (const place of demo.places) {
        await client.query(
          `INSERT INTO places (name, description, user_id, zone_id, company_id)
           VALUES ($1, $2, $3, $4, $5)`,
          [place.name, place.description || null, null, zoneIds[place.zoneIndex], companyId],
        );
        placesCount += 1;
      }

      // 3. Пользователи (waiter / kitchen / bar)
      let usersCount = 0;
      for (const demoUser of DEMO_USERS) {
        const username = await generateUniqueLogin(client, demoUser.role, companyId);
        const hashedPassword = hashPassword(generatePassword());
        const { name } = randomItem(getDemoPeopleByRole(demo, demoUser.role));

        await client.query(
          `INSERT INTO users (company_id, username, password, role, name, avatar)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [companyId, username, hashedPassword, demoUser.role, name, randomAvatar()],
        );
        usersCount += 1;
      }

      // 4. Категории и продукты
      let categoriesCount = 0;
      let productsCount = 0;
      for (const category of demo.categories) {
        // изображение категории
        const categoryImagePath = path.join(
          DEMO_DATA_DIR,
          'categories',
          category.folder,
          category.image,
        );
        let categoryImage: string | null = null;
        if (fs.existsSync(categoryImagePath)) {
          const { dbFileName, fileName } = await seedImageFromDisk({
            filePath: categoryImagePath,
            companyId,
            type: 'category-image',
          });
          categoryImage = dbFileName;
          savedImages.push(fileName);
        }

        const categoryRes = await client.query<{ id: number }>(
          `INSERT INTO categories (company_id, parent_id, name, description, image)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id`,
          [companyId, null, category.name, null, categoryImage],
        );
        const categoryId = categoryRes.rows[0].id;
        categoriesCount += 1;

        // продукты: количество = количеству файлов в папке demo-data/products/<folder>
        const productsDir = path.join(DEMO_DATA_DIR, 'products', category.folder);
        const productFiles = fs.existsSync(productsDir)
          ? fs.readdirSync(productsDir).filter(file => !file.startsWith('.'))
          : [];

        let sort = 100;
        for (const file of productFiles) {
          const lower = file.toLowerCase();
          const meta = category.products.find(p => lower.includes(p.match.toLowerCase()));
          const name = meta?.name ?? path.parse(file).name;
          const description = meta?.description ?? null;
          const price = meta?.price ?? 100;

          const productImagePath = path.join(productsDir, file);
          const { dbFileName, fileName } = await seedImageFromDisk({
            filePath: productImagePath,
            companyId,
            type: 'product-image',
          });
          savedImages.push(fileName);

          await client.query(
            `INSERT INTO products (company_id, category_id, area, name, description, image, price, sort, sla, is_active)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [
              companyId,
              categoryId,
              category.area,
              name,
              description,
              dbFileName,
              price,
              sort,
              1800,
              true,
            ],
          );
          productsCount += 1;
          sort += 10;
        }
      }

      await client.query('UPDATE companies SET demo_data_generated = TRUE WHERE id = $1', [
        companyId,
      ]);

      await client.query('COMMIT');

      return reply.send(
        successResponse({
          data: {
            zones: zoneIds.length,
            places: placesCount,
            users: usersCount,
            categories: categoriesCount,
            products: productsCount,
          },
        }),
      );
    } catch (err) {
      await client.query('ROLLBACK');

      // удаляем сохранённые на диск изображения, т.к. транзакция откатилась
      await Promise.all(
        savedImages.map(async fileName => {
          try {
            await fs.promises.rm(fileName, { force: true });
          } catch (unlinkError) {
            fastify.log.error(unlinkError);
          }
        }),
      );

      fastify.log.error(err, 'data generate internal error');
      return reply.status(500).send(errorResponse());
    } finally {
      client.release();
    }
  });
}
