# Sub-district, sub-division and block are separate profile fields

Date: 2026-11-25. Packages: `apps/frontend`, `packages/cc-mapper`, `apps/extension-service`.

## Decision

The profile keeps three address levels apart, as Bihar government forms do:

| Key | Label | Example (Charwara, Gaya) | Source |
|-----|-------|--------------------------|--------|
| `sub_division` | Sub-Division (Anumandal) | Neemchak Bathani | operator |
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