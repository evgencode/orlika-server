import { z } from 'zod';

import { issue } from '../../i18n/issue.ts';
import { AVATAR_GENERATED, AVATAR_PRESET_MAX, DEFAULT_AVATAR } from '../conts.ts';

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 16;

/**
 * Пароль: только длина 8–16 символов.
 *
 * Требований к составу (буква/цифра/спецсимвол) и белого списка символов нет
 * намеренно: они не столько повышают стойкость, сколько толкают пользователя к
 * предсказуемым паролям вида «Password1!». Разрешена любая раскладка —
 * кириллица, латиница и т.п. Правила должны совпадать с клиентской
 * PasswordSchema (orlika-ui/src/utils/schema/auth.ts), где сложность пароля
 * показывается подсказкой-шкалой, но отправку не блокирует.
 */
export const PasswordSchema = z
  .string()
  // .trim() до проверки длины: иначе пробелы по краям считаются символами
  // пароля и упираются в maxLength раньше, чем сработала бы обрезка.
  .trim()
  .superRefine((value, ctx) => {
    // Пустое поле — отдельное сообщение, без упоминания диапазона длины.
    if (value.length === 0) {
      ctx.addIssue({ code: 'custom', message: issue('validation.password.empty') });
      return;
    }

    if (value.length < PASSWORD_MIN_LENGTH || value.length > PASSWORD_MAX_LENGTH) {
      ctx.addIssue({
        code: 'custom',
        message: issue('validation.password.length', {
          min: PASSWORD_MIN_LENGTH,
          max: PASSWORD_MAX_LENGTH,
        }),
      });
    }
  });

/**
 * Логин сотрудника (waiter | kitchen | bar).
 *
 * Намеренно НЕ email: почта сотрудника — персональные данные, и при её хранении
 * каждый официант становится субъектом ПДн. С логином субъектом остаётся только
 * владелец компании, который регистрируется по email.
 *
 * Формат: строчная латиница на первом месте, дальше латиница, цифры, `.`, `_`, `-`.
 */
const LOGIN_MIN_LENGTH = 3;
const LOGIN_MAX_LENGTH = 32;
const loginRegex = /^[a-z][\d._a-z-]*$/;

export const LoginSchema = z
  .string()
  .trim()
  .superRefine((value, ctx) => {
    if (value.length === 0) {
      ctx.addIssue({ code: 'custom', message: issue('validation.login.required') });
      return;
    }

    if (value.length < LOGIN_MIN_LENGTH || value.length > LOGIN_MAX_LENGTH) {
      ctx.addIssue({
        code: 'custom',
        message: issue('validation.login.length', {
          min: LOGIN_MIN_LENGTH,
          max: LOGIN_MAX_LENGTH,
        }),
      });
      return;
    }

    if (!loginRegex.test(value.toLowerCase())) {
      ctx.addIssue({ code: 'custom', message: issue('validation.login.format') });
    }
  });

/**
 * Аватарка: 0 — генерируется из логина на клиенте, 1..AVATAR_PRESET_MAX — пресет.
 * Приходит из multipart-формы строкой, поэтому coerce. Отсутствие значения —
 * генерируемая аватарка.
 */
export const AvatarSchema = z.coerce
  .number()
  .int()
  .min(AVATAR_GENERATED, { message: issue('validation.avatar.invalid') })
  .max(AVATAR_PRESET_MAX, { message: issue('validation.avatar.invalid') })
  .catch(DEFAULT_AVATAR);

export const EmailSchema = z
  .string()
  .email({ message: issue('validation.email.invalid') })
  .trim();

/**
 * Идентификатор на форме входа: email у администратора компании, логин у
 * сотрудника. Формат намеренно не проверяется — существует учётка или нет,
 * решает запрос к БД. Строгая проверка здесь только подсказывала бы
 * перебирающему, какой вид идентификатора вообще бывает.
 */
const CREDENTIAL_MAX_LENGTH = 128;

export const CredentialSchema = z
  .string()
  .trim()
  .min(1, { message: issue('validation.credential.required') })
  .max(CREDENTIAL_MAX_LENGTH, {
    message: issue('validation.credential.max', { max: CREDENTIAL_MAX_LENGTH }),
  });

export const getConsentSchema = () =>
  z.coerce.boolean().refine(val => val, {
    message: issue('validation.consent.required'),
  });
