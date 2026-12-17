-- Undo 052. Policies imported from Excel are deleted (their source value does not exist before 052);
-- typed and photo details stay. The record of which file they came from goes too.
BEGIN;
DELETE FROM public.lic_policy_bonds WHERE source = 'excel';
DROP INDEX IF EXISTS public.lic_policy_bonds_import_idx;
ALTER TABLE public.lic_policy_bonds DROP COLUMN IF EXISTS import_id;
DROP TABLE IF EXISTS public.lic_bond_imports;
ALTER TABLE public.lic_policy_bonds DROP CONSTRAINT IF EXISTS lic_policy_bonds_saved_name_check;
ALTER TABLE public.lic_policy_bonds DROP CONSTRAINT IF EXISTS lic_policy_bonds_source_check;
ALTER TABLE public.lic_policy_bonds ADD CONSTRAINT lic_policy_bonds_source_check
  CHECK (source IN ('photo', 'typed'));
COMMIT;
