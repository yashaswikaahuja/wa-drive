# Drive download with fit (`GET /api/drive/download/:fileId?fit=1`)

Owner: backend (`packages/backend-drive`). Caller: extension (`packages/cc-wss`, `runUploadFile`).
Roadmap 1.2: a stored document is fitted to a portal's upload rule before the extension places it.

## Request

Same route and auth as the plain download (Bearer Hub token, workspace-owned file). Without
`fit=1` the response is the stored file, unchanged, as before.

| Query | Meaning | Range |
|---|---|---|
| `fit=1` | Turn fitting on | required |
| `minKb`, `maxKb` | File size limits in KB | 0.5–20480, 1–20480; `minKb` ≥ `maxKb` drops `minKb` |
| `w`, `h` | Exact size in pixels | 20–5000; both or neither |
| `wcm`, `hcm` | Size in cm, used when `w`/`h` are absent (300 dpi) | 0.5–60; both or neither |
| `formats` | Comma list: `jpg`, `png`, `pdf`, `gif`, `webp`, `image` (any image), `tiff`, `bmp` | unknown values ignored; `jpeg` reads as `jpg`, `tif` as `tiff` |

The extension builds these from `rules.upload` (`CcUploadRule`, see `docs/mcp-browser.md`).

## Response

The body is the fitted copy. The stored file in Drive is never changed. Headers:

- `Content-Type` and `Content-Disposition` describe the returned bytes (the file name's extension
  follows the output format).
- `X-CC-Fit`: JSON `{ changed, ok, kb, width?, height?, format, notes[] }`, also listed in
  `Access-Control-Expose-Headers`.
  - `changed`: the bytes differ from the stored file. A file that already meets the rule is
    returned as is with `changed: false`.
  - `ok`: every rule in the request is met.
  - `notes`: what was done (`resized`, `resized_padded`, `downscaled`, `padded`, `wrapped_pdf`, `converted_png`, `converted_webp`, `converted_gif`) or
    why `ok` is false (`over_max`, `under_min`, `pdf_over_max`, `pdf_under_min`,
    `pdf_not_accepted`, `format_not_supported` (the box takes only TIFF or BMP, which are not produced; the stored file is returned), `not_an_image_or_pdf`, `fit_failed`, `over_extension_limit`).
- A result over the extension's 4 MiB download cap (`FIT_MAX_BYTES`) is not sent: the answer is
  `413 { error: "fit_too_large", fit }` with the same `X-CC-Fit` (`ok: false`,
  `over_extension_limit`). Fitting first tries to stay under the cap: shrinking without an exact
  size, a quality search against the cap with one (JPEG and WebP).

## What fitting does

- An image that already meets the rule (size, KB range and an accepted type, GIF and WebP
  included) is returned as stored.
- Otherwise images (JPEG, PNG, WebP, GIF) are turned upright from EXIF and flattened on white.
  The output is JPEG when the rule allows it, else the first allowed of PNG, WebP, GIF, or a
  one-page PDF around a JPEG.
- With an exact size, a picture whose aspect is within 3% fills the box (a sliver is cropped).
  Otherwise it is fitted inside and padded with white, so nothing on a document is cut off.
- JPEG and WebP quality is searched (30–95) for the largest quality under `maxKb`; PNG and GIF are
  encoded once. Without an exact size, a picture over the limit is scaled down, whatever the output
  format, until it fits.
- Under `minKb` (small signatures), JPEG comment segments are added after SOI. Decoders skip
  them, so the picture is unchanged.
- PDFs pass through untouched. They are only checked against the size and format limits; PDF
  compression is not done yet.
- If fitting throws, the stored file is returned with `X-CC-Fit` `ok: false`, `notes: ["fit_failed"]`.

## Extension behaviour

`runUploadFile` (MCP `upload_file` and the popup's drag or click placement) reads the target
box's rule in the page and adds the query when a Hub `fileId` is placed. `fit: false` on the MCP
tool places the stored file. The task result carries `uploadRule` and `fit` (the `X-CC-Fit`
object); after a 413 it is `{ ok: false, error: "file_too_large", fit }`. An omitted `frameId`
searches every frame, both for the rule and for placing the file. URL and base64 sources are never fitted.
