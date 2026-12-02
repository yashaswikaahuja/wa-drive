import { Server as SocketIOServer } from 'socket.io';
import { Server as HttpServer } from 'http';
import jwt from 'jsonwebtoken';
import { JWT_SECRET, REDIS_URL } from '@cybercontrol/backend-core';

let io: SocketIOServer;
const QR_TTL_MS = 40_000;
const workspaceQRs = new Map<string, { qr: string; updatedAt: number }>();
let qrRedis: any = null;
let qrRedisConnecting: Promise<any> | null = null;

async function getQrRedis(): Promise<any | null> {
  if (!REDIS_URL) return null;
  if (qrRedis) return qrRedis;
  if (qrRedisConnecting) return qrRedisConnecting;
  qrRedisConnecting = (async () => {
    try {
      const { createClient } = await import('redis');
      const client = createClient({ url: REDIS_URL, socket: { reconnectStrategy: (retries: number) => Math.min(retries * 100, 3000) } });
      client.on('error', (e: any) => console.error('[QR] redis error:', e.message));
      client.on('ready', () => console.log('[QR] redis ready'));
      await client.connect();
      qrRedis = client;
      console.log('[QR] Redis-backed QR cache active (shared across backend instances)');
      return client;
    } catch (e: any) {
      console.error('[QR] redis connect failed:', e.message);
      return null;
    } finally { qrRedisConnecting = null; }
  })();
  return qrRedisConnecting;
}

const qrKey = (wsId: string) => `wa:qr:${wsId}`;
export function getIO() { return io; }

/**
 * Workspace of a Hub login token, or null. Same rules as backend-core's authMiddleware: purpose
 * tokens (OAuth state) and MCP tokens are not logins. Only `handshake.auth.token` is read, so the
 * token never sits in a URL (proxy logs).
 */
export function workspaceFromToken(token: unknown): string | null {
  if (typeof token !== 'string' || !token) return null;
  try {
    const decoded: any = jwt.verify(token, JWT_SECRET);
    if (!decoded || decoded.purpose || decoded.mcpClientId || decoded.mcpSessionId) return null;
    return typeof decoded.workspaceId === 'string' && decoded.workspaceId ? decoded.workspaceId : null;
  } catch {
    return null;
  }
}

export async function getWorkspaceQR(wsId: string): Promise<string | null> {
  if (REDIS_URL) {
    try {
      const redis = await getQrRedis();
      if (redis) { const raw = await redis.get(qrKey(wsId)); return raw ? JSON.parse(raw)?.qr || null : null; }
    } catch (e: any) { console.error('[QR] get failed:', e.message); }
    return null;
  }
  return workspaceQRs.get(wsId)?.qr || null;
}

export async function setWorkspaceQR(wsId: string, qr: string | null): Promise<void> {
  if (REDIS_URL) {
    try {
      const redis = await getQrRedis();
      if (redis) {
        if (qr) await redis.set(qrKey(wsId), JSON.stringify({ qr, updatedAt: Date.now() }), { PX: QR_TTL_MS });
        else await redis.del(qrKey(wsId));
      }
    } catch (e: any) { console.error('[QR] set failed:', e.message); }
    return;
  }
  if (qr) workspaceQRs.set(wsId, { qr, updatedAt: Date.now() });
  else workspaceQRs.delete(wsId);
}

export async function getWorkspaceQRWithAge(wsId: string): Promise<{ qr: string | null; ageMs: number }> {
  if (REDIS_URL) {
    try {
      const redis = await getQrRedis();
      if (redis) {
        const raw = await redis.get(qrKey(wsId));
        if (!raw) return { qr: null, ageMs: 0 };
        const entry = JSON.parse(raw);
        return { qr: entry.qr, ageMs: Date.now() - entry.updatedAt };
      }
    } catch (e: any) { console.error('[QR] getWithAge failed:', e.message); }
    return { qr: null, ageMs: 0 };
  }
  const entry = workspaceQRs.get(wsId);
  return entry ? { qr: entry.qr, ageMs: Date.now() - entry.updatedAt } : { qr: null, ageMs: 0 };
}

export function setupSocket(httpServer: HttpServer) {
  io = new SocketIOServer(httpServer, {
    // Clients only listen, so inbound messages stay small.
    cors: { origin: '*', methods: ['GET', 'POST'] }, transports: ['websocket', 'polling'],
    pingInterval: 20000, pingTimeout: 25000, maxHttpBufferSize: 1e5,
  });
  if (REDIS_URL) void (async () => {
    try {
      const { createClient } = await import('redis');
      const { createAdapter } = await import('@socket.io/redis-adapter');
      const pub = createClient({ url: REDIS_URL });
      const sub = pub.duplicate();
      pub.on('error', (e: any) => console.error('[Socket] redis pub error:', e.message));
      sub.on('error', (e: any) => console.error('[Socket] redis sub error:', e.message));
      await Promise.all([pub.connect(), sub.connect()]);
      io.adapter(createAdapter(pub, sub));
      console.log('[Socket] Redis adapter attached — realtime events fan out across instances');
    } catch (e: any) { console.error('[Socket] Redis adapter failed; continuing single-instance:', e.message); }
  })();
  io.use((socket, next) => {
    const workspaceId = workspaceFromToken(socket.handshake.auth?.token);
    if (!workspaceId) return next(new Error('unauthorized'));
    socket.data.workspaceId = workspaceId;
    next();
  });
  // Server → client only. Every event goes to one workspace room (`io.to(workspaceId)`).
  // The old client → server relays (connection:status, new_whatsapp_file, upload:*, worker:register,
  // request:status) let any socket broadcast to every cafe or inject files into a cafe's inbox.
  // No client used them: the WhatsApp worker reports over HTTP (/api/worker/*).
  io.on('connection', (socket) => {
    socket.join(socket.data.workspaceId);
  });
  return io;
}