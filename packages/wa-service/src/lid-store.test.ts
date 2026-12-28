import test from 'node:test';
import assert from 'node:assert/strict';
import { createLidStore, resolveSendJid } from './lid-store.ts';

// Where a message goes: the saved LID, the LID WhatsApp reports (then saved), or the phone JID.
// Made-up numbers.
const WS = '00000000-0000-4000-8000-0000000000aa';
const PHONE = '919000000001';
const LID = '123456789012345';

function fakePg() {
  const rows = new Map<string, string>();
  const calls: string[] = [];
  return {
    calls,
    rows,
    async query(sql: string, params: any[] = []) {
      calls.push(sql.trim().split(/\s+/)[0]);
      if (/^INSERT/.test(sql.trim())) rows.set(`${params[0]}|${params[1]}`, params[2]);
      if (/^SELECT lid/.test(sql.trim())) { const l = rows.get(`${params[0]}|${params[1]}`); return { rows: l ? [{ lid: l }] : [] }; }
      return { rows: [] };
    },
  };
}

test('remember and lookup: digits only, a LID equal to the phone or a bad phone is ignored, kept in the table', async () => {
  const pg = fakePg();
  const store = createLidStore(pg);
  await store.remember(WS, `${PHONE}@s.whatsapp.net`, `${LID}@lid`);
  assert.equal(await store.lookup(WS, PHONE), LID);
  await store.remember(WS, '12', LID);
  await store.remember(WS, PHONE, PHONE);
  assert.equal(pg.rows.size, 1);
  // A new store (after a restart) reads it from the table.
  assert.equal(await createLidStore(pg).lookup(WS, PHONE), LID);
  assert.equal(await createLidStore(pg).lookup(WS, '919000000002'), null);
});

test('resolveSendJid: a saved LID first, without asking WhatsApp', async () => {
  const store = createLidStore(null);
  await store.remember(WS, PHONE, LID);
  let asked = 0;
  const out = await resolveSendJid({ onWhatsApp: async () => { asked++; return []; } }, store, WS, PHONE);
  assert.deepEqual(out, { jid: `${LID}@lid`, via: 'lid-saved' });
  assert.equal(asked, 0);
});

test('resolveSendJid: the LID WhatsApp reports is used and saved', async () => {
  const store = createLidStore(null);
  const out = await resolveSendJid({ onWhatsApp: async () => [{ jid: `${PHONE}@s.whatsapp.net`, exists: true, lid: `${LID}@lid` }] }, store, WS, PHONE);
  assert.deepEqual(out, { jid: `${LID}@lid`, via: 'lid-lookup' });
  assert.equal(await store.lookup(WS, PHONE), LID);
});

test('resolveSendJid: no LID means the phone JID; no account means not_on_whatsapp; a failed lookup falls back', async () => {
  const store = createLidStore(null);
  assert.deepEqual(
    await resolveSendJid({ onWhatsApp: async () => [{ jid: `${PHONE}@s.whatsapp.net`, exists: true }] }, store, WS, PHONE),
    { jid: `${PHONE}@s.whatsapp.net`, via: 'phone' },
  );
  await assert.rejects(resolveSendJid({ onWhatsApp: async () => [] }, store, WS, PHONE), /not_on_whatsapp/);
  await assert.rejects(resolveSendJid({ onWhatsApp: async () => [{ jid: 'x', exists: false }] }, store, WS, PHONE), /not_on_whatsapp/);
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.deepEqual(
      await resolveSendJid({ onWhatsApp: async () => { throw new Error('boom'); } }, store, WS, PHONE),
      { jid: `${PHONE}@s.whatsapp.net`, via: 'phone' },
    );
    assert.deepEqual(
      await resolveSendJid({ onWhatsApp: () => new Promise(() => {}) }, store, WS, PHONE, 20),
      { jid: `${PHONE}@s.whatsapp.net`, via: 'phone' }, 'a hanging lookup times out',
    );
  } finally { console.warn = warn; }
  assert.deepEqual(await resolveSendJid({}, store, WS, PHONE), { jid: `${PHONE}@s.whatsapp.net`, via: 'phone' });
});
