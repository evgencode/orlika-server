import { z } from 'zod';

import { AvatarSchema, EmailSchema, LoginSchema, PasswordSchema } from '../../utils/schema/auth.ts';
import { UserNameSchema } from '../../utils/schema/common.ts';
import { USER_ROLES } from '../../utils/conts.ts';
import { issue } from '../../i18n/issue.ts';

import type { TUserRole } from '../../models/user.ts';

/**
 * Сотрудники (waiter | kitchen | bar) заводятся администратором заведения:
 * логин вместо email, отображаемое имя вместо ФИО, аватарка вместо фото.
 * Восстановление доступа — через администратора, поэтому почта не нужна.
 */
export const AddUserSchema = z
  .object({
    name: UserNameSchema,
    username: LoginSchema,
    role: z.enum(USER_ROLES as [string, ...string[]], {
      message: issue('validation.role.invalid'),
    }),
    avatar: AvatarSchema,
    password: PasswordSchema,
    confirm: z.string(),
  })
  .refine(data => data.password === data.confirm, {
    message: issue('validation.password.mismatch'),
    path: ['confirm'], // указать конкретное поле
  });

/**
 * Формат идентификатора зависит от роли РЕДАКТИРУЕМОГО пользователя:
 *
 * - администратор компании регистрируется по email и им же восстанавливает
 *   пароль — подменить его логином нельзя, письму станет некуда идти;
 * - у сотрудников наоборот только логин: их почта это персональные данные,
 *   ради отказа от которых всё и затевалось.
 */
export const getEditUserSchema = (role: TUserRole) =>
  z
    .object({
      id: z.number(),
      name: UserNameSchema,
      username: role === 'admin' ? EmailSchema : LoginSchema,
      avatar: AvatarSchema,
      password: z.union([PasswordSchema, z.literal('')]),
      confirm: z.string(),
    })
    .refine(
      data => {
        if (data.password) {
          return data.password === data.confirm;
        }
        return true;
      },
      {
        message: issue('validation.password.mismatch'),
        path: ['confirm'],
      },
    );
