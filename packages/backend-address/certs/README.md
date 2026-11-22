# UIDAI Secure QR certificates

`uidai-secure-qr.crt` holds UIDAI's public certificates for checking the signature on Aadhaar
Secure QR codes. They are public keys, not secrets. `loadUidaiKeys()` uses this file when
neither `AADHAAR_QR_CERT_PEM` nor `AADHAAR_QR_CERT_PATH` is set.

| File name from UIDAI | Subject CN | Valid | SHA-256 |
|---|---|---|---|
| `uidai_offline_publickey_26022021.cer` | DS UNIQUE IDENTIFICATION AUTHORITY OF INDIA 05 | 2021-02-26 to 2024-02-27 | `E0:F0:F8:69:...:1C:0F:7D` |
| `uidai_offline_publickey_17022026.cer` | DS Unique Identification Authority of India 05 | 2024-02-21 to 2026-02-16 | `00:57:3C:69:...:36:DF:81:69` |
| `uidai_offline_publickey_2026.cer` | DS Unique Identification Authority of India 06 | 2026-02-03 to 2029-02-03 | `E0:30:4B:9E:...:04:F2:77:DF` |

Full fingerprints are in the comments of the PEM file.

Source: UIDAI's published offline-verification certificates, taken from the copy kept in
https://github.com/StarkAg/aadhaar-secure-qr-verifier (`uidai_certs/`). The 2021 certificate
was checked against a real UIDAI-signed V5 QR (signature valid). The two newer ones are issued
by "(n)Code Solutions Sub-CA for DSC 2022" to UIDAI; compare their fingerprints with UIDAI's
developer page when you can.

A QR signed by a key that is not in this file is rejected (the extraction then falls back to
the AI reading), so add each new UIDAI certificate here when it is published. Keep the expired
ones: cards printed while they were current are still signed with them.

The file is named `.crt`, not `.pem`: department exports drop `*.pem` files as possible private keys.
