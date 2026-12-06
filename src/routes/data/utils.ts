import { randomBytes, randomInt } from 'node:crypto';
import fs from 'node:fs';

import { performImage } from '../../utils/upload';
import { AVATAR_PRESET_MAX, AVATAR_PRESET_MIN } from '../../utils/conts.ts';

import type { ImageUploadType } from '../../models/common.ts';
import type { PoolClient } from 'pg';

/** Случайный элемент массива */
export const randomItem = <T>(items: readonly T[]): T => items[randomInt(items.length)];

/**
 * Генерирует случайный пароль длиной 10 символов.
 *
 * PasswordSchema требует только длину 8-16, но буквы, цифры и спецсимвол здесь
 * оставлены намеренно: пароль выдаётся пользователю, а не выбирается им.
 */
export const generatePassword = (): string => {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const specials = '!@#$%^&*';

  const pick = (chars: string) => chars[randomInt(chars.length)];

  // гарантируем по одному символу каждого типа
  const base = [pick(letters), pick(letters), pick(digits), pick(digits), pick(specials)];
  // добавляем ещё немного букв/цифр до длины 10
  const pool = letters + digits;
  while (base.length < 10) {
    base.push(pick(pool));
  }

  // перемешиваем (Fisher-Yates)
  for (let i = base.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [base[i], base[j]] = [base[j], base[i]];
  }

  return base.join('');
};

/** Случайный пресет аватарки — чтобы демо-сотрудники отличались визуально. */
export const randomAvatar = (): number =>
  AVATAR_PRESET_MIN + randomInt(AVATAR_PRESET_MAX - AVATAR_PRESET_MIN + 1);

/**
 * Генерирует логин демо-сотрудника, гарантированно не повторяющийся среди
 * существующих пользователей. Email намеренно не используется: почта сотрудника
 * это персональные данные, а логин — нет (см. LoginSchema).
 */
export const generateUniqueLogin = async (
  client: PoolClient,
  role: string,
  companyId: number,
): Promise<string> => {
  // несколько попыток на случай маловероятной коллизии
  for (let attempt = 0; attempt < 5; attempt++) {
    const suffix = randomBytes(4).toString('hex');
    const login = `${role}.${suffix}${companyId}`.toLowerCase();

    const exists = await client.query('SELECT id FROM users WHERE username = $1', [login]);
    if (exists.rows.length === 0) {
      return login;
    }
  }

  throw new Error('Failed to generate a unique login for the demo user.');
};

/**
 * Читает изображение из demo-data и сохраняет его по алгоритму проекта
 * (resize + webp в STATIC_DIR). Возвращает путь для записи в БД и путь
 * сохранённого файла на диске (для отката).
 */
export const seedImageFromDisk = async ({
  filePath,
  companyId,
  type,
}: {
  filePath: string;
  companyId: number;
  type: ImageUploadType;
}): Promise<{ dbFileName: string; fileName: string }> => {
  const buffer = await fs.promises.readFile(filePath);
  const { dbFileName, fileName } = await performImage({ buffer, companyId, type });
  return { dbFileName, fileName };
};
