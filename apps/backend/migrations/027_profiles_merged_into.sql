-- A person merged into another in the File Manager (POST /api/customers/persons/:id/merge) is
-- soft-deleted with merged_into set to the person that was kept. Automatic filing looks a new
-- document's name up among merged people too and follows merged_into, so "Ramesh K" merged into
-- "Ramesh Kumar" keeps landing in Ramesh Kumar's folder instead of making a new one.
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS merged_into UUID REFERENCES profiles(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_profiles_merged ON profiles (workspace_id, primary_contact_phone)
  WHERE merged_into IS NOT NULL;
