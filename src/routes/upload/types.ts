import type { ProductType } from '../../models/products.ts';
import type { CategoryType } from '../../models/categories.ts';
import type { TUser } from '../../models/user.ts';
import type { MultipartFile } from '@fastify/multipart';
import type { TDataResponse } from '../../utils/response';
import type { CompanyType } from '../../models/companies.ts';

export type UploadCompanyImageRequest = {
  Body: {
    id?: number;
    file: MultipartFile;
  };
  Reply: TDataResponse<CompanyType>;
};

export type UploadUserImageRequest = {
  Body: {
    file: MultipartFile;
  };
  Reply: TDataResponse<TUser>;
  Querystring: {
    id?: number;
  };
};

export type UploadCategoryImageRequest = {
  Body: {
    file: MultipartFile;
  };
  Reply: TDataResponse<CategoryType>;
  Querystring: {
    id: number;
  };
};

export type UploadProductImageRequest = {
  Body: {
    file: MultipartFile;
  };
  Reply: TDataResponse<ProductType>;
  Querystring: {
    id: number;
  };
};
