import { z } from 'zod';

import { CredentialSchema, PasswordSchema, getConsentSchema } from '../../utils/schema/auth.ts';

/**
 * Поле называется `email` ради совместимости с фронтом, но принимает и логин
 * сотрудника: с переходом на логины почта осталась только у администратора.
 */
export const AuthUserSchema = z.object({
  email: CredentialSchema,
  password: PasswordSchema,
  consent: getConsentSchema(),
});
