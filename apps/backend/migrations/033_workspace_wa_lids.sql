-- Phone -> WhatsApp LID links (wa-service lid-store.ts). WhatsApp shows many contacts to a linked
-- device only by a LID, and refuses a message to <phone>@s.whatsapp.net for them ("bad-request").
-- An incoming file from a LID is filed under the phone the resolver found; this keeps the LID so
-- a message back goes to it. wa-service also creates the table if it is missing (as
-- workspace_wa_contacts, migration 017). Ids only, no names.
CREATE TABLE IF NOT EXISTS workspace_wa_lids (
  workspace_id UUID NOT NULL,
  phone TEXT NOT NULL,
  lid TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, phone)
);
