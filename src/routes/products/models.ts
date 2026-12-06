import type { TDataResponse } from '../../utils/response';
import type { MultipartFile, MultipartValue } from '@fastify/multipart';
import type { ProductType } from '../../models/products.ts';

type ProductFieldsType = Pick<
  ProductType,
  'category_id' | 'area' | 'name' | 'description' | 'price' | 'sla' | 'is_active' | 'sort'
>;

export type FieldsType = ProductFieldsType & {
  [key: string]: unknown;
};

export type AddProductRequest = {
  Body: {
    file?: MultipartFile;
    category_id: MultipartValue<string>;
    area: MultipartValue<string>;
    name: MultipartValue<string>;
    description: MultipartValue<string>;
    price: MultipartValue<string>;
    sla: MultipartValue<string>;
    is_active: MultipartValue<string>;
    sort: MultipartValue<string>;
  };
  Reply: TDataResponse<ProductType>;
};

export type EditProductRequest = {
  Body: { id: number } & ProductFieldsType;
  Reply: TDataResponse<ProductType>;
};
