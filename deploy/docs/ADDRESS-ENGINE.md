# Address engine rollout

Backend package: `packages/backend-address`. It runs inside the Aadhaar document extraction
(backend-documents): QR first, then the engine on the extracted fields. Also exposed as
`POST /api/address/resolve` (operator JWT)
and `/owner/address/facts` (owner panel, tailnet + owner key).

## 1. Schema

Postgres 15 or newer (the evidence table uses `UNIQUE NULLS NOT DISTINCT`). `pg_trgm` ships
with the stock `postgres:15-alpine` image and with our pgvector image.

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f apps/backend/migrations/021_address_engine.sql
```

Until this runs, the endpoints answer `503 address_engine_not_installed` and profile saves
skip address learning with a warning.

## 2. Reference data

Both datasets are published under the Government Open Data License - India, which allows
commercial use with attribution. Keep this line in the product's credits or terms:
"Contains pincode data from India Post and village data from the Local Government
Directory, Government of India, used under GODL-India."

Build the package first so the scripts can import the key function:

```bash
pnpm --filter @cybercontrol/backend-address build
cd packages/backend-address
```

Pincode directory (about 165,000 offices), CSV from
https://www.data.gov.in/resource/all-india-pincode-directory-till-last-month :

```bash
DATABASE_URL=... node scripts/import-pincodes.mjs ~/data/pincode.csv
```

LGD villages (about 650,000 rows), "All Villages" report from https://lgdirectory.gov.in
or the CSV mirror at https://ramseraph.github.io/opendata/lgd/ :

```bash
DATABASE_URL=... node scripts/import-lgd-villages.mjs ~/data/villages.csv
# optional, adds block names:
DATABASE_URL=... node scripts/import-lgd-villages.mjs ~/data/village-block-mapping.csv
```

Both scripts accept `--state <name>` to load one state and `--dry-run` to parse without
writing. Re-running upserts, so monthly refreshes are the same command.

Urban localities are not LGD villages. For them the engine still fills district and state
from the pincode and lists the pincode's post offices.

## 3. Aadhaar QR signature keys

UIDAI publishes the public certificates that sign the Secure QR on its developer pages
(search uidai.gov.in for "Secure QR Code"). Download every current certificate and set one
of:

```
AADHAAR_QR_CERT_PATH=/run/secrets/uidai_secure_qr.pem   # PEM bundle or a single DER .cer
AADHAAR_QR_CERT_PEM="-----BEGIN CERTIFICATE-----\n..."  # one or more PEM blocks
```

Without keys, QR addresses are still used but marked `signature: "unverified"` (confidence
0.9 instead of 0.99), and they do not count as learning evidence.

## 4. Privacy

- The decoder returns address fields only; name, date of birth, gender, photo and the
  reference id are dropped in memory. Nothing from the QR is logged or stored.
- Ask the customer before scanning, as for any document.
- Shared tables (`geo_*`, `address_facts`, `address_fact_evidence`) hold geography, a
  workspace id and a hashed profile id.

## 5. Reviewing learned facts

```bash
curl -H "x-owner-key: $OWNER_KEY" "http://<owner-host>:<owner-port>/owner/address/facts?status=trusted&kind=police_station"
curl -X POST -H "x-owner-key: $OWNER_KEY" -H 'content-type: application/json' \
     -d '{"by":"field-team"}' http://<owner-host>:<owner-port>/owner/address/facts/<id>/verify
```

A verified fact wins over every rival for that village. `reject` hides a fact from
suggestions; both actions keep the evidence history.
