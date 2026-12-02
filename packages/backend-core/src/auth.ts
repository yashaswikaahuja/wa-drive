import { Request, Response, NextFunction } from 'express';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { JWT_SECRET, JWT_REFRESH_SECRET, ACCESS_TOKEN_EXPIRY, REFRESH_TOKEN_EXPIRY, WA_SECRET } from './config.js';

/** Constant-time compare. False when either side is empty, so an unset secret never matches. */
export function secretsMatch(given: unknown, expected: string): boolean {
  if (typeof given !== 'string' || !given || !expected) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Guard for calls from the WhatsApp worker. It sends WA_SECRET as `x-worker-secret`
 * (older builds: `x-service-secret`). Mount it before any body parser so an
 * unauthenticated upload is refused before it is read into memory.
 */
export function requireWorkerSecret(req: Request, res: Response, next: NextFunction) {
  const raw = req.headers['x-worker-secret'] ?? req.headers['x-service-secret'];
  const given = Array.isArray(raw) ? raw[0] : raw;
  if (!secretsMatch(given, WA_SECRET)) return res.status(401).json({ error: 'unauthorized' });
  next();
}

/**
 * Short-lived token for one purpose (for example an OAuth `state`). The purpose is
 * checked on read, so it cannot be swapped for a login token or another flow's token.
 * Payload keys must not be `workspaceId` or `userId`: those would make the token look
 * like a login to services that share JWT_SECRET (extension-service, Socket.IO).
 */
export function signPurposeToken(purpose: string, payload: Record<string, unknown>, expiresIn: string) {
  if ('workspaceId' in payload || 'userId' in payload) throw new Error('purpose token payload must not use login claim names');
  return jwt.sign({ ...payload, purpose, nonce: randomBytes(12).toString('hex') }, JWT_SECRET, { expiresIn } as jwt.SignOptions);
}

/** Returns the payload when the token is valid and was signed for `purpose`; otherwise null. */
export function verifyPurposeToken(token: unknown, purpose: string): Record<string, any> | null {
  if (typeof token !== 'string' || !token) return null;
  try {
    const decoded: any = jwt.verify(token, JWT_SECRET);
    if (!decoded || decoded.purpose !== purpose) return null;
    return decoded;
  } catch {
    return null;
  }
}

export function signAccessToken(payload: object) {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: ACCESS_TOKEN_EXPIRY });
}

export function signRefreshToken(payload: object) {
  return jwt.sign(payload, JWT_REFRESH_SECRET, { expiresIn: REFRESH_TOKEN_EXPIRY });
}

export function authMiddleware(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return res.status(401).json({ error: 'No token' });
  try {
    const decoded: any = jwt.verify(header.slice(7), JWT_SECRET);
    // Purpose tokens (OAuth state and similar) are not logins.
    if (decoded.purpose) return res.status(401).json({ error: 'Invalid token' });
    // MCP tokens are accepted only by the dedicated /api/mcp handler. They
    // must not access ordinary Hub APIs (including customer profile routes).
    if (decoded.mcpClientId || decoded.mcpSessionId) {
      return res.status(403).json({ error: 'mcp_token_not_allowed_for_rest_api' });
    }
    (req as any).user = { userId: decoded.userId, workspaceId: decoded.workspaceId, role: decoded.role, sessionId: decoded.sessionId };
    next();
  } catch (e) {
    return res.status(401).json({ error: 'Invalid token' });
  }
}

/**
 * Role gate — use AFTER authMiddleware. Rejects with 403 if the authenticated
 * user's role isn't in the allowed set. e.g. router.use(authMiddleware, requireRole('admin'))
 */
export function requireRole(...roles: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const role = (req as any).user?.role;
    if (!role || !roles.includes(role)) return res.status(403).json({ error: 'Forbidden: insufficient role' });
    next();
  };
}
