// Runs against a real Postgres (pg_trgm needed). Skipped unless ADDRESS_TEST_DATABASE_URL is set.
//   ADDRESS_TEST_DATABASE_URL=postgres://postgres:test@localhost:55432/cc_address_test pnpm test
// The database is wiped: every table this migration creates is dropped first.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { learnFromProfile, recordEvidence, subjectHash, verifyFact } from './learning.js';
import { resolveAddress } from './resolver.js';
import { fixtureSigner, fixtureStranger, securePayload, v2Text } from './qr-fixture.js';

const url = process.env.ADDRESS_TEST_DATABASE_URL;
const skip = url ? false : 'ADDRESS_TEST_DATABASE_URL not set';
const migration = fileURLToPath(new URL('../../../apps/backend/migrations/021_address_engine.sql', import.meta.url));
const aliasMigration = fileURLToPath(new URL('../../../apps/backend/migrations/022_address_village_aliases.sql', import.meta.url));
const coordMigration = fileURLToPath(new URL('../../../apps/backend/migrations/023_address_coordinates.sql', import.meta.url));
const prefixMigration = fileURLToPath(new URL('../../../apps/backend/migrations/024_address_village_prefix_index.sql', import.meta.url));
const subdivisionMigration = fileURLToPath(new URL('../../../apps/backend/migrations/025_address_block_subdivisions.sql', import.meta.url));

let db: pg.Pool;
const WS_A = '00000000-0000-4000-8000-00000000000a';
const WS_B = '00000000-0000-4000-8000-00000000000b';
const keys = [fixtureSigner.publicKey];

before(async () => {
  if (skip) return;
  // One connection: PGlite's socket server serves one client at a time; queries made in
  // parallel (village search) then wait their turn instead of resetting the socket.
  db = new pg.Pool({ connectionString: url, max: 1 });
  await db.query('DROP TABLE IF EXISTS geo_village_aliases, address_fact_evidence, address_facts, geo_districts, geo_villages, geo_post_offices, geo_block_subdivisions CASCADE');
  await db.query(readFileSync(migration, 'utf8'));
  // Keys written the way the import scripts write them.
  const { placeKey, postOfficeKey } = await import('./normalize.js');
  const office = (name: string, pin: string) => db.query(
    `INSERT INTO geo_post_offices (office_name, office_key, pincode, district_name, district_key, state_name, state_key)
     VALUES ($1, $2, $3, 'Purnia', $4, 'Bihar', $5)`,
    [name, postOfficeKey(name), pin, placeKey('Purnia'), placeKey('Bihar')],
  );
  await office('Rampur B.O', '854301');
  await office('Kasba S.O', '854301');
  await office('Belauri B.O', '854302');
  const village = (code: number, name: string, sub: string, block: string) => db.query(
    `INSERT INTO geo_villages (village_code, village_name, village_key, subdistrict_name, block_name,
       district_code, district_name, district_key, state_code, state_name, state_key)
     VALUES ($1, $2, $3, $4, $5, 209, 'Purnia', $6, 10, 'Bihar', $7)`,
    [code, name, placeKey(name), sub, block, placeKey('Purnia'), placeKey('Bihar')],
  );
  await village(1001, 'Rampur', 'Purnia East', 'Purnia East');
  await village(1002, 'Rampur', 'Kasba', 'Kasba');
  await village(1003, 'Belauri', 'Purnia East', 'Purnia East');
  await village(1004, 'Bhawanipur', 'Dhamdaha', 'Bhawanipur');
  await db.query(
    `INSERT INTO geo_districts VALUES (209, 'Purnia', $1, 10, 'Bihar', $2)`,
    [placeKey('Purnia'), placeKey('Bihar')],
  );
  // Gaya: the Atri case (village in "location", post-office town in "vtc").
  await db.query(`INSERT INTO geo_districts VALUES (204, 'Gaya', $1, 10, 'Bihar', $2)`, [placeKey('Gaya'), placeKey('Bihar')]);
  await db.query(
    `INSERT INTO geo_post_offices (office_name, office_key, pincode, district_name, district_key, state_name, state_key)
     VALUES ('Atri S.O', $1, '805101', 'Gaya', $2, 'Bihar', $3)`,
    [postOfficeKey('Atri S.O'), placeKey('Gaya'), placeKey('Bihar')],
  );
  for (const [code, name] of [[3002, 'Atri'], [3003, 'Kharanti']] as const) {
    await db.query(
      `INSERT INTO geo_villages (village_code, village_name, village_key, subdistrict_name, block_name,
         district_code, district_name, district_key, state_code, state_name, state_key)
       VALUES ($1, $2, $3, 'Atri', 'Atri', 204, 'Gaya', $4, 10, 'Bihar', $5)`,
      [code, name, placeKey(name), placeKey('Gaya'), placeKey('Bihar')],
    );
  }
  // Bikaipur (Muhra, Gaya) as in LGD; migration 022 links its hamlet Charwara to it.
  await db.query(
    `INSERT INTO geo_villages (village_code, village_name, village_key, subdistrict_name, block_code, block_name,
       district_code, district_name, district_key, state_code, state_name, state_key)
     VALUES (255133, 'Bikaipur', $1, 'Muhra', 1749, 'Mohra', 204, 'Gaya', $2, 10, 'Bihar', $3)`,
    [placeKey('Bikaipur'), placeKey('Gaya'), placeKey('Bihar')],
  );
  await db.query(readFileSync(aliasMigration, 'utf8'));
  await db.query(readFileSync(coordMigration, 'utf8'));
  await db.query(readFileSync(prefixMigration, 'utf8'));
  await db.query(readFileSync(subdivisionMigration, 'utf8'));
});

after(async () => { await db?.end(); });

const QR_ADDRESS = {
  house: '12', street: 'Main Road', location: 'Ward 4', vtc: 'Rampur', post_office: 'Rampur',
  sub_district: 'Purnia East', district: 'Purnia', state: 'Bihar', pincode: '854301',
};

test('a valid QR is used first and the engine fills the block', { skip }, async () => {
  const r = await resolveAddress(db, { qr: securePayload(v2Text(QR_ADDRESS)), input: { village: 'Something else' } }, keys);
  assert.equal(r.qr.status, 'used');
  assert.equal(r.qr.signature, 'valid');
  assert.equal(r.fields.village?.source, 'aadhaar_qr');
  assert.deepEqual(r.fields.village?.alternatives, ['Something else']);
  assert.equal(r.fields.address?.value, '12, Main Road, Ward 4');
  assert.equal(r.village?.code, 1001, 'sub-district from the QR picks the right Rampur');
  assert.equal(r.fields.block?.value, 'Purnia East');
  assert.equal(r.fields.block?.source, 'reference');
  assert.equal(r.scopeKey, 'v:1001');
});

test('a QR whose vtc is the post-office town takes the village from the location', { skip }, async () => {
  const qr = securePayload(v2Text({
    location: 'Belauri', vtc: 'Rampur', post_office: 'Rampur', sub_district: 'Purnia East',
    district: 'Purnia', state: 'Bihar', pincode: '854302',
  }));
  const r = await resolveAddress(db, { qr }, keys);
  assert.equal(r.fields.village?.value, 'Belauri');
  assert.equal(r.fields.address, undefined, 'the location is not repeated in the address line');
  assert.equal(r.village?.code, 1003);
  assert.deepEqual(r.place, { kind: 'village', name: 'Belauri', confirmedBy: 'lgd' });
  assert.equal(r.fields.police_station, undefined, 'no police station is guessed');
});

test('Atri-style QR: lower-case location is the LGD village, the vtc stays the post-office town', { skip }, async () => {
  const qr = securePayload(v2Text({
    location: 'kharanti', vtc: 'Atri', post_office: 'Atri', sub_district: 'Atri',
    district: 'Gaya', state: 'Bihar', pincode: '805101',
  }));
  const r = await resolveAddress(db, { qr }, keys);
  assert.equal(r.fields.village?.value, 'Kharanti', 'official LGD spelling');
  assert.equal(r.fields.village?.source, 'aadhaar_qr');
  assert.equal(r.fields.village?.needsReview, false);
  assert.equal(r.fields.post_office?.value, 'Atri');
  assert.equal(r.fields.block?.value, 'Atri');
  assert.equal(r.village?.code, 3003);
  assert.equal(r.place?.kind, 'village');
  assert.equal(r.fields.police_station, undefined);
});

test('a hamlet LGD does not list stays the village, for review, when vtc is only the PO town', { skip }, async () => {
  // Real Atri cards: "charwara" is not an LGD village and Atri is the PO and sub-district.
  const qr = securePayload(v2Text({
    location: 'harpur', vtc: 'Atri', post_office: 'Atri', sub_district: 'Atri',
    district: 'Gaya', state: 'Bihar', pincode: '805101',
  }));
  const r = await resolveAddress(db, { qr }, keys);
  assert.equal(r.fields.village?.value, 'harpur', 'not replaced by the PO town');
  assert.equal(r.fields.village?.needsReview, true);
  assert.deepEqual(r.fields.village?.alternatives, ['Atri']);
  assert.deepEqual(r.place, { kind: 'unconfirmed', name: 'harpur', confirmedBy: null });
  assert.equal(r.fields.address, undefined, 'the location is not repeated in the address line');
  assert.equal(r.village, null);
});

test('a colony or society is not taken as the village; it stays in the address line', { skip }, async () => {
  const qr = securePayload(v2Text({
    house: 'Flat 3', location: 'Shanti Vihar Society', vtc: 'Purnia City', post_office: 'Kasba',
    district: 'Purnia', state: 'Bihar', pincode: '854301',
  }));
  const r = await resolveAddress(db, { qr }, keys);
  assert.deepEqual(r.place, { kind: 'locality', name: 'Shanti Vihar Society', confirmedBy: null });
  assert.equal(r.fields.address?.value, 'Flat 3, Shanti Vihar Society');
  assert.equal(r.fields.village?.value, 'Purnia City', 'QR town kept, not replaced by a village');
  assert.equal(r.fields.village?.needsReview, true);
  assert.equal(r.village, null, 'no learned facts tied to an unconfirmed place');
});

test('a QR village LGD does not know is kept but marked for review; near names are only offered', { skip }, async () => {
  const qr = securePayload(v2Text({
    vtc: 'Belaur', post_office: 'Belauri', district: 'Purnia', state: 'Bihar', pincode: '854302',
  }));
  const r = await resolveAddress(db, { qr }, keys);
  assert.equal(r.fields.village?.value, 'Belaur');
  assert.equal(r.fields.village?.needsReview, true);
  assert.ok(r.fields.village!.confidence <= 0.7);
  assert.equal(r.place?.kind, 'unconfirmed');
  assert.equal(r.village, null);
});

test('a district with no LGD villages leaves the QR village unconfirmed', { skip }, async () => {
  const qr = securePayload(v2Text({
    location: 'Kothi', vtc: 'Kothi', post_office: 'Kothi', district: 'Nowhere', state: 'Bihar', pincode: '999999',
  }));
  const r = await resolveAddress(db, { qr }, keys);
  assert.equal(r.fields.village?.value, 'Kothi');
  assert.equal(r.fields.village?.needsReview, true);
  assert.equal(r.place?.kind, 'unconfirmed');
});

test('a typed village below the confirmation threshold is not replaced', { skip }, async () => {
  const r = await resolveAddress(db, { input: { pincode: '854302', village: 'Belaur' } });
  assert.equal(r.fields.village?.value, 'Belaur');
  assert.equal(r.fields.village?.source, 'operator');
  assert.equal(r.fields.village?.needsReview, true);
  assert.equal(r.village, null);
});

test('a QR with a bad signature is ignored and the engine takes over', { skip }, async () => {
  const qr = securePayload(v2Text(QR_ADDRESS));
  const r = await resolveAddress(db, { qr, input: { pincode: '854302', village: 'Belauri' } }, [fixtureStranger.publicKey]);
  assert.equal(r.qr.status, 'rejected');
  assert.equal(r.fields.village?.source, 'reference');
  assert.equal(r.village?.code, 1003);
});

test('an unreadable QR falls back to the engine', { skip }, async () => {
  const r = await resolveAddress(db, { qr: 'not a qr', input: { pincode: '854301' } }, keys);
  assert.equal(r.qr.status, 'failed');
  assert.equal(r.fields.district?.value, 'Purnia');
  assert.equal(r.fields.district?.source, 'reference');
  assert.equal(r.fields.state?.value, 'Bihar');
  assert.deepEqual(r.options.post_office, ['Kasba', 'Rampur']);
});

test('two villages with one name need review until the block decides', { skip }, async () => {
  const unsure = await resolveAddress(db, { input: { pincode: '854301', village: 'Vill. Rampura' } });
  assert.equal(unsure.village, null);
  assert.equal(unsure.fields.village?.needsReview, true);
  assert.equal(unsure.options.village?.length, 2);

  const sure = await resolveAddress(db, { input: { pincode: '854301', village: 'Vill. Rampura', block: 'kasba' } });
  assert.equal(sure.village?.code, 1002);
  assert.equal(sure.fields.village?.value, 'Rampur');
  assert.equal(sure.fields.block?.value, 'Kasba');
  assert.equal(sure.fields.sub_district?.value, 'Kasba');
});

test('Hindi input resolves to the official English name', { skip }, async () => {
  const r = await resolveAddress(db, { input: { pincode: '854302', village: 'ग्राम बेलौरी' } });
  assert.equal(r.village?.code, 1003);
  assert.equal(r.fields.village?.value, 'Belauri');
  assert.equal(r.fields.post_office?.value, 'Belauri', 'single office for the pincode');
});

test('a wrong pincode for the district is flagged', { skip }, async () => {
  const r = await resolveAddress(db, { input: { pincode: '854301', district: 'Patna' } });
  assert.equal(r.fields.pincode?.needsReview, true);
  assert.equal(r.fields.district?.needsReview, true);
  assert.ok(r.fields.district?.alternatives?.includes('Purnia'));
});

const profile = (police: string, source = 'manual') => ({
  village: { value: 'Belauri', source: 'manual' },
  pincode: { value: '854302', source: 'manual' },
  police_station: { value: police, source },
});

test('police stations are learned, trusted after enough evidence, and conflicts are kept', { skip }, async () => {
  const p1 = '00000000-0000-4000-8000-000000000001';
  const p2 = '00000000-0000-4000-8000-000000000002';
  const p3 = '00000000-0000-4000-8000-000000000003';
  await learnFromProfile(db, { workspaceId: WS_A, profileId: p1, before: {}, after: profile('Sadar') });
  let r = await resolveAddress(db, { input: { pincode: '854302', village: 'Belauri' } });
  assert.equal(r.fields.police_station?.value, 'Sadar');
  assert.equal(r.fields.police_station?.source, 'learned');
  assert.equal(r.fields.police_station?.needsReview, true, 'one operator is only a candidate');

  // Saving the same profile again adds no evidence.
  await learnFromProfile(db, { workspaceId: WS_A, profileId: p1, before: {}, after: profile('Sadar') });
  await learnFromProfile(db, { workspaceId: WS_A, profileId: p2, before: {}, after: profile('P.S. Sadar') });
  await learnFromProfile(db, { workspaceId: WS_B, profileId: p3, before: {}, after: profile('Sadar') });
  const fact = await db.query(`SELECT status, support_count, workspace_count FROM address_facts WHERE value_key = 'sadar'`);
  assert.deepEqual(fact.rows[0], { status: 'trusted', support_count: 3, workspace_count: 2 });

  r = await resolveAddress(db, { input: { pincode: '854302', village: 'Belauri' } });
  assert.equal(r.fields.police_station?.needsReview, false);
  assert.ok(r.fields.police_station!.confidence >= 0.8);

  // A rival value with comparable support makes it a conflict, not an overwrite.
  for (const [i, ws] of [[4, WS_A], [5, WS_B]] as const) {
    await recordEvidence(db, {
      kind: 'police_station', scopeKey: 'v:1003', value: 'K. Nagar', workspaceId: ws,
      subject: subjectHash(`p${i}`), evidence: 'operator_entered',
    });
  }
  r = await resolveAddress(db, { input: { pincode: '854302', village: 'Belauri' } });
  assert.equal(r.fields.police_station?.value, 'Sadar');
  assert.equal(r.fields.police_station?.conflict, true);
  assert.equal(r.fields.police_station?.needsReview, true);
  assert.deepEqual(r.fields.police_station?.alternatives, ['K. Nagar']);
});

test('an operator correction counts against the suggestion; an employee settles it', { skip }, async () => {
  const p6 = '00000000-0000-4000-8000-000000000006';
  await learnFromProfile(db, {
    workspaceId: WS_B, profileId: p6,
    before: profile('Sadar', 'address_engine'),
    after: profile('K. Nagar', 'manual'),
  });
  const rows = (await db.query(
    `SELECT value, correction_count, support_count FROM address_facts WHERE scope_key = 'v:1003' ORDER BY value`,
  )).rows;
  assert.deepEqual(rows, [
    { value: 'K. Nagar', correction_count: 0, support_count: 4 },
    { value: 'Sadar', correction_count: 1, support_count: 3 },
  ]);

  const kNagar = (await db.query(`SELECT id FROM address_facts WHERE value = 'K. Nagar'`)).rows[0].id;
  assert.equal(await verifyFact(db, kNagar, 'field-team'), true);
  const r = await resolveAddress(db, { input: { pincode: '854302', village: 'Belauri' } });
  assert.equal(r.fields.police_station?.value, 'K. Nagar');
  assert.equal(r.fields.police_station?.confidence, 0.97);
  assert.equal(r.fields.police_station?.conflict, undefined);
  assert.equal(r.fields.police_station?.needsReview, false);
});

test('a typed police station that disagrees with a verified fact is flagged', { skip }, async () => {
  const r = await resolveAddress(db, { input: { pincode: '854302', village: 'Belauri', police_station: 'Sadar' } });
  assert.equal(r.fields.police_station?.source, 'operator');
  assert.equal(r.fields.police_station?.needsReview, true);
  assert.deepEqual(r.fields.police_station?.alternatives, ['K. Nagar']);
});

test('Aadhaar extraction: a readable QR replaces the AI reading and the engine fills the rest', { skip }, async () => {
  const { enrichAadhaarSuggestion } = await import('./document-enrich.js');
  const { qrPng } = await import('./qr-fixture-image.js');
  const page = await qrPng(securePayload(v2Text(QR_ADDRESS)));
  const doc = (v: string) => ({ value: v, source: 'document', documentType: 'aadhaar', documentId: 'f1', confidence: 0.9, needsReview: false });
  const suggested: Record<string, any> = {
    name: doc('Test Person'),
    address: doc('12 Main Rd Ward 4 Rampura Purnea Bihar 854301'),
    village: doc('Rampura'),
    district: doc('Purnea'),
    pincode: doc('854301'),
  };
  const out = await enrichAadhaarSuggestion(db, [page], suggested, { documentId: 'f1' }, keys);
  assert.equal(out.qr.status, 'used');
  assert.equal(out.qr.signature, 'valid');
  assert.equal(suggested.name.value, 'Test Person', 'identity fields untouched');
  assert.equal(suggested.village.value, 'Rampur');
  assert.equal(suggested.village.addressSource, 'aadhaar_qr');
  assert.equal(suggested.village.readValue, 'Rampura');
  assert.equal(suggested.address.value, '12, Main Road, Ward 4, Rampur, Purnia East, Purnia, Bihar - 854301');
  assert.equal(suggested.block.value, 'Purnia East');
  assert.equal(suggested.block.addressSource, 'reference');
  assert.equal(suggested.block.documentId, 'f1');
  assert.equal(suggested.block.source, 'document');
});

test('Aadhaar extraction without a QR: the engine cleans the AI reading', { skip }, async () => {
  const { enrichAadhaarSuggestion } = await import('./document-enrich.js');
  const doc = (v: string) => ({ value: v, source: 'document', documentType: 'aadhaar', documentId: 'f2', confidence: 0.9, needsReview: false });
  const suggested: Record<string, any> = { village: doc('Belaurii'), pincode: doc('854302') };
  const out = await enrichAadhaarSuggestion(db, [Buffer.from('no image')], suggested, { documentId: 'f2' }, keys);
  assert.equal(out.qr.status, 'absent');
  assert.equal(suggested.village.value, 'Belauri');
  assert.equal(suggested.village.addressSource, 'reference');
  assert.equal(suggested.district.value, 'Purnia');
  assert.equal(suggested.police_station.value, 'K. Nagar', 'verified learned fact');
  assert.equal(suggested.police_station.addressSource, 'learned');
});

test('engine-written values are not counted as new evidence; a later edit is a correction', { skip }, async () => {
  const p = '00000000-0000-4000-8000-000000000009';
  const before = (await db.query(`SELECT support_count, correction_count FROM address_facts WHERE value = 'K. Nagar'`)).rows[0];
  const engineFilled = { ...profile('K. Nagar', 'document_corrected'), police_station: { value: 'K. Nagar', source: 'document_corrected', addressSource: 'learned' } };
  await learnFromProfile(db, { workspaceId: WS_A, profileId: p, before: {}, after: engineFilled });
  const same = (await db.query(`SELECT support_count FROM address_facts WHERE value = 'K. Nagar'`)).rows[0];
  assert.equal(same.support_count, before.support_count);

  await learnFromProfile(db, { workspaceId: WS_A, profileId: p, before: engineFilled, after: profile('Sadar') });
  const after = (await db.query(`SELECT correction_count FROM address_facts WHERE value = 'K. Nagar'`)).rows[0];
  assert.equal(after.correction_count, before.correction_count + 1);
});

test('an old unsigned XML QR is used, at lower confidence than a signed one', { skip }, async () => {
  const xml = '<PrintLetterBarcodeData uid="999999999999" name="Test Person" loc="Ward 4" vtc="Belauri" po="Belauri" dist="Purnia" state="Bihar" pc="854302"/>';
  const r = await resolveAddress(db, { qr: xml, input: { village: 'Beluari' } }, keys);
  assert.equal(r.qr.status, 'used');
  assert.equal(r.qr.signature, 'unsigned');
  assert.equal(r.fields.village?.source, 'aadhaar_qr');
  assert.equal(r.fields.village?.confidence, 0.88);
  assert.equal(r.village?.code, 1003);
  assert.equal(r.fields.block?.value, 'Purnia East');
});

test('non-Aadhaar documents: unchanged without an Aadhaar QR, address added when one is on the page', { skip }, async () => {
  const { enrichAadhaarSuggestion } = await import('./document-enrich.js');
  const { qrPng } = await import('./qr-fixture-image.js');
  const doc = (v: string) => ({ value: v, source: 'document', documentType: 'form', documentId: 'f3', confidence: 0.9, needsReview: false });

  const plain: Record<string, any> = { village: doc('Belaurii'), pincode: doc('854302') };
  const none = await enrichAadhaarSuggestion(db, [await qrPng('https://example.org/verify/123')], plain, { documentId: 'f3', documentType: 'form' }, keys, { requireQr: true, quick: true });
  assert.equal(none.qr.status, 'absent');
  assert.deepEqual(none.changed, []);
  assert.equal(plain.village.value, 'Belaurii', 'non-Aadhaar fields untouched');

  const withQr: Record<string, any> = { name: doc('Test Person') };
  const out = await enrichAadhaarSuggestion(db, [await qrPng(securePayload(v2Text(QR_ADDRESS)))], withQr, { documentId: 'f3', documentType: 'form' }, keys, { requireQr: true, quick: true });
  assert.equal(out.qr.status, 'used');
  assert.equal(withQr.village.value, 'Rampur');
  assert.equal(withQr.village.documentType, 'form', 'keeps the real document type, so Aadhaar documents still outrank it');
});

test('a village matched in a district the pincode does not belong to needs review', { skip }, async () => {
  const { placeKey } = await import('./normalize.js');
  await db.query(`INSERT INTO geo_districts VALUES (230, 'Katihar', $1, 10, 'Bihar', $2) ON CONFLICT DO NOTHING`, [placeKey('Katihar'), placeKey('Bihar')]);
  await db.query(
    `INSERT INTO geo_villages (village_code, village_name, village_key, subdistrict_name, block_name,
       district_code, district_name, district_key, state_code, state_name, state_key)
     VALUES (2001, 'Belauri', $1, 'Barsoi', 'Barsoi', 230, 'Katihar', $2, 10, 'Bihar', $3) ON CONFLICT DO NOTHING`,
    [placeKey('Belauri'), placeKey('Katihar'), placeKey('Bihar')],
  );
  const r = await resolveAddress(db, { input: { pincode: '854302', district: 'Katihar', village: 'Belauri' } });
  assert.equal(r.fields.pincode?.needsReview, true);
  assert.equal(r.fields.village?.needsReview, true, 'pincode is in Purnia, village found in Katihar');
  assert.equal(r.fields.block?.needsReview, true);
  assert.equal(r.village, null, 'no learned facts tied to an unsure village');
});
test('Charwara cards: the hamlet stays the village, confirmed through its LGD village Bikaipur', { skip }, async () => {
  const qr = securePayload(v2Text({
    location: 'charwara', vtc: 'Atri', post_office: 'Atri', sub_district: 'Atri',
    district: 'Gaya', state: 'Bihar', pincode: '805101',
  }));
  const r = await resolveAddress(db, { qr }, keys);
  assert.equal(r.fields.village?.value, 'Charwara');
  assert.equal(r.fields.village?.needsReview, false);
  assert.deepEqual(r.place, { kind: 'hamlet', name: 'Charwara', confirmedBy: 'lgd', village: 'Bikaipur' });
  assert.equal(r.village?.code, 255133);
  assert.equal(r.fields.block?.value, 'Mohra');
  assert.equal(r.scopeKey, 'v:255133', 'learned facts are shared with Bikaipur');
});

test('a typed hamlet resolves the same way', { skip }, async () => {
  const r = await resolveAddress(db, { input: { village: 'Charwara', district: 'Gaya', state: 'Bihar' } });
  assert.equal(r.fields.village?.value, 'Charwara');
  assert.equal(r.place?.kind, 'hamlet');
  assert.equal(r.fields.sub_district?.value, 'Muhra');
  assert.equal(r.fields.block?.value, 'Mohra');
});

test('village search: prefix first, hamlets included, narrowed by district', { skip }, async () => {
  const { searchVillages } = await import('./village-search.js');
  const bika = await searchVillages(db, 'bika', { district: 'Gaya' });
  assert.equal(bika[0]?.name, 'Bikaipur');
  assert.equal(bika[0]?.lgdVillage, null);
  assert.equal(bika[0]?.subDistrict, 'Muhra');
  assert.equal(bika[0]?.subDivision, 'Neemchak Bathani', 'the Mohra block sits in the Neemchak Bathani sub-division');

  const hamlet = await searchVillages(db, 'Charw', { district: 'Gaya', state: 'Bihar' });
  assert.deepEqual(hamlet[0], {
    kind: 'hamlet', code: 255133, name: 'Charwara', lgdVillage: 'Bikaipur', subDistrict: 'Muhra', block: 'Mohra', subDivision: 'Neemchak Bathani', district: 'Gaya', state: 'Bihar',
  });

  const otherDistrict = await searchVillages(db, 'bika', { district: 'Purnia' });
  assert.equal(otherDistrict[0]?.name, 'Bikaipur', 'same state (Bihar), other district: still found');
  assert.ok((await searchVillages(db, 'Rampur')).length >= 2, 'no district: all of India');
  assert.deepEqual(await searchVillages(db, 'b'), [], 'one letter is too short');
});
test('sub-division: every Bihar block is mapped; without the table the search still works', { skip }, async () => {
  const { searchVillages } = await import('./village-search.js');
  const { placeKey } = await import('./normalize.js');
  const { rows } = await db.query('SELECT count(*)::int AS blocks, count(DISTINCT (district_code, subdivision_name))::int AS subdivisions FROM geo_block_subdivisions');
  assert.equal(rows[0].blocks, 537);
  assert.equal(rows[0].subdivisions, 101);
  const sd = await db.query('SELECT subdivision_name FROM geo_block_subdivisions WHERE block_code IN (1749, 1733, 1910, 1695) ORDER BY block_code');
  assert.deepEqual(sd.rows.map((r: any) => r.subdivision_name), ['Jagdishpur', 'Neemchak Bathani', 'Neemchak Bathani', 'Rajgir']);
  const withoutTable = {
    query: async (text: string, params?: unknown[]) => {
      if (text.includes('geo_block_subdivisions')) throw Object.assign(new Error('relation does not exist'), { code: '42P01' });
      return db.query(text, params);
    },
  };
  const found = await searchVillages(withoutTable, 'bika', { district: 'Gaya' });
  assert.equal(found[0]?.name, 'Bikaipur');
  assert.equal(found[0]?.subDivision, null);
  // A village with a sub-district but no block takes the sub-division its sub-district's villages share.
  const zar = (code: number, name: string, block: number | null) => db.query(
    `INSERT INTO geo_villages (village_code, village_name, village_key, subdistrict_code, subdistrict_name, block_code,
       district_code, district_name, district_key, state_code, state_name, state_key)
     VALUES ($1, $2, $3, 9001, 'Muhra', $4, 204, 'Gaya', $5, 10, 'Bihar', $6)`,
    [code, name, placeKey(name), block, placeKey('Gaya'), placeKey('Bihar')],
  );
  await zar(6001, 'Zarkhand Bigha', 1749);
  await zar(6002, 'Zarkhand Tola', null);
  const noBlock = await searchVillages(db, 'Zarkhand', { district: 'Gaya', state: 'Bihar' });
  assert.deepEqual(noBlock.map((r) => [r.name, r.block, r.subDivision]).sort(), [['Zarkhand Bigha', null, 'Neemchak Bathani'], ['Zarkhand Tola', null, 'Neemchak Bathani']].sort());
  await db.query('DELETE FROM geo_villages WHERE village_code IN (6001, 6002)');
  // Two sub-divisions in one sub-district: no guess.
  await zar(6001, 'Zarkhand Bigha', 1749);
  await zar(6003, 'Zarkhand Chak', 1695);
  await zar(6002, 'Zarkhand Tola', null);
  const split = await searchVillages(db, 'Zarkhand Tola', { district: 'Gaya', state: 'Bihar' });
  assert.equal(split.find((r) => r.name === 'Zarkhand Tola')?.subDivision, null);
  await db.query('DELETE FROM geo_villages WHERE village_code IN (6001, 6002, 6003)');
});
test('village search: a full match in the state beats a weak one in the district; towns come from India Post; far sound-alikes are dropped', { skip }, async () => {
  const { placeKey, postOfficeKey } = await import('./normalize.js');
  const { searchVillages } = await import('./village-search.js');
  const v = (code: number, name: string, sub: string, dcode: number, district: string, scode: number, state: string) => db.query(
    `INSERT INTO geo_villages (village_code, village_name, village_key, subdistrict_name, block_name,
       district_code, district_name, district_key, state_code, state_name, state_key)
     VALUES ($1, $2, $3, $4, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT DO NOTHING`,
    [code, name, placeKey(name), sub, dcode, district, placeKey(district), scode, state, placeKey(state)],
  );
  await v(4001, 'Rajgir', 'Rajgir', 211, 'Nalanda', 10, 'Bihar');
  await v(4002, 'Rajan', 'Atri', 204, 'Gaya', 10, 'Bihar');
  await v(4003, 'Rajgarh', 'Pachpahar', 101, 'Jhalawar', 8, 'Rajasthan');
  await db.query(
    `INSERT INTO geo_post_offices (office_name, office_key, office_type, pincode, district_name, district_key, state_name, state_key)
     VALUES ('Rajgir S.O', $1, 'SO', '803116', 'Nalanda', $2, 'Bihar', $3), ('Rajgir Kund B.O', $4, 'BO', '803116', 'Nalanda', $2, 'Bihar', $3)`,
    [postOfficeKey('Rajgir S.O'), placeKey('Nalanda'), placeKey('Bihar'), postOfficeKey('Rajgir Kund B.O')],
  );

  const r = await searchVillages(db, 'Rajgir', { district: 'Gaya', state: 'Bihar' });
  const labels = r.map((s) => `${s.kind}:${s.name}:${s.district}`);
  assert.deepEqual(labels.slice(0, 2).sort(), ['town:Rajgir:Nalanda', 'village:Rajgir:Nalanda']);
  const town = r.find((s) => s.kind === 'town')!;
  assert.equal(town.pincode, '803116');
  assert.equal(town.postOffice, 'Rajgir');
  assert.ok(!labels.some((l) => l.startsWith('town:Rajgir Kund')), 'branch offices are not towns');
  assert.ok(!labels.some((l) => l.includes('Jhalawar')), 'a weak sound-alike in another state is dropped');

  const far = await searchVillages(db, 'Rajgarh', { district: 'Gaya', state: 'Bihar' });
  assert.equal(far[0]?.district, 'Jhalawar', 'a full match elsewhere is still found');
  // Seen live: "bika" from a Gaya profile listed short Bihar names before Bikaipur (Gaya).
  await v(4004, 'Bhikaha', 'Bairgania', 222, 'Sitamarhi', 10, 'Bihar');
  const bika = await searchVillages(db, 'bika', { district: 'Gaya', state: 'Bihar' });
  assert.equal(bika[0]?.name, 'Bikaipur', 'own district first');

  // A city and same-name villages: the town comes first.
  await v(4005, 'Patna', 'Bhabua', 225, 'Kaimur (Bhabua)', 10, 'Bihar');
  await db.query(
    `INSERT INTO geo_post_offices (office_name, office_key, office_type, pincode, district_name, district_key, state_name, state_key)
     VALUES ('Patna H.O', $1, 'HO', '800001', 'Patna', $2, 'Bihar', $3)`,
    [postOfficeKey('Patna H.O'), placeKey('Patna'), placeKey('Bihar')],
  );
  const patna = await searchVillages(db, 'Patna', { district: 'Gaya', state: 'Bihar' });
  assert.equal(patna[0]?.kind, 'town');
  assert.equal(patna[0]?.pincode, '800001');
});

test('map points: checked office points, villages from same-name offices, sub-district and district fallbacks', { skip }, async () => {
  const { placeKey, postOfficeKey } = await import('./normalize.js');
  const { buildCoordinates } = await import('./coordinates.js');
  const office = (name: string, pin: string, district: string, lat: number, lng: number) => db.query(
    `INSERT INTO geo_post_offices (office_name, office_key, office_type, pincode, district_name, district_key, state_name, state_key, latitude, longitude)
     VALUES ($1, $2, $3, $4, $5, $6, 'Bihar', $7, $8, $9)
     ON CONFLICT (pincode, office_key) DO UPDATE SET latitude = EXCLUDED.latitude, longitude = EXCLUDED.longitude`,
    [name, postOfficeKey(name), /B\.O$/.test(name) ? 'BO' : 'SO', pin, district, placeKey(district), placeKey('Bihar'), lat, lng],
  );
  // Gaya: four points that agree, and one placed in Kerala (as seen in the India Post file).
  await office('Tetar B.O', '824231', 'Gaya', 24.85, 85.05);
  await office('Muhra S.O', '824232', 'Gaya', 24.9, 85.1);
  await office('Atri S.O', '805101', 'Gaya', 24.95, 85.2);
  await office('Bodhgaya S.O', '824231', 'Gaya', 24.69, 84.99);
  await office('Wrongplace B.O', '824233', 'Gaya', 10.0, 76.3);
  // Nalanda.
  await office('Rajgir S.O', '803116', 'Nalanda', 25.03, 85.42);
  await office('Hilsa S.O', '801302', 'Nalanda', 25.31, 85.28);
  await office('Bihar Sharif H.O', '803101', 'Nalanda', 25.2, 85.52);
  await db.query(`INSERT INTO geo_districts VALUES (211, 'Nalanda', $1, 10, 'Bihar', $2) ON CONFLICT DO NOTHING`, [placeKey('Nalanda'), placeKey('Bihar')]);
  const village = (code: number, name: string, sub: string, dcode: number, district: string) => db.query(
    `INSERT INTO geo_villages (village_code, village_name, village_key, subdistrict_name, block_name,
       district_code, district_name, district_key, state_code, state_name, state_key)
     VALUES ($1, $2, $3, $4, $4, $5, $6, $7, 10, 'Bihar', $8) ON CONFLICT DO NOTHING`,
    [code, name, placeKey(name), sub, dcode, district, placeKey(district), placeKey('Bihar')],
  );
  await village(5001, 'Tetar', 'Muhra', 204, 'Gaya');
  await village(5002, 'Muhra', 'Muhra', 204, 'Gaya');
  await village(5003, 'Sonpur', 'Muhra', 204, 'Gaya');
  await village(5004, 'Sonpur', 'Rajgir', 211, 'Nalanda');

  const stats = await buildCoordinates(db);
  const again = await buildCoordinates(db);
  assert.ok(stats.changed.villages > 0, 'the first build writes points');
  assert.deepEqual(again.changed, { offices: 0, villages: 0, districts: 0 }, 'a rerun with the same data writes nothing');
  assert.deepEqual({ ...again, changed: null }, { ...stats, changed: null }, 'and gives the same result');
  const { vacuumGeoTables } = await import('./coordinates.js');
  await vacuumGeoTables(db);

  const o = async (name: string) => (await db.query('SELECT place_coord, place_lat FROM geo_post_offices WHERE office_name = $1', [name])).rows[0];
  assert.equal((await o('Tetar B.O')).place_coord, 'office');
  const wrong = await o('Wrongplace B.O');
  assert.equal(wrong.place_coord, 'district', 'a point far from its district is replaced by the district centre');
  assert.ok(Math.abs(wrong.place_lat - 24.88) < 0.2);
  assert.equal((await o('Kasba S.O')).place_coord, null, 'no points in the district: no point at all');

  const v = async (code: number) => (await db.query('SELECT place_coord FROM geo_villages WHERE village_code = $1', [code])).rows[0].place_coord;
  assert.equal(await v(5001), 'office', 'Tetar sits where Tetar B.O is');
  assert.equal(await v(3002), 'office', 'Atri village from Atri S.O');
  assert.equal(await v(255133), 'subdistrict', 'Bikaipur has no office: centre of Muhra');
  assert.equal(await v(5003), 'subdistrict');
  assert.equal(await v(5004), 'district', 'Nalanda has too few village points: the India Post district centre');
  assert.equal(await v(1001), null, 'Purnia has no points');
  const { rows: [gaya] } = await db.query('SELECT place_lat FROM geo_districts WHERE district_code = 204');
  assert.ok(gaya.place_lat > 24.8 && gaya.place_lat < 25, 'Gaya centre from its village points');
});

test('village search near the cafe: nearer places first, distance shown, IP location only picks the state', { skip }, async () => {
  const { searchVillages } = await import('./village-search.js');
  const muhra = { lat: 24.9, lng: 85.1, precise: true };
  const rajgir = { lat: 25.03, lng: 85.42, precise: true };

  const fromMuhra = await searchVillages(db, 'Sonpur', { near: muhra });
  assert.deepEqual(fromMuhra.slice(0, 2).map((s) => s.district), ['Gaya', 'Nalanda']);
  assert.equal(typeof fromMuhra[0].distanceKm, 'number', 'sub-district point: distance shown');
  assert.ok(fromMuhra[0].distanceKm! < 15);
  assert.equal(fromMuhra[1].distanceKm, undefined, 'district centre only: too rough to show');

  const fromRajgir = await searchVillages(db, 'Sonpur', { near: rajgir });
  assert.equal(fromRajgir[0].district, 'Nalanda', 'the same search from another cafe');

  // The customer's district still wins over the cafe's surroundings.
  const profile = await searchVillages(db, 'Sonpur', { district: 'Gaya', near: rajgir });
  assert.equal(profile[0].district, 'Gaya');

  // Sound-alikes in the cafe's district without a profile district.
  const typo = await searchVillages(db, 'Bikaypur', { near: muhra });
  assert.equal(typo[0]?.name, 'Bikaipur');

  const ip = await searchVillages(db, 'Sonpur', { near: { ...muhra, precise: false } });
  assert.ok(ip.every((s) => s.distanceKm === undefined), 'an IP location is not shown as a distance');
  assert.equal((await searchVillages(db, 'Sonpur', { near: { lat: 51.5, lng: -0.1, precise: true } })).length >= 2, true, 'a point outside India is ignored');
});

test('cafe location: GPS and typed are precise, IP is not, a missing point is none', { skip }, async () => {
  const { cafeLocation, clearCafeLocationCache } = await import('./cafe-location.js');
  await db.query('CREATE TABLE IF NOT EXISTS workspaces (id uuid PRIMARY KEY, lat double precision, lng double precision, location_source text)');
  await db.query(
    `INSERT INTO workspaces VALUES ($1, 24.9, 85.1, 'gps'), ($2, 25.6, 85.1, 'ip') ON CONFLICT (id) DO NOTHING`,
    [WS_A, WS_B],
  );
  clearCafeLocationCache();
  assert.deepEqual(await cafeLocation(db, WS_A), { lat: 24.9, lng: 85.1, precise: true });
  assert.equal((await cafeLocation(db, WS_B))?.precise, false);
  assert.equal(await cafeLocation(db, '00000000-0000-4000-8000-0000000000ff'), null);
  assert.equal(await cafeLocation(db, null), null);
});
