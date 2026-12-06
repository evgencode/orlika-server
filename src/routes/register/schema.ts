import { z } from 'zod';

import { EmailSchema, getConsentSchema, PasswordSchema } from '../../utils/schema/auth.ts';
import { UserNameSchema, CompanyNameSchema } from '../../utils/schema/common.ts';
import { issue } from '../../i18n/issue.ts';
import { SUPPORTED_LOCALES } from '../../i18n/consts.ts';

const CODE_LENGTH = 6;

export const RegisterSchema = z
  .object({
    email: EmailSchema,
    password: PasswordSchema,
    confirm: z.string(),
    name: UserNameSchema,
    company_name: CompanyNameSchema,
    // Часовой пояс браузера (Intl...resolvedOptions().timeZone) — на форме он не
    // выбирается, клиент присылает его сам. Схема лишь ограничивает длину:
    // неизвестная зона не должна мешать регистрации, сервер в этом случае
    // ставит DEFAULT_TIMEZONE (см. routes/register). Админ меняет пояс потом в
    // настройках компании.
    timezone: z.string().max(64).optional(),
    //
    // Язык интерфейса компании. Необязателен: если не пришёл, берётся локаль запроса.
    locale: z.enum(SUPPORTED_LOCALES).optional(),
    consent: getConsentSchema(),
  })
  .refine(data => data.password === data.confirm, {
    message: issue('validation.password.mismatch'),
    path: ['confirm'], // указать конкретное поле
  });

export const ResendCodeSchema = z.object({
  email: EmailSchema,
});

export const RestorePasswordSchema = z.object({
  email: EmailSchema,
});

export const RestorePasswordVerifySchema = z.object({
  code: z.string().length(CODE_LENGTH, issue('validation.code.length', { length: CODE_LENGTH })),
  password: PasswordSchema,
  email: EmailSchema,
});
