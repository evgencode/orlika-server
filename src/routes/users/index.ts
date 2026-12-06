import fs from 'node:fs';

import {
  error400Response,
  error403Response,
  errorResponse,
  fieldIssue,
  getIssues,
  successResponse,
  validationErrorResponse,
} from '../../utils/response';
import { hashPassword } from '../../utils/auth/session.ts';
import { getStaticDir, performImage } from '../../utils/upload';
import { ALLOWED_IMAGE_TYPES } from '../../utils/conts.ts';
import { getCheckUser } from '../../utils/common.ts';
import { APP_EVENT } from '../../sse/utils.ts';
import { AUDIT_EVENT } from '../../models/audit.ts';
import { handleError } from '../../utils/error';

import { AddUserSchema, getEditUserSchema } from './schema.ts';
import { getSqlUsers } from './queries.ts';
import { userActivationEvent, userDeleteEvent, userEditEvent } from './events.ts';

import type { AddUserRequest, EditUserRequest, FieldsType } from './models.ts';
import type { TUser, TUserRole } from '../../models/user.ts';
import type { ActivationRequest } from '../../models/common.ts';
import type { FastifyError, FastifyInstance } from 'fastify';
import type { TDataResponse } from '../../utils/response';

/** Код нарушения уникальности в PostgreSQL. */
const PG_UNIQUE_VIOLATION = '23505';
/** Имя уникального индекса по users.username (см. дамп схемы). */
const USERNAME_UNIQUE_INDEX = 'uq_users_username';

/**
 * Логин заняли между нашей проверкой и записью. Проверка перед вставкой
 * закрывает обычный случай, но гонку — только сама база, поэтому её отказ
 * тоже показываем пользователю как ошибку поля, а не как 500.
 */
const isUsernameTaken = (error: unknown): boolean => {
  const pgError = error as { code?: string; constraint?: string } | null;
  return pgError?.code === PG_UNIQUE_VIOLATION && pgError?.constraint === USERNAME_UNIQUE_INDEX;
};

/**
 * Какое сообщение показать про занятый идентификатор: у администратора это
 * email, у сотрудника — логин (см. getEditUserSchema).
 */
const usernameExistsIssue = (role: TUserRole) =>
  fieldIssue(role === 'admin' ? 'error.user.emailExists' : 'error.user.loginExists');

/** Через /add заводятся только сотрудники, поэтому сообщение всегда про логин. */
const loginExistsIssue = () => fieldIssue('error.user.loginExists');

export function usersRoutes(fastify: FastifyInstance) {
  /**
   * Список пользоваетлей
   * GET /api/users
   * */
  fastify.get<{ Reply: TDataResponse<{ users: TUser[] }> }>('/', async (request, reply) => {
    const currentUser = request.currentUser;

    const companyId = currentUser?.companyId;
    const users = await fastify.pg.query<TUser>(getSqlUsers({ filterType: 'users' }), [companyId]);

    return reply.send(successResponse({ data: { users: users.rows } }));
  });
  /**
   * Добавить пользователя. Для админа
   * POST /api/users/add
   * */
  fastify.post<AddUserRequest>('/add', async (request, reply) => {
    const currentUser = request.currentUser;

    // Только админ может добавлять юзеров
    if (currentUser?.role !== 'admin') {
      return reply.status(403).send(error403Response());
    }

    const client = await fastify.pg.connect();
    let savedImageFileName: string | null = null;

    try {
      // проверяем на максимально допустимое число юзеров
      const maxUsersAllowed = Number(process.env.MAX_USERS_ALLOWED) || 0;
      const maxRes = await client.query<{ count: number }>(
        `SELECT count(*) from users AS u WHERE u.company_id = $1 AND u.role !='admin'`,
        [currentUser.companyId],
      );

      if (maxRes.rows[0].count >= Number(maxUsersAllowed)) {
        return reply
          .status(403)
          .send(error403Response({ code: 'error.user.limit', params: { count: maxUsersAllowed } }));
      }

      // Форма приходит как multipart: числовая аватарка обычным полем,
      // фотография (необязательная) — файлом.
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

      const validatedFields = AddUserSchema.safeParse(fields);

      if (!validatedFields.success) {
        const issues = getIssues(validatedFields.error);
        return reply.status(400).send(validationErrorResponse({ issues, data: undefined }));
      }

      const { name, role, avatar, password } = validatedFields.data;
      const username = validatedFields.data.username.toLowerCase();

      // Логин уникален глобально (уникальный индекс uq_users_username)
      const checkUser = await client.query('SELECT id FROM users WHERE username = $1', [username]);
      if (checkUser.rows.length > 0) {
        return reply.status(400).send(
          validationErrorResponse({
            issues: { username: [fieldIssue('error.user.loginExists')] },
            data: undefined,
          }),
        );
      }

      // Фото необязательно: если его нет, показывается avatar (иконка/генерация).
      let image: string | null = null;
      if (buffer) {
        const { dbFileName, fileName } = await performImage({
          buffer,
          companyId: currentUser.companyId,
          type: 'user-image',
        });
        image = dbFileName;
        savedImageFileName = fileName;
      }

      const hashedPassword = hashPassword(password);

      await client.query('BEGIN');
      const result = await client.query(
        `INSERT INTO users (company_id, username, password, role, name, avatar, image)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id`,
        [currentUser.companyId, username, hashedPassword, role, name, avatar, image],
      );
      const newUserId = result.rows[0].id;

      const user = await client.query<TUser>(getSqlUsers({ filterType: 'id' }), [newUserId]);
      await client.query('COMMIT');

      // Аудит после COMMIT: событие должно означать «запись в базе есть»,
      // а не «мы собирались её создать».
      // request.audit({
      //   eventType: AUDIT_EVENT.USER_CREATED,
      //   targetType: 'user',
      //   targetId: newUserId,
      //   affectedCount: 1,
      //   details: { login: username, role, hasImage: Boolean(image) },
      // });

      return reply.send(successResponse({ code: 'success.user.add', data: user.rows[0] }));
    } catch (err) {
      if (isUsernameTaken(err)) {
        await client.query('ROLLBACK');
        return reply.status(400).send(
          validationErrorResponse({
            issues: { username: [loginExistsIssue()] },
            data: undefined,
          }),
        );
      }
      return await handleError({
        client,
        reply,
        error: err as FastifyError,
        context: 'user image upload',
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
   * Редактировать пользователя. Для админа
   * POST /api/users/edit
   * */
  fastify.post<EditUserRequest>('/edit', async (request, reply) => {
    const currentUser = request.currentUser;

    if (!currentUser?.id) {
      return reply.status(403).send(error403Response());
    }

    const id = Number(request.body?.id);
    if (!id) {
      return reply.status(400).send(error400Response());
    }

    // Админ может редактировать любого пользователя своей компании.
    // Обычный пользователь (waiter | bar | kitchen) может редактировать только свой профиль.
    const isAdmin = currentUser.role === 'admin';
    const isOwnProfile = String(currentUser.id) === String(id);
    const canEdit = isAdmin || isOwnProfile;
    if (!canEdit) {
      return reply.status(403).send(
        error403Response({
          code: 'error.user.selfOnly',
        }),
      );
    }

    // Роль нужна ДО валидации: от неё зависит формат идентификатора —
    // у администратора это email, у сотрудника логин (см. getEditUserSchema).
    const checkUser = await getCheckUser<{
      password: string;
      username: string;
      name: string;
      role: TUserRole;
    }>({
      pg: fastify.pg,
      id,
      table: 'users',
      // `name` нужен только журналу: чтобы отличить смену имени от сохранения
      // формы без изменений, нужно значение ДО обновления.
      additionalFields: ['password', 'username', 'name', 'role'],
    });
    // Можем редактировать только пользователей своей компании
    if (checkUser?.company_id !== currentUser.companyId) {
      return reply.status(403).send(
        error403Response({
          code: 'error.user.restrictEdit',
        }),
      );
    }

    const validatedFields = getEditUserSchema(checkUser.role).safeParse(request.body);
    if (!validatedFields.success) {
      return reply.status(400).send(
        validationErrorResponse({
          issues: getIssues(validatedFields.error),
          data: undefined,
        }),
      );
    }

    const { name, avatar, password } = validatedFields.data;
    const username = validatedFields.data.username.toLowerCase();

    // Логин уникален глобально (индекс uq_users_username). Без этой проверки
    // попытка занять чужой логин уходила в базу и возвращалась 500-й.
    if (username !== checkUser.username.toLowerCase()) {
      const taken = await fastify.pg.query<{ id: number }>(
        'SELECT id FROM users WHERE username = $1 AND id <> $2',
        [username, id],
      );
      if (taken.rows.length > 0) {
        return reply.status(400).send(
          validationErrorResponse({
            issues: { username: [usernameExistsIssue(checkUser.role)] },
            data: undefined,
          }),
        );
      }
    }

    const client = await fastify.pg.connect();

    try {
      const hashedPassword = password ? hashPassword(password) : checkUser.password;

      await client.query('BEGIN');
      await client.query(
        'UPDATE users SET name = $2, avatar = $3, username = $4, password = $5 WHERE id = $1',
        [id, name, avatar, username, hashedPassword],
      );

      const userRes = await client.query<TUser>(getSqlUsers({ filterType: 'id' }), [id]);
      const user = userRes.rows[0];
      await client.query('COMMIT');

      // Пишем ЧТО изменилось, но не НА ЧТО: новый пароль в журнале не нужен,
      // а сам факт его смены — ключевой признак перехвата учётки.
      request.audit({
        eventType: AUDIT_EVENT.USER_UPDATED,
        targetType: 'user',
        targetId: id,
        affectedCount: 1,
        details: {
          selfEdit: isOwnProfile,
          nameChanged: name !== checkUser.name,
          loginChanged: username !== checkUser.username.toLowerCase(),
          passwordChanged: Boolean(password),
          previousLogin:
            username !== checkUser.username.toLowerCase() ? checkUser.username : undefined,
        },
      });

      await fastify.redis.publish(APP_EVENT, JSON.stringify(userEditEvent(currentUser, user)));

      return reply.send(successResponse({ code: 'success.user.edit', data: user }));
    } catch (err) {
      await client.query('ROLLBACK');
      // Гонка: логин заняли между проверкой выше и UPDATE.
      if (isUsernameTaken(err)) {
        return reply.status(400).send(
          validationErrorResponse({
            issues: { username: [usernameExistsIssue(checkUser.role)] },
            data: undefined,
          }),
        );
      }
      fastify.log.error(err, 'users edit internal error');
      return reply.status(500).send(errorResponse());
    } finally {
      client.release();
    }
  });

  /**
   * Активация пользователя. Для админа
   * POST /api/users/activation
   * */
  fastify.post<ActivationRequest<TUser>>('/activation', async (request, reply) => {
    const currentUser = request.currentUser;

    // Только админ может добавлять юзеров
    if (currentUser?.role !== 'admin') {
      return reply.status(403).send(error403Response());
    }

    const type = request.body.type;
    const id = Number(request.body.id);

    if (!['on', 'off'].includes(type) || !id) {
      return reply.status(400).send(error400Response());
    }

    try {
      // Проверки пользователя
      const checkUser = await getCheckUser({ pg: fastify.pg, id, table: 'users' });
      // Можем редактировать только пользователей своей компании
      if (checkUser?.company_id !== currentUser.companyId) {
        return reply.status(403).send(
          error403Response({
            code: 'error.user.restrictEdit',
          }),
        );
      }

      // нельзя отключать юзеров, за которыми закреплен стол в данный момент
      const checkUserTables = await fastify.pg.query<{ id: number }>(
        'SELECT id FROM places WHERE user_id = $1',
        [id],
      );
      if (checkUserTables.rows.length > 0) {
        return reply.status(400).send(
          error400Response({
            code: 'error.user.servingPlace',
          }),
        );
      }

      await fastify.pg.query('UPDATE users SET is_active = $2 WHERE id = $1', [id, type === 'on']);

      const userRes = await fastify.pg.query<TUser>(getSqlUsers({ filterType: 'id' }), [id]);
      const user = userRes.rows[0];

      // request.audit({
      //   eventType: AUDIT_EVENT.USER_ACTIVATION_CHANGED,
      //   targetType: 'user',
      //   targetId: id,
      //   affectedCount: 1,
      //   details: { isActive: type === 'on', login: user?.username },
      // });

      await fastify.redis.publish(
        APP_EVENT,
        JSON.stringify(userActivationEvent(currentUser, user)),
      );

      return reply.send(successResponse({ code: 'success.user.edit', data: user }));
    } catch (err) {
      fastify.log.error(err, 'users activation internal error');
      return reply.status(500).send(errorResponse());
    }
  });

  /**
   * Удаление пользователя
   * POST /api/users/delete
   * */
  fastify.post<ActivationRequest<{ id: number }>>('/delete', async (request, reply) => {
    const currentUser = request.currentUser;

    // Только админ может добавлять юзеров
    if (currentUser?.role !== 'admin') {
      return reply.status(403).send(error403Response());
    }

    const id = Number(request.body.id);
    const client = await fastify.pg.connect();
    try {
      // Проверки пользователя. username и role вычитываем не ради проверок, а
      // ради журнала: после DELETE взять их будет неоткуда.
      const checkUser = await getCheckUser<{ username: string; role: TUserRole }>({
        pg: fastify.pg,
        id,
        table: 'users',
        additionalFields: ['username', 'role'],
      });
      // Можем редактировать только пользователей своей компании
      if (checkUser?.company_id !== currentUser.companyId) {
        return reply.status(403).send(
          error403Response({
            code: 'error.user.restrictEdit',
          }),
        );
      }

      // нельзя удалять юзеров, за которыми закреплен стол в данный момент
      const checkUserTables = await client.query<{ id: number }>(
        'SELECT id FROM places WHERE user_id = $1',
        [id],
      );
      if (checkUserTables.rows.length > 0) {
        return reply.status(400).send(
          error400Response({
            code: 'error.user.servingPlace',
          }),
        );
      }

      // нельзя удалять юзеров у которых есть открытые заказы
      const checkUserOrders = await client.query<{ id: number }>(
        'SELECT id FROM orders WHERE user_id = $1 AND status_id IN(1, 2)',
        [id],
      );
      if (checkUserOrders.rows.length > 0) {
        return reply.status(400).send(
          error400Response({
            code: 'error.user.hasActiveOrders',
          }),
        );
      }

      await client.query(`UPDATE orders SET user_id = NULL WHERE user_id = $1`, [id]);
      await client.query(`UPDATE places SET user_id = NULL WHERE user_id = $1`, [id]);
      const deleteRes = await client.query<{ image: string | null }>(
        `DELETE FROM users WHERE id = $1 RETURNING image`,
        [id],
      );

      await client.query('COMMIT');

      // Фотография — персональные данные: вместе с учёткой должен исчезнуть и файл.
      const deletedImage = deleteRes.rows[0]?.image;
      if (deletedImage) {
        try {
          fs.unlinkSync(`${getStaticDir()}${deletedImage}`);
        } catch (err) {
          fastify.log.error(err);
        }
      }

      // Единственный след удалённого сотрудника. В самой базе после этой
      // операции о нём не остаётся ничего — поэтому логин и роль фиксируем
      // здесь, иначе на вопрос «чьи данные были удалены» ответить нечем.
      request.audit({
        eventType: AUDIT_EVENT.USER_DELETED,
        targetType: 'user',
        targetId: id,
        affectedCount: 1,
        details: {
          login: checkUser?.username,
          role: checkUser?.role,
          imageDeleted: Boolean(deletedImage),
        },
      });

      await fastify.redis.publish(APP_EVENT, JSON.stringify(userDeleteEvent(currentUser, id)));

      return reply.send(successResponse({ code: 'success.user.delete', data: { id } }));
    } catch (err) {
      fastify.log.error(err, 'users delete internal error');
      return reply.status(500).send(errorResponse());
    } finally {
      client.release();
    }
  });
}
