import express from 'express';


/** A send error as it may be logged or returned: digit runs masked (numbers, LIDs), at most 160 characters. */
export function safeSendError(e: any): string {
  const raw = String(e?.message || e?.output?.payload?.message || e || 'send failed');
  const code = e?.output?.statusCode ?? e?.data?.statusCode;
  const text = raw.replace(/\d{5,}/g, (d) => '***' + d.slice(-4)).slice(0, 160);
  return code ? `${text} (status ${code})` : text;
}

/** "[WA:ws8] send failed to ***0001@s.whatsapp.net: why". Never the text or the file. */
export function logSendFailure(workspaceId: string, phone: unknown, why: string): void {
  // As log-safe.ts maskJid (not imported: the tests load this file as .ts).
  const digits = String(phone ?? '').replace(/[^0-9]/g, '');
  const masked = digits.length >= 4 ? `***${digits.slice(-4)}` : '***';
  console.warn(`[WA:${String(workspaceId).slice(0, 8)}] send failed to ${masked}@s.whatsapp.net: ${why}`);
}

/** JSON bodies (100 kB) for every route except send-file, which parses its own larger body. */
export function jsonExceptSendFile() {
  const json = express.json();
  return (req: any, res: any, next: any) => (String(req.path || '').endsWith('/send-file') ? next() : json(req, res, next));
}

/** Default: the phone JID (the service's old behaviour); createApp passes the LID-aware resolveSendJid. */
const phoneJid = async (_ws: string, _socket: unknown, phone: unknown) => ({ jid: String(phone ?? '').replace(/[^0-9]/g, '') + '@s.whatsapp.net', via: 'phone' });

export function registerRoutes(app: any, {
  config,
  sessions,
  startSession,
  stopSession,
  sendJid = phoneJid,
}: any) {
  const { SERVICE_SECRET } = config;

  function authMiddleware(req: any, res: any, next: any) {
    const token = req.headers['x-service-secret'];
    if (token !== SERVICE_SECRET) return res.status(401).json({ error: 'Unauthorized' });
    next();
  }

  app.get('/health', (_: any, res: any) => res.json({ status: 'ok', sessions: sessions.size }));

  app.post('/sessions/start', authMiddleware, async (req: any, res: any) => {
    const { workspaceId, force } = req.body;
    if (!workspaceId) return res.status(400).json({ error: 'workspaceId required' });
    if (force) {
      const existing = sessions.get(workspaceId);
      if (existing?.socket) {
        existing.stopping = true;
        if (existing.reconnectTimer) clearTimeout(existing.reconnectTimer);
        console.log(`[WA:${workspaceId.slice(0, 8)}] Force restart — tearing down existing socket`);
        try {
          existing.socket.end();
        } catch {
          /* ignore */
        }
      }
      sessions.delete(workspaceId);
    }
    await startSession(workspaceId);
    res.json({ ok: true, forced: !!force });
  });

  app.post('/sessions/stop', authMiddleware, async (req: any, res: any) => {
    const { workspaceId } = req.body;
    if (!workspaceId) return res.status(400).json({ error: 'workspaceId required' });
    await stopSession(workspaceId);
    res.json({ ok: true });
  });

  app.get('/sessions/:workspaceId/status', authMiddleware, (req: any, res: any) => {
    const session = sessions.get(req.params.workspaceId);
    if (!session) return res.json({ connected: false, status: 'none' });
    res.json({
      connected: session.status === 'connected',
      status: session.status,
      phone: session.phone,
      qr: session.qr,
      reconnectAttempts: session.reconnectAttempts || 0,
      lastDisconnectReason: session.lastDisconnectReason || null,
      lastDisconnectAt: session.lastDisconnectAt || null,
      lastUploadAt: session.lastUploadAt || null,
      lastDesyncAt: session.lastDesyncAt || null,
      failedMediaDownloads: session.failedMediaDownloads || 0,
    });
  });

  app.get('/sessions/:workspaceId/qr', authMiddleware, (req: any, res: any) => {
    const session = sessions.get(req.params.workspaceId);
    res.json({ qr: session?.qr || null });
  });

  app.post('/sessions/:workspaceId/send', authMiddleware, async (req: any, res: any) => {
    const session = sessions.get(req.params.workspaceId);
    if (!session?.socket) { logSendFailure(req.params.workspaceId, req.body?.phone, 'no session on this instance'); return res.status(400).json({ error: 'Not connected' }); }
    const { phone, message } = req.body;
    if (!phone || !message) return res.status(400).json({ error: 'phone and message required' });
    try {
      const { jid } = await sendJid(req.params.workspaceId, session.socket, phone);
      await session.socket.sendMessage(jid, { text: message });
      res.json({ ok: true });
    } catch (e: any) {
      if (e?.message === 'not_on_whatsapp') { logSendFailure(req.params.workspaceId, phone, 'not on WhatsApp'); return res.status(400).json({ error: 'Not on WhatsApp' }); }
      const why = safeSendError(e);
      logSendFailure(req.params.workspaceId, phone, why);
      res.status(500).json({ error: why });
    }
  });

  // Send a stored file (the hub downloads it from Drive): an image as a photo, anything else as a
  // document. Base64 in JSON, at most 16 MB of file. Nothing is logged about the file or the text.
  app.post('/sessions/:workspaceId/send-file', authMiddleware, express.json({ limit: '24mb' }), async (req: any, res: any) => {
    const session = sessions.get(req.params.workspaceId);
    if (!session?.socket) { logSendFailure(req.params.workspaceId, req.body?.phone, 'no session on this instance'); return res.status(400).json({ error: 'Not connected' }); }
    const { phone, fileName, mimeType, dataBase64, caption } = req.body || {};
    if (!phone || !dataBase64) return res.status(400).json({ error: 'phone and dataBase64 required' });
    const data = Buffer.from(String(dataBase64), 'base64');
    if (!data.length || data.length > 16 * 1024 * 1024) return res.status(400).json({ error: 'file empty or larger than 16 MB' });
    const mime = String(mimeType || 'application/octet-stream');
    const text = caption ? String(caption).slice(0, 2000) : undefined;
    try {
      const { jid } = await sendJid(req.params.workspaceId, session.socket, phone);
      const content = /^image\/(jpeg|png|webp)$/.test(mime)
        ? { image: data, mimetype: mime, ...(text ? { caption: text } : {}) }
        : { document: data, mimetype: mime, fileName: String(fileName || 'document').slice(0, 120), ...(text ? { caption: text } : {}) };
      await session.socket.sendMessage(jid, content);
      res.json({ ok: true });
    } catch (e: any) {
      if (e?.message === 'not_on_whatsapp') { logSendFailure(req.params.workspaceId, phone, 'not on WhatsApp'); return res.status(400).json({ error: 'Not on WhatsApp' }); }
      const why = safeSendError(e);
      logSendFailure(req.params.workspaceId, phone, why);
      res.status(500).json({ error: why });
    }
  });

  app.get('/sessions', authMiddleware, (_: any, res: any) => {
    const list: any = [];
    sessions.forEach((s: any, id: any) => list.push({ workspaceId: id, status: s.status, phone: s.phone }));
    res.json(list);
  });

  // Debug/ops: inspect cafe address-book name for a phone (saved contact-list name only).
  app.get('/sessions/:workspaceId/contact', authMiddleware, (req: any, res: any) => {
    const session = sessions.get(req.params.workspaceId);
    if (!session) return res.status(404).json({ error: 'session not found' });
    const phone = String(req.query.phone || '').replace(/[^0-9]/g, '');
    if (!phone) return res.status(400).json({ error: 'phone required' });
    const entry = session.contacts?.get(`pn:${phone}`) || null;
    res.json({
      phone,
      savedName: entry?.name || null,
      pushname: entry?.notify || null,
      contactsIndexed: session.contacts?.size || 0,
    });
  });
}
