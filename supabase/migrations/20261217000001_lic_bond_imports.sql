-- Copied from migrations/052_lic_bond_imports.sql (feat/lic-add-policies-2026-12-17).
-- BEGIN/COMMIT removed: the Supabase CLI runs each migration file in its own transaction.
-- 052: LIC policies typed by hand or imported from Excel (docs/plans/2026-12-17-lic-hand-entry-excel.md,
-- sections 12 and 13 win over the rest). Builds on 047 (lic_policy_bonds), which is already on the
-- shared database. Adds only, plus two rules on 047's table:
--   * a saved policy must carry the holder's name (an empty name crashed the customer page)
--   * 'excel' joins 'photo' and 'typed' as where a row came from
-- The server running before this keeps working: it never writes 'excel' and never reads import_id.
--
-- Server-only, like the other LIC tables: RLS on with no policies, no rights for anon or authenticated.

-- Stop, rather than change anyone's data, if a saved row has no name. Expected: none (no server
-- that writes this table has been deployed). The check SQL counts them first.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.lic_policy_bonds WHERE status = 'saved' AND (holder_name IS NULL OR btrim(holder_name) = '')) THEN
    RAISE EXCEPTION '052 stopped: some saved LIC policy details have no holder name. Nothing was changed.';
  END IF;
END $$;

-- 047's inline CHECK on source. Its name is looked up, not assumed.
DO $$
DECLARE c text;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'public.lic_policy_bonds'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) ILIKE '%source%'
  LOOP
    EXECUTE format('ALTER TABLE public.lic_policy_bonds DROP CONSTRAINT %I', c);
  END LOOP;
END $$;
ALTER TABLE public.lic_policy_bonds ADD CONSTRAINT lic_policy_bonds_source_check
  CHECK (source IN ('photo', 'typed', 'excel'));

ALTER TABLE public.lic_policy_bonds DROP CONSTRAINT IF EXISTS lic_policy_bonds_saved_name_check;
ALTER TABLE public.lic_policy_bonds ADD CONSTRAINT lic_policy_bonds_saved_name_check
  CHECK (status <> 'saved' OR (holder_name IS NOT NULL AND btrim(holder_name) <> ''));

-- One row per Excel or CSV file an agent imported. The id is made by the browser, so a retried
-- import after a lost answer finds the first one instead of adding the policies twice.
CREATE TABLE IF NOT EXISTS public.lic_bond_imports (
  id uuid PRIMARY KEY,
  agent_id uuid NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
  filename text NOT NULL CHECK (char_length(filename) <= 200),
  row_count int NOT NULL CHECK (row_count BETWEEN 0 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS lic_bond_imports_agent_idx ON public.lic_bond_imports (agent_id, created_at);
ALTER TABLE public.lic_bond_imports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lic_bond_imports FROM anon, authenticated;

-- Which import a policy came from. SET NULL, not CASCADE: policies are removed by the server's
-- "Remove this import", which keeps the ones the agent changed since; deleting the import row
-- alone never deletes a policy.
ALTER TABLE public.lic_policy_bonds ADD COLUMN IF NOT EXISTS import_id uuid
  REFERENCES public.lic_bond_imports(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS lic_policy_bonds_import_idx ON public.lic_policy_bonds (import_id) WHERE import_id IS NOT NULL;

