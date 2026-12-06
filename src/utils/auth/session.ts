import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';

import type { TUserRole } from '../../models/user.ts';
import type { SignOptions, JwtPayload } from 'jsonwebtoken';

export type TSessionPayload = {
  id: number;
  role: TUserRole;
  companyId: number;
  sessionId: string;
};

export function createToken<T extends JwtPayload>(payload: T, options: SignOptions = {}) {
  const secret = process.env.JWT_SECRET || '';
  return jwt.sign(payload, secret, { algorithm: 'HS256', expiresIn: '7d', ...options });
}

export function decryptToken<T extends JwtPayload>(token = '') {
  const secret = process.env.JWT_SECRET || '';
  return jwt.verify(token, secret, { algorithms: ['HS256'] }) as T;
}

export const hashPassword = (password: string) => {
  return bcrypt.hashSync(password, 10);
};

export const comparePassword = (password: string, hash: string) => {
  return bcrypt.compareSync(password, hash);
};
