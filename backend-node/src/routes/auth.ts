import { Router, Request, Response } from 'express';
import crypto from 'node:crypto';
import { db } from '../db/sqlite.js';

export const authRouter = Router();

const TOKEN_SECRET = process.env.JWT_SECRET || 'a3-express-cargo-dev-secret-change-in-prod';

interface UserRow {
  id: number;
  email: string;
  name: string;
  role: string;
  avatar_initials: string;
  password_hash: string;
  is_active: number;
  created_at: string;
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): string {
  const pad = input.length % 4 === 0 ? '' : '='.repeat(4 - (input.length % 4));
  const base64 = input.replace(/-/g, '+').replace(/_/g, '/') + pad;
  return Buffer.from(base64, 'base64').toString('utf8');
}

function signToken(payload: Record<string, any>, expiresInSeconds: number): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const body = base64UrlEncode(JSON.stringify({ ...payload, iat: now, exp: now + expiresInSeconds }));
  const signature = base64UrlEncode(
    crypto.createHmac('sha256', TOKEN_SECRET).update(`${header}.${body}`).digest()
  );
  return `${header}.${body}.${signature}`;
}

function verifyToken(token: string): Record<string, any> | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', TOKEN_SECRET).update(`${header}.${body}`).digest()
  );
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(base64UrlDecode(body));
    if (typeof parsed.exp === 'number' && parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function ensureUsersTable(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'Operations Admin',
      avatar_initials TEXT NOT NULL DEFAULT 'AS',
      password_hash TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const countRow = db.get<{ cnt: number }>('SELECT COUNT(*) as cnt FROM users');
  if (!countRow || countRow.cnt === 0) {
    db.run(
      `INSERT INTO users (email, name, role, avatar_initials, password_hash, is_active)
       VALUES (?, ?, ?, ?, ?, 1)`,
      'admin@a3expresscargo.com',
      'A3 Cargo Administrator',
      'Operations Admin',
      'AS',
      hashPassword('admin123')
    );
  }
}

ensureUsersTable();

function sanitizeUser(user: UserRow) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    avatar_initials: user.avatar_initials,
  };
}

// POST /api/v1/auth/login
authRouter.post('/login', (req: Request, res: Response) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const rememberMe = Boolean(req.body?.remember_me);

    if (!email || !password) {
      return res.status(400).json({ detail: 'Email and password are required.' });
    }

    const user = db.get<UserRow>('SELECT * FROM users WHERE LOWER(email) = ?', email);
    if (!user || !user.is_active || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ detail: 'Invalid email or password.' });
    }

    const ttlSeconds = rememberMe ? 60 * 60 * 24 * 30 : 60 * 60 * 24 * 7;
    const token = signToken(
      { sub: user.id, email: user.email, role: user.role },
      ttlSeconds
    );

    return res.json({
      access_token: token,
      token_type: 'bearer',
      user: sanitizeUser(user),
    });
  } catch (err: any) {
    return res.status(500).json({ detail: err.message || 'Authentication error' });
  }
});

// GET /api/v1/auth/me
authRouter.get('/me', (req: Request, res: Response) => {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      return res.status(401).json({ detail: 'Missing authentication token.' });
    }

    const payload = verifyToken(token);
    if (!payload || !payload.sub) {
      return res.status(401).json({ detail: 'Invalid or expired session token.' });
    }

    const user = db.get<UserRow>('SELECT * FROM users WHERE id = ? AND is_active = 1', payload.sub);
    if (!user) {
      return res.status(401).json({ detail: 'User account not found or inactive.' });
    }

    return res.json(sanitizeUser(user));
  } catch (err: any) {
    return res.status(500).json({ detail: err.message || 'Session check failed' });
  }
});

// POST /api/v1/auth/logout
authRouter.post('/logout', (_req: Request, res: Response) => {
  res.json({ status: 'ok' });
});
