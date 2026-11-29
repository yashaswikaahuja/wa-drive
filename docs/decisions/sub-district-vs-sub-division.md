# Sub-district, sub-division and block are separate profile fields

Date: 2026-11-25. Packages: `apps/frontend`, `packages/cc-mapper`, `apps/extension-service`.

## Decision

The profile keeps three address levels apart, as Bihar government forms do:

| Key | Label | Example (Charwara, Gaya) | Source |
|-----|-------|--------------------------|--------|
| `sub_division` | Sub-Division (Anumandal) | Neemchak Bathani | Bihar block table (migration 025); operator elsewhere |
| `sub_district` | Circle (Anchal) / Tehsil | Muhra | LGD sub-district |
| `block` | Block | Mohra | LGD block |

A sub-division holds several circles. In Bihar the LGD sub-district is the circle (anchal), which
usually covers the same area as the block, but LGD spells the two lists separately (Muhra, Mohra).
Both spellings are kept as LGD gives them, because portals list each level in its own spelling.

## Why

An operator read "Sub-District" and "Sub-Division" side by side as a contradiction. The extension
also treated "anchal" and "circle" as names of the sub-division, so an Anchal field could be filled
with Neemchak Bathani instead of Muhra. Now Anchal, Tehsil and Sub District fields take
`sub_district` (Tehsil and Taluka fall back to `block` for profiles without one), and a label that
names the block takes `block`.

A field the extractor classifies as `circle` (RTPS "CIRCLE", section office) is the office the
application goes to. It stays a per-application choice and is never filled from the profile.

## Where the sub-division comes from

LGD has no sub-division level in its village or sub-district lists, so a profile only had one when an
operator typed it. RTPS asks for Sub-Division before Block and loads the Block list after it, so
profiles without one failed on Block in every fill (sessions 2026-11-24 to 2026-11-29).

Migration 025 adds `geo_block_subdivisions`: every Bihar block (537) in its sub-division (101), from
the Bihar General Administration Department's listing in LGD (dataset `state_org_units`, entity type
block, parent unit = sub-division). The 101 sub-divisions match the official count. Wikidata's partial
list agrees on 68 of its 77 comparable blocks; 8 differ only in spelling (Tikari/Tekari, Aurangabad
Sadar/Aurangabad) and one (Rafiganj, Aurangabad) is placed differently. Neemchak Bathani holds Atri,
Khizarsarai, Mohra and Neemchak Bathani in both. One LGD parent unit is a typo and is overridden in the
generator (`scripts/block-subdivisions-from-lgd.mjs`).

Village search returns `subDivision` for each village from its block. A village with no block takes the
sub-division its sub-district's other villages share, only when they all agree, so a doubtful guess
stays empty.

Not done: the resolver (document and QR flows) does not set `sub_division` yet, and only Bihar is
loaded. Both need the field added to the extraction whitelists in backend-documents.

Rejected: learning it from saved profiles first. Each block would need an operator to type it once,
and every profile before that fails on Block.
