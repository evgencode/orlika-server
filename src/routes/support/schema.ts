import { z } from 'zod';

import { issue } from '../../i18n/issue.ts';

import { SUPPORT_TOPICS } from './models.ts';

const MESSAGE_MAX = 2000;
const PHONE_MAX = 12;
/** Как users.username и support.email: 128 символов хватает любому адресу. */
const EMAIL_MAX = 128;

/**
 * Обратный адрес обращения — обязателен для всех ролей.
 *
 * Логин здесь не подходит даже у администратора, у которого он и есть email:
 * отвечать поддержке нужно туда, куда попросили в конкретном обращении, а это
 * может быть другой адрес.
 *
 * Проверки собраны в superRefine, а не в цепочку .min().max().email(): на
 * пустом поле цепочка вернула бы «обязательно» и «невалидный email» разом.
 */
const EmailFieldSchema = z
  .string()
  .trim()
  .superRefine((value, ctx) => {
    if (value.length === 0) {
      ctx.addIssue({ code: 'custom', message: issue('validation.email.required') });
      return;
    }

    if (value.length > EMAIL_MAX) {
      ctx.addIssue({
        code: 'custom',
        message: issue('validation.email.max', { max: EMAIL_MAX }),
      });
      return;
    }

    if (!z.email().safeParse(value).success) {
      ctx.addIssue({ code: 'custom', message: issue('validation.email.invalid') });
    }
  });

export const SupportSchema = z.object({
  topic: z.enum(SUPPORT_TOPICS, { message: issue('validation.supportTopic.required') }),
  email: EmailFieldSchema,
  phone: z
    .string()
    .max(PHONE_MAX, { message: issue('validation.phone.max', { max: PHONE_MAX }) })
    .optional(),
  message: z
    .string()
    .min(1, { message: issue('validation.supportMessage.required') })
    .max(MESSAGE_MAX, { message: issue('validation.supportMessage.max', { max: MESSAGE_MAX }) }),
});
