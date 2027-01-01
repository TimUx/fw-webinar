import bcrypt from 'bcryptjs';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { logAudit } from './audit.ts';
import { config } from './config.ts';
import { readSetting, transaction, writeSetting } from './db.ts';
import { HttpError } from './errors.ts';

export interface AdminAccount { username: string; passwordHash: string }

export const MIN_PASSWORD_LENGTH = 8;
const readAdmin = () => readSetting<AdminAccount | null>('admin', null);

export const isSetupRequired = () => !readAdmin()?.passwordHash;

// The password hash is part of the key, so changing the password ends all sessions
const tokenKey = (admin: AdminAccount) => config.jwtSecret + admin.passwordHash;

/** Returns a token, or null if the login is wrong */
export async function login(username: string, password: string): Promise<string | null> {
  const admin = readAdmin();
  if (!admin?.passwordHash || admin.username !== username) return null;
  if (!await bcrypt.compare(password, admin.passwordHash)) return null;
  return jwt.sign({ username }, tokenKey(admin), { expiresIn: '24h' });
}

/** Returns the username of a valid token, otherwise null */
export function verifyToken(token: string): string | null {
  const admin = readAdmin();
  if (!admin?.passwordHash) return null;
  try {
    return (jwt.verify(token, tokenKey(admin)) as { username: string }).username;
  } catch {
    return null;
  }
}

export async function setPassword(password: unknown, { onlyIfUnset = false } = {}): Promise<void> {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw new HttpError(400, `Das Passwort muss mindestens ${MIN_PASSWORD_LENGTH} Zeichen lang sein`);
  }
  const passwordHash = await bcrypt.hash(password, 10);
  transaction(() => {
    const admin = readAdmin();
    // Checked together with writing, so that two parallel setups cannot both succeed
    if (onlyIfUnset && admin?.passwordHash) {
      throw new HttpError(403, 'Das Admin-Passwort ist bereits eingerichtet');
    }
    writeSetting('admin', { username: admin?.username || 'admin', passwordHash });
  });
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  const username = token && verifyToken(token);
  if (!username) {
    if (token) logAudit('AUTH_FAILED', req.ip, 'Ungültiges Token');
    throw new HttpError(401, 'Bitte melde dich an');
  }
  res.locals.username = username;
  next();
}
