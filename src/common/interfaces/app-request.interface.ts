import { Request } from 'express';

export interface AuthenticatedUser {
  id: string;
  email: string | null;
  role: string;
}

export interface JwtPayload {
  sub: string;
  email: string | null;
  role: string;
}

export interface AppRequest extends Request {
  requestId: string;
  user?: AuthenticatedUser;
}
