export const AUDIT_APPEND_ONLY_SQL = `DO $body$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(current_schema() || ':nexus-audit-integrity'));
  EXECUTE 'CREATE OR REPLACE FUNCTION nexus_audit_immutable() RETURNS trigger LANGUAGE plpgsql AS $fn$ BEGIN RAISE EXCEPTION ''Audit records are append-only''; END $fn$';
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'audit_logs'::regclass AND tgname = 'nexus_audit_append_only') THEN
    EXECUTE 'CREATE TRIGGER nexus_audit_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_logs FOR EACH STATEMENT EXECUTE FUNCTION nexus_audit_immutable()';
  END IF;
END $body$;`;
