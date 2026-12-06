import type { TStaffRole, TUser } from '../../models/user.ts';
import type { TDataResponse } from '../../utils/response';
import type { MultipartValue } from '@fastify/multipart';

export type FieldsType = {
  id?: number;
  name: string;
  username: string;
  role: TStaffRole;
  avatar?: number | string;
  password: string;
  confirm: string;
  [key: string]: unknown;
};

export type AddUserRequest = {
  Body: {
    id?: MultipartValue<number>;
    name: MultipartValue<string>;
    username: MultipartValue<string>;
    role: MultipartValue<TStaffRole>;
    avatar?: MultipartValue<number>;
    password: MultipartValue<string>;
    confirm: MultipartValue<string>;
  };
  Reply: TDataResponse<TUser>;
};

export type EditUserRequest = {
  Body: {
    id: number;
    name: string;
    username: string;
    role: TStaffRole;
    avatar?: number;
    password?: string;
    confirm?: string;
  };
  Reply: TDataResponse<TUser>;
};
