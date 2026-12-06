import { randomBytes } from 'node:crypto';
import fs from 'node:fs';

import sharp from 'sharp';

import { checkCreateDir } from '../common.ts';

import type { ResizeOptions } from 'sharp';
import type { ImageUploadType } from '../../models/common.ts';

type GetSubFolderPropsType = {
  type: ImageUploadType;
};
const getSubFolderByType = ({ type }: GetSubFolderPropsType) => {
  switch (type) {
    case 'company-image':
      return '';
    case 'user-image':
      return '/users';
    case 'category-image':
      return '/categories';
    case 'product-image':
      return '/products';
    case 'support-image':
      return '/support';
    default:
      return '';
  }
};

type PerformImagePropsType = {
  buffer?: Buffer;
  companyId: number;
  type: ImageUploadType;
};

export const getStaticDir = () => process.env.STATIC_DIR;

type CompanyIdAndType = {
  companyId: number;
  type: ImageUploadType;
};
export const getBDFileDir = ({ companyId, type }: CompanyIdAndType) =>
  `/images/company/${companyId}${getSubFolderByType({ type })}`;

export const getFileDir = ({ companyId, type }: CompanyIdAndType) => {
  const dbFileDir = getBDFileDir({ companyId, type });
  return `${getStaticDir()}${dbFileDir}`;
};

function getResizeParams({ type }: Pick<PerformImagePropsType, 'type'>): ResizeOptions {
  switch (type) {
    case 'support-image':
      return {
        width: 1980,
        height: 1980,
        fit: 'inside', // уменьшает изображение до заданных границ, сохраняя пропорции, без обрезки.
        withoutEnlargement: true, // не увеличивать маленькие изображения
      };
    default:
      return {
        width: 600,
        height: 600,
        fit: 'cover', // обрезаем если изображение не квадратное
        position: 'center', // обрезаем от центра
      };
  }
}

export const performImage = async ({ buffer, companyId, type }: PerformImagePropsType) => {
  const randomName = randomBytes(6).toString('hex'); // 12 знаков
  const staticDir = getStaticDir();
  const ext = '.webp';
  const resultFilename = `${randomName}${ext}`;
  const dbFileDir = getBDFileDir({ companyId, type });
  const dbFileName = `${dbFileDir}/${resultFilename}`;
  const fileDir = getFileDir({ companyId, type });
  const fileName = `${fileDir}/${resultFilename}`;

  // НЕ ЗАБЫТЬ РАЗДАТЬ ПРАВА НА ПАПКУ НА СЕРВЕРЕ
  checkCreateDir(fileDir);

  if (buffer) {
    await sharp(buffer).resize(getResizeParams({ type })).webp().toFile(fileName);
  }

  // Явно устанавливаем правильные права на созданный файл
  fs.chmodSync(fileName, 0o664);

  return { dbFileName, fileName, staticDir };
};
