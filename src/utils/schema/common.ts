import { z } from 'zod';

import { issue } from '../../i18n/issue.ts';

import type { TServerKey, TValidationEntity, TValidationMaxEntity } from '../../i18n/keys.ts';

/**
 * Сообщения схем хранят код перевода, а не текст (см. i18n/issue.ts).
 * Параметр `entity` ограничен сущностями, для которых в словаре есть
 * `validation.<entity>.required` / `.max` — опечатка не пройдёт компиляцию.
 * Приведение к TServerKey безопасно ровно по этой причине.
 */
export const createMinMaxLengthSchema = <K extends TValidationEntity>(entity: K, maxLength = 64) =>
  z
    .string()
    .min(1, { message: issue(`validation.${entity}.required` as TServerKey) })
    .max(maxLength, {
      message: issue(`validation.${entity}.max` as TServerKey, { max: maxLength }),
    });

export const createMaxLengthSchema = <K extends TValidationMaxEntity>(entity: K, maxLength = 64) =>
  z.string().max(maxLength, {
    message: issue(`validation.${entity}.max` as TServerKey, { max: maxLength }),
  });

export const UserNameSchema = createMinMaxLengthSchema('userName');
export const CompanyNameSchema = createMinMaxLengthSchema('companyName');
export const CategoryNameSchema = createMinMaxLengthSchema('categoryName');
export const ProductNameSchema = createMinMaxLengthSchema('productName', 128);
