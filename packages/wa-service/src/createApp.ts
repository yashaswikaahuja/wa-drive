import express, { type Express } from 'express';
import http, { type Server as HttpServer } from 'http';
import { loadConfig, type WaServiceConfig } from './config.js';
import { createParentBridge } from './parent.js';
import { createSessionManager } from './session.js';
import { createHeartbeat } from './heartbeat.js';
import { registerRoutes, jsonExceptSendFile } from './routes.js';
import { resolveSendJid } from './lid-store.js';
import { drainAuthWrites } from '@cybercontrol/wa-auth';

export interface WaServiceApp {
  app: Express;
  server: HttpServer;
  config: WaServiceConfig;
  sessions: Map<string, unknown>;
  startSession: (workspaceId: string) => Promise<unknown>;
  stopSession: (workspaceId: string) => Promise<unknown>;
  start: () => Promise<{
    app: Express;
    server: HttpServer;
    config: WaServiceConfig;
    sessions: Map<string, unknown>;
  }>;
  /** Stop the heartbeat, stop accepting HTTP, then wait for pending DB writes (auth keys). */
  stop: () => Promise<void>;
}

/**
 * Build the WhatsApp Baileys service (express + http). Does not listen until start().
 */
export function createApp(env: NodeJS.ProcessEnv = process.env): WaServiceApp {
  const config = loadConfig(env);
  const parent = createParentBridge(config);

  const app = express();
  // send-file carries a base64 file and parses its own, larger body (routes.ts).
  app.use(jsonExceptSendFile());
  const server = http.createServer(app);

  // No WebSocket endpoint: the old unauthenticated /ws streamed a cafe's live QR and phone to
  // anyone who knew its workspace id. Nothing used it; the hub gets both over HTTP.
  const { sessions, startSession, startSessionRetrying, stopSession, closeAllSockets, lidStore } = createSessionManager({
    config,
    parent,
  });
  // Boot resume cannot wait on each start; a failed one is retried instead of lost.
  const heartbeat = createHeartbeat({ config, sessions, parent, startSession: startSessionRetrying });

  // Sends go to a contact's LID when known (WhatsApp refuses the phone JID for LID-only contacts).
  const sendJid = async (workspaceId: string, socket: any, phone: unknown) => {
    const out = await resolveSendJid(socket, lidStore, workspaceId, phone);
    console.log(`[WA:${workspaceId.slice(0, 8)}] send to ***${String(phone ?? '').replace(/\D/g, '').slice(-4)} via ${out.via}`);
    return out;
  };
  registerRoutes(app, { config, sessions, startSession, stopSession, sendJid });

  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  // Order matters: no new auth writes once the sockets are closed, then the queued ones finish,
  // then the pool ends. Sockets are closed, not logged out: the next start resumes from the saved
  // auth state.
  async function stop() {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    closeAllSockets();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await drainAuthWrites();
    await config.pgPool?.end();
  }

  function start() {
    return new Promise<{
      app: Express;
      server: HttpServer;
      config: WaServiceConfig;
      sessions: Map<string, unknown>;
    }>((resolve) => {
      server.listen(config.PORT, () => {
        console.log(`[WhatsApp Service] Running on port ${config.PORT}`);
        console.log(`[WhatsApp Service] Parent: ${config.PARENT_URL}`);
        console.log(
          `[WhatsApp Service] Auth backend: ${config.WA_AUTH_BACKEND}${config.pgPool ? ' (DB)' : ' (local files)'}`,
        );
        console.log(`[WhatsApp Service] Sessions dir: ${config.AUTH_DIR}`);
        if (config.WA_INSTANCE_NAME) {
          console.log(
            `[WhatsApp Service] Instance: ${config.WA_INSTANCE_NAME} (heartbeat every ${config.HEARTBEAT_MS}ms)`,
          );
          heartbeatTimer = heartbeat.startHeartbeatLoop();
          heartbeat.resumeAssignedSessions();
        }
        resolve({ app, server, config, sessions });
      });
    });
  }

  return { app, server, config, sessions, startSession, stopSession, start, stop };
}
