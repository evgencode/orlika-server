import type { TStaffRole } from '../models/user.ts';

/**
 * Адреса контура здесь больше не живут: они собираются в src/site.ts из
 * config/site.ts и переменных окружения. Разрешённые
 * origin — siteConfig().corsOrigins, домен cookie — siteConfig().cookieDomain.
 */

export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];

/**
 * Аватарки сотрудников.
 *
 * 0 (AVATAR_GENERATED) — картинка детерминированно генерируется на клиенте из
 * логина: на сервере не хранится ничего, кроме нуля. 1..AVATAR_PRESET_MAX —
 * иконка из набора, выбранная сотрудником или администратором.
 *
 * Загрузка произвольного фото намеренно отключена: снимок лица — это шаг к
 * биометрическим ПДн, самой дорогой категории в ст. 13.11 КоАП.
 */
export const AVATAR_GENERATED = 0;
export const AVATAR_PRESET_MIN = 1;
export const AVATAR_PRESET_MAX = 24;
export const DEFAULT_AVATAR = AVATAR_GENERATED;
export const USER_ROLES: TStaffRole[] = ['waiter', 'kitchen', 'bar'];
