import type { TDataResponse } from '../../utils/response';
import type { MultipartFile, MultipartValue } from '@fastify/multipart';
import type { CategoryType } from '../../models/categories.ts';

export type FieldsType = {
  id?: number;
  parent_id?: number;
  name: string;
  description?: string;
  [key: string]: unknown;
};

export type AddCategoryRequest = {
  Body: {
    file?: MultipartFile;
    id?: MultipartValue<number>;
    parent_id?: MultipartValue<number>;
    name: MultipartValue<string>;
    description?: MultipartValue<string>;
  };
  Reply: TDataResponse<CategoryType>;
};

export type EditCategoryRequest = {
  Body: {
    id: number;
    name: string;
    parent_id: number;
    description?: string;
  };
  Reply: TDataResponse<CategoryType>;
};

export type DeleteCategoryRequest = {
  Body: {
    id: number;
  };
  Reply: TDataResponse<{ id: number }>;
};
