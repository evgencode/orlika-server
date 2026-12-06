import type { TDataResponse } from '../utils/response';

export type ImageUploadType =
  | 'company-image'
  | 'user-image'
  | 'category-image'
  | 'product-image'
  | 'support-image';

export type ActivationRequest<T> = {
  Body: {
    id: number;
    type: 'on' | 'off';
  };
  Reply: TDataResponse<T>;
};
