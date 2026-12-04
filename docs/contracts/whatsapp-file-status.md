# WhatsApp file status (worker to Hub to frontend)

Owners: `packages/wa-service` (whatsapp) sends it. `packages/backend-whatsapp` (backend) relays it.
`apps/frontend` (`features/whatsapp/WhatsApp.tsx`) shows it.

Purpose: as soon as a customer's photo or document reaches the WhatsApp worker, the chat shows a
"Receiving…" card with a spinner. Until now nothing appeared until the file was downloaded,
uploaded to Drive and stored. That usually takes 3 to 6 s, but on 2026-12-03 it took about 50 s
while the resolver hung.

## Worker to Hub: `POST /api/worker/event`

Header `x-worker-secret`. Body:

```json
{ "workspaceId": "<uuid>", "event": "file_status", "phone": "<digits>",
  "fileName": "<phone>_<sentMs>_<msgId8>.<ext>", "senderName": "<push name or phone>",
  "status": "downloading" | "waiting" | "failed", "thumb": "<base64 JPEG, optional>" }
```

`thumb` is the small JPEG preview WhatsApp itself puts in the message (`jpegThumbnail`; page 1
for a PDF), base64, at most 24 KB of image. The worker sends it only with `downloading`, and only
when it starts with the JPEG magic bytes. The Hub passes it on only if it is base64 that starts with
`/9j/` and is at most 33,000 characters; otherwise it drops the field. It is customer content:
it goes only to the workspace room, and is never stored or logged.

- `downloading`: sent right after the sender's phone is known (after the LID lookup), before
  the contact lookups, the download and the upload.
- `waiting`: the Hub did not take the upload, for example while it restarts or before Drive is
  linked. The outbox keeps retrying.
- `failed`: the download failed after its retries, the outbox dropped the file, or the upload
  threw. The customer has to send the file again. It is also sent later for a `waiting` file
  that the outbox gives up on (too old, queue full, or the Hub refused it on a retry).

`fileName` is the same name the upload uses, so it identifies the message. The worker does not
wait for the answer. The Hub answers 400 when `phone`, `fileName` or `status` is missing or
invalid. It does not store the event and does not log it, because the file name starts with the
customer's phone.

## Hub to frontend: Socket.IO `whatsapp_file_status`

Sent to the workspace room only: `{ phone, fileName, senderName, status, thumb? }`.

The card shows `thumb` blurred with a spinner on top ("Downloading…"). The page keeps the preview
by `fileName` for the session (at most 200), and the stored message shows it the same way until
its real thumbnail from Drive has loaded. A preview that arrives after `new_whatsapp_file` is still kept for the stored tile, but does not bring the card back.

The frontend keys cards by `fileName` and removes a card when one of these happens:
- `new_whatsapp_file` arrives with the same `fileName`;
- the inbox list (`GET /api/drive/files/ws`) contains that `fileName`;
- 15 minutes have passed.

A `whatsapp_file_status` for a `fileName` the page has already seen stored is ignored. The status
event and `new_whatsapp_file` are both sent without waiting, so they can arrive in either order.

A card still `downloading` after 4 minutes turns into `failed` (the upload gives up after about
2.5 minutes). A first file from a new customer shows its chat in the list before the file is
stored.
