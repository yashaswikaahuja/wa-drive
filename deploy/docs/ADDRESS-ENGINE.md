# Address engine rollout

Backend package: `packages/backend-address`. It runs inside the Aadhaar document extraction
(backend-documents): the Aadhaar QR is read before the AI and, when usable, supplies the
address (the AI then reads only name, date of birth, gender and number); otherwise the engine
cleans the AI-read address. Villages are confirmed against LGD (similarity 0.8 or more); the
police station is never guessed. Also exposed as
`POST /api/address/resolve` (operator JWT)
and `/owner/address/facts` (owner panel, tailnet + owner key).

## 0. Production (AWS host)

Run the **AWS MVP address engine data** workflow from the Actions tab. It backs up Postgres to
`/opt/cybercontrol-docker/backups/pre-address-engine-<time>.dump`, applies migrations 021 to 025 (022 adds village hamlets and links Charwara to Bikaipur; 023 adds map points; 024 a name-start index for village search; 025 maps Bihar blocks to sub-divisions), loads the
datasets below through an SSH tunnel to the postgres container, rebuilds the map points, and
prints row counts. Re-run it monthly with `migrate` off to refresh the data. Then deploy the
backend (Deploy (manual), target `backend`). The UIDAI keys ship inside the backend image, so no
env change is needed.

Migration 022 alone (no data reload): run the workflow with `migrate` on and all imports off.

Migration 023 and map points only: `migrate` on, `import_coordinates` on, the other imports off.
Apply 023 **before** deploying a backend that includes it: village search and the resolver read
the new columns. Migration 024 (name-start index for village search) is applied the same way;
apply it before deploying the backend that uses it, or the name-start query has no index to use.

After the data run and after every backend deploy, the **AWS MVP address check** workflow runs
fixed searches inside the backend container (`packages/backend-address/scripts/live-check.mjs`).
A red check means a known answer dropped out or the near-cafe order changed; it does not roll
the backend back. Run it by hand from the Actions tab; `max_ms` also fails slow searches.

Migration 025 (Bihar block to sub-division table, 537 rows, no import): `migrate` on, all imports off.
Village search works without it and simply leaves `subDivision` empty, so the order against the
backend deploy does not matter.

The sections below describe the same steps by hand.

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

Pincode directory (about 155,000 offices). The CSV from
https://www.data.gov.in/resource/all-india-pincode-directory-till-last-month needs a data.gov.in
API key; the same directory is published weekly as a GitHub release of
https://github.com/paramadeep/indiapins, which `scripts/indiapins-to-csv.mjs` converts:

```bash
gh release download --repo paramadeep/indiapins --pattern 'indiapins-*.tgz'
tar -xzf indiapins-*.tgz package/data
node scripts/indiapins-to-csv.mjs package/data/pincodes ~/data/pincode.csv
DATABASE_URL=... node scripts/import-pincodes.mjs ~/data/pincode.csv
```

LGD villages (about 680,000 rows), "All Villages" report from https://lgdirectory.gov.in
or the mirror at https://ramseraph.github.io/opendata/lgd/ (`villages` and `villages_by_blocks`,
published as Parquet; convert with `pyarrow`, as the workflow does):

```bash
DATABASE_URL=... node scripts/import-lgd-villages.mjs ~/data/villages.csv
# optional, adds block names:
DATABASE_URL=... node scripts/import-lgd-villages.mjs ~/data/village-block-mapping.csv
```

Both scripts accept `--state <name>` to load one state and `--dry-run` to parse without
writing. Re-running upserts, so monthly refreshes are the same command.

Map points (migration 023), used to rank village and town suggestions by distance from the
cafe. The monthly directory above has no coordinates; a copy of the same India Post directory
with office coordinates (December 2021) is published at https://github.com/harshvardhaniimi/IndiaPIN.
The workflow pins it to one commit and checks its SHA-256. Load it, then rebuild:

```bash
curl -fsSL https://raw.githubusercontent.com/harshvardhaniimi/IndiaPIN/1557f6433366d8ebb3792c5b70e9cce5de436c3d/data-raw/pincode.csv -o ~/data/coordinates.csv
DATABASE_URL=... node scripts/import-coordinates.mjs ~/data/coordinates.csv
# after any later import, rebuild only:
DATABASE_URL=... node scripts/import-coordinates.mjs
```

The raw points stay in `geo_post_offices.latitude/longitude`; `place_lat/place_lng/place_coord`
are computed from them on every run (rules in `src/coordinates.ts`) and only rows whose point
changed are written, then the workflow vacuums the geo tables (a full rewrite bloats the table
and its name index). On Bihar data: 8,126 of
9,057 offices matched a point, 6,816 passed the district check, and every village got at least
its district's point (2,051 their own, 36,394 their sub-district's). For all of India (first
production build): 124,448 of 154,554 offices kept their own point, 532 of 787 LGD districts have
a point, and 132,882 of 677,660 villages have none (their district could not be paired with an
India Post district); those rank by district and state only. Monthly pincode imports keep
the loaded points.

Urban localities are not LGD villages. For them the engine still fills district and state
from the pincode and lists the pincode's post offices.

## 3. Aadhaar QR signature keys

UIDAI's public Secure QR certificates are bundled in `packages/backend-address/certs/uidai-secure-qr.crt`
(provenance and fingerprints in `certs/README.md`) and used by default. To use other keys, set
one of these; either replaces the bundle:

```
AADHAAR_QR_CERT_PATH=/run/secrets/uidai_secure_qr.pem   # PEM bundle or a single DER .cer
AADHAAR_QR_CERT_PEM="-----BEGIN CERTIFICATE-----\n..."  # one or more PEM blocks
```

A QR signed by a key that is not loaded is rejected and the extraction falls back to the AI
reading, so add each new UIDAI certificate to the bundle when it is published.

With no keys at all, QR addresses are still used but marked `signature: "unverified"` (confidence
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
