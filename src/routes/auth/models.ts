import type { TUserRole } from '../../models/user.ts';

export type TAuthUserSqlFields = {
  id: number;
  password: string;
  role: TUserRole;
  company_id: number;
  subscription_expiration_dt: string;
};
