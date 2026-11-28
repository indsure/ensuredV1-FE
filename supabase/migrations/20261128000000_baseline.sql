


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


CREATE SCHEMA IF NOT EXISTS "public";


ALTER SCHEMA "public" OWNER TO "pg_database_owner";


COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE TYPE "public"."agent_role" AS ENUM (
    'admin',
    'manager',
    'agent',
    'test'
);


ALTER TYPE "public"."agent_role" OWNER TO "postgres";


CREATE TYPE "public"."agent_status" AS ENUM (
    'active',
    'inactive',
    'test'
);


ALTER TYPE "public"."agent_status" OWNER TO "postgres";


CREATE TYPE "public"."agent_status_type" AS ENUM (
    'active',
    'inactive',
    'test'
);


ALTER TYPE "public"."agent_status_type" OWNER TO "postgres";


CREATE TYPE "public"."analysis_job_status" AS ENUM (
    'queued',
    'running',
    'succeeded',
    'failed',
    'cancelled'
);


ALTER TYPE "public"."analysis_job_status" OWNER TO "postgres";


CREATE TYPE "public"."file_type" AS ENUM (
    'policy_pdf',
    'supporting_doc'
);


ALTER TYPE "public"."file_type" OWNER TO "postgres";


CREATE TYPE "public"."file_type_enum" AS ENUM (
    'policy_pdf',
    'supporting_doc'
);


ALTER TYPE "public"."file_type_enum" OWNER TO "postgres";


CREATE TYPE "public"."job_status" AS ENUM (
    'queued',
    'running',
    'succeeded',
    'failed',
    'cancelled',
    'pending',
    'processing',
    'completed'
);


ALTER TYPE "public"."job_status" OWNER TO "postgres";


CREATE TYPE "public"."job_status_type" AS ENUM (
    'queued',
    'running',
    'succeeded',
    'failed',
    'cancelled'
);


ALTER TYPE "public"."job_status_type" OWNER TO "postgres";


CREATE TYPE "public"."policy_file_type" AS ENUM (
    'policy_pdf',
    'supporting_doc'
);


ALTER TYPE "public"."policy_file_type" OWNER TO "postgres";


CREATE TYPE "public"."policy_priority" AS ENUM (
    'low',
    'normal',
    'high'
);


ALTER TYPE "public"."policy_priority" OWNER TO "postgres";


CREATE TYPE "public"."policy_priority_type" AS ENUM (
    'low',
    'normal',
    'high'
);


ALTER TYPE "public"."policy_priority_type" OWNER TO "postgres";


CREATE TYPE "public"."policy_status" AS ENUM (
    'queued',
    'processing',
    'needs_review',
    'done',
    'failed',
    'archived'
);


ALTER TYPE "public"."policy_status" OWNER TO "postgres";


CREATE TYPE "public"."policy_status_type" AS ENUM (
    'queued',
    'processing',
    'needs_review',
    'done',
    'failed',
    'archived'
);


ALTER TYPE "public"."policy_status_type" OWNER TO "postgres";


CREATE TYPE "public"."report_status" AS ENUM (
    'pending_review',
    'approved',
    'rejected'
);


ALTER TYPE "public"."report_status" OWNER TO "postgres";


CREATE TYPE "public"."report_status_type" AS ENUM (
    'pending_review',
    'approved',
    'rejected'
);


ALTER TYPE "public"."report_status_type" OWNER TO "postgres";


CREATE TYPE "public"."role_type" AS ENUM (
    'admin',
    'manager',
    'agent',
    'test'
);


ALTER TYPE "public"."role_type" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."agent_pages_protect_admin_fields"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
DECLARE
  -- '' when nobody presented a JWT — which covers the backend's direct pg pool
  -- as well as psql/the SQL editor. 'service_role' when the backend goes through
  -- supabase-js with the service key. 'authenticated' when it is a signed-in
  -- agent editing their own page from the browser, which is the case we pin.
  jwt_role TEXT := coalesce(
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
    ''
  );
BEGIN
  IF jwt_role NOT IN ('', 'service_role') THEN
    NEW.enabled := OLD.enabled;
    NEW.slug    := OLD.slug;
  END IF;

  -- Stamp the moment it first went live, for the admin digest of new pages.
  IF NEW.published AND NOT OLD.published THEN
    NEW.published_at := now();
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."agent_pages_protect_admin_fields"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."archive_old_reports_func"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
      BEGIN
        IF NEW.created_at < (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - INTERVAL '12 months' THEN
          NEW.status = 'archived';
        END IF;
        RETURN NEW;
      END;
      $$;


ALTER FUNCTION "public"."archive_old_reports_func"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."auth_agent_role"() RETURNS "text"
    LANGUAGE "sql" SECURITY DEFINER
    AS $$
  SELECT role::text FROM agents WHERE id = auth.uid();
$$;


ALTER FUNCTION "public"."auth_agent_role"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."block_report_delete"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
    RAISE EXCEPTION 'Hard deletes are not allowed on the reports table.';
END;
$$;


ALTER FUNCTION "public"."block_report_delete"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."enforce_report_retention"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Hard deletes on reports prohibited. Use archived_at instead.';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."enforce_report_retention"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_my_role"() RETURNS "text"
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT role::text FROM agents WHERE id = auth.uid();
$$;


ALTER FUNCTION "public"."get_my_role"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."policy_renewals_touch"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
BEGIN
  NEW.updated_at := now();
  IF TG_OP = 'INSERT' THEN NEW.created_at := now(); END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."policy_renewals_touch"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."policy_rules_no_update"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$;


ALTER FUNCTION "public"."policy_rules_no_update"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."prevent_report_deletion"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
      BEGIN
        RAISE EXCEPTION 'Reports cannot be hard deleted. Use soft-delete or archiving instead.';
      END;
      $$;


ALTER FUNCTION "public"."prevent_report_deletion"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."rls_auto_enable"() RETURNS "event_trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'pg_catalog'
    AS $$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$$;


ALTER FUNCTION "public"."rls_auto_enable"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_timestamp"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
begin
  new.updated_at = timezone('utc'::text, now());
  return new;
end;
$$;


ALTER FUNCTION "public"."set_timestamp"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."slug_is_reserved"("s" "text") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$ SELECT EXISTS (SELECT 1 FROM public.reserved_slugs WHERE slug = s) $$;


ALTER FUNCTION "public"."slug_is_reserved"("s" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_agent_policies_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
    NEW.updated_at = timezone('utc'::text, now());
    RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."update_agent_policies_updated_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_agent_preferences_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
    NEW.updated_at = timezone('utc'::text, now());
    RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."update_agent_preferences_updated_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_leads_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
    NEW.updated_at = timezone('utc'::text, now());
    RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."update_leads_updated_at"() OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."access_audit_log" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "agent_id" "uuid",
    "client_id" "uuid",
    "action" "text",
    "route" "text",
    "method" "text",
    "ip" "text",
    "user_agent" "text",
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."access_audit_log" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."agent_connect_requests" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid",
    "name" "text" NOT NULL,
    "phone" "text" NOT NULL,
    "email" "text",
    "topic" "text",
    "message" "text",
    "consent" boolean DEFAULT false NOT NULL,
    "status" "text" DEFAULT 'new'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "assigned_agent_id" "uuid",
    "assigned_at" timestamp with time zone,
    "pushed_lead_id" "uuid",
    "source" "text",
    "city" "text"
);


ALTER TABLE "public"."agent_connect_requests" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."agent_credits" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "balance" integer DEFAULT 0 NOT NULL,
    "total_purchased" integer DEFAULT 0 NOT NULL,
    "total_used" integer DEFAULT 0 NOT NULL,
    "last_purchase_at" timestamp without time zone,
    "created_at" timestamp without time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp without time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "agent_credits_balance_check" CHECK (("balance" >= 0)),
    CONSTRAINT "agent_credits_total_purchased_check" CHECK (("total_purchased" >= 0)),
    CONSTRAINT "agent_credits_total_used_check" CHECK (("total_used" >= 0))
);


ALTER TABLE "public"."agent_credits" OWNER TO "postgres";


COMMENT ON TABLE "public"."agent_credits" IS 'Tracks credit balances for agents with non-negativity constraints';



COMMENT ON COLUMN "public"."agent_credits"."agent_id" IS 'Foreign key to agents table (one credit account per agent)';



COMMENT ON COLUMN "public"."agent_credits"."balance" IS 'Current available credits (must be >= 0)';



COMMENT ON COLUMN "public"."agent_credits"."total_purchased" IS 'Total credits purchased over time';



COMMENT ON COLUMN "public"."agent_credits"."total_used" IS 'Total credits used over time';



COMMENT ON COLUMN "public"."agent_credits"."last_purchase_at" IS 'Timestamp of last credit purchase';



CREATE TABLE IF NOT EXISTS "public"."agent_leads" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "phone" "text",
    "email" "text",
    "city" "text",
    "source" "text",
    "insurance_interest" "text",
    "expected_value" numeric,
    "status" "text" DEFAULT 'new'::"text" NOT NULL,
    "next_follow_up" "date",
    "notes" "text",
    "customer_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "utm_source" "text",
    "utm_medium" "text",
    "utm_campaign" "text",
    "landing_slug" "text",
    "consent_text" "text",
    "consent_at" timestamp with time zone,
    "consent_ip" "text",
    "is_spam" boolean DEFAULT false NOT NULL,
    "source_app" "text",
    "source_device" "text",
    "source_os" "text",
    "referrer" "text"
);


ALTER TABLE "public"."agent_leads" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."agent_ocr_credits" (
    "agent_id" "uuid" NOT NULL,
    "balance" integer DEFAULT 0 NOT NULL,
    "total_used" integer DEFAULT 0 NOT NULL,
    "period" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."agent_ocr_credits" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."agent_page_views" (
    "page_id" "uuid" NOT NULL,
    "viewed_on" "date" DEFAULT CURRENT_DATE NOT NULL,
    "utm_source" "text" DEFAULT 'direct'::"text" NOT NULL,
    "views" integer DEFAULT 0 NOT NULL,
    "app" "text" DEFAULT 'other'::"text" NOT NULL,
    "device" "text" DEFAULT 'unknown'::"text" NOT NULL
);


ALTER TABLE "public"."agent_page_views" OWNER TO "postgres";


COMMENT ON TABLE "public"."agent_page_views" IS 'Per-page/day/source rollup of visits to /a/<slug>. Anonymous: no IP, no UA.';



COMMENT ON COLUMN "public"."agent_page_views"."app" IS 'In-app browser the page was opened in: instagram | facebook | whatsapp | telegram | browser | other. Derived from User-Agent at request time; the UA string itself is never stored.';



COMMENT ON COLUMN "public"."agent_page_views"."device" IS 'mobile | tablet | desktop | unknown.';



CREATE TABLE IF NOT EXISTS "public"."agent_pages" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "slug" "text" NOT NULL,
    "display_name" "text" NOT NULL,
    "photo_url" "text",
    "city" "text",
    "languages" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "lines_of_business" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "primary_locale" "text" DEFAULT 'en'::"text" NOT NULL,
    "whatsapp_number" "text",
    "enabled" boolean DEFAULT false NOT NULL,
    "published" boolean DEFAULT false NOT NULL,
    "published_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "agent_pages_lines_of_business_check" CHECK (("lines_of_business" <@ ARRAY['term'::"text", 'health'::"text", 'life'::"text", 'vehicle'::"text"])),
    CONSTRAINT "agent_pages_primary_locale_check" CHECK (("primary_locale" = ANY (ARRAY['en'::"text", 'hi'::"text"]))),
    CONSTRAINT "agent_pages_slug_check" CHECK (("slug" ~ '^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])$'::"text")),
    CONSTRAINT "agent_pages_slug_not_reserved" CHECK ((NOT "public"."slug_is_reserved"("slug")))
);


ALTER TABLE "public"."agent_pages" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."agent_preferred_plans" (
    "agent_id" "uuid" NOT NULL,
    "plan_key" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."agent_preferred_plans" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."agent_summaries" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "avg_score" numeric,
    "common_gaps" "jsonb" DEFAULT '[]'::"jsonb",
    "total_clients" integer,
    "generated_at" timestamp with time zone DEFAULT "now"()
);

ALTER TABLE ONLY "public"."agent_summaries" REPLICA IDENTITY FULL;


ALTER TABLE "public"."agent_summaries" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."agents" (
    "id" "uuid" NOT NULL,
    "email" "text" NOT NULL,
    "name" "text",
    "role" "public"."role_type" DEFAULT 'agent'::"public"."role_type" NOT NULL,
    "status" "public"."agent_status_type" DEFAULT 'active'::"public"."agent_status_type" NOT NULL,
    "location" "text",
    "experience_years" integer,
    "created_at" timestamp with time zone DEFAULT "timezone"('utc'::"text", "now"()) NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "timezone"('utc'::"text", "now"()) NOT NULL,
    "full_name" "text",
    "phone" "text",
    "city" "text",
    "invite_code" "text",
    "consent_given_at" timestamp with time zone,
    "is_admin" boolean DEFAULT false,
    "partnered_companies" "text"[] DEFAULT '{}'::"text"[],
    "marketing_consent" boolean DEFAULT false NOT NULL,
    "plan" "text" DEFAULT 'free'::"text" NOT NULL,
    "billing_cycle" "text" DEFAULT 'monthly'::"text" NOT NULL,
    "team_id" "uuid",
    "plan_expires_at" timestamp with time zone,
    "checks_period" "text",
    "firm_name" "text",
    "free_full_access" boolean DEFAULT false NOT NULL
);


ALTER TABLE "public"."agents" OWNER TO "postgres";


COMMENT ON COLUMN "public"."agents"."team_id" IS 'Agency membership. NULL = solo agent (the default). Cleared, never deleted, when an owner removes someone.';



CREATE TABLE IF NOT EXISTS "public"."analysis_jobs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "policy_id" "uuid",
    "triggered_by_agent_id" "uuid",
    "status" "public"."job_status",
    "pipeline_version" "text",
    "model_name" "text",
    "queued_at" timestamp with time zone DEFAULT "now"(),
    "started_at" timestamp with time zone,
    "finished_at" timestamp with time zone,
    "error_type" "text",
    "error_message" "text",
    "retry_of_job_id" "uuid",
    "result" "jsonb",
    "error" "text",
    "completed_at" bigint,
    "extraction_started_at" bigint,
    "extraction_ended_at" bigint,
    "fetch_started_at" bigint,
    "fetch_ended_at" bigint,
    "ai_started_at" bigint,
    "ai_ended_at" bigint,
    "prompt_version" "text",
    "created_at" bigint,
    "agent_id" "uuid"
);


ALTER TABLE "public"."analysis_jobs" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."batch_uploads" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "total" integer NOT NULL,
    "processed" integer DEFAULT 0,
    "status" "text" DEFAULT 'pending'::"text",
    "notified" boolean DEFAULT false,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "processed_count" integer DEFAULT 0,
    "total_count" integer DEFAULT 0,
    CONSTRAINT "batch_uploads_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'processing'::"text", 'done'::"text"])))
);


ALTER TABLE "public"."batch_uploads" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."calculator_reports" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "inputs" "jsonb" NOT NULL,
    "result_data" "jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "agent_id" "uuid",
    "customer_id" "uuid",
    "user_id" "uuid"
);


ALTER TABLE "public"."calculator_reports" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."claim_documents" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "claim_id" "uuid" NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "query_id" "uuid",
    "category" "text" NOT NULL,
    "doc_type" "text",
    "storage_path" "text" NOT NULL,
    "filename" "text" NOT NULL,
    "file_size" integer,
    "mime_type" "text",
    "uploaded_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "claim_documents_category_check" CHECK (("category" = ANY (ARRAY['personal'::"text", 'case'::"text", 'outcome'::"text"])))
);


ALTER TABLE "public"."claim_documents" OWNER TO "postgres";


COMMENT ON TABLE "public"."claim_documents" IS 'Files on a claim, in the policy-pdfs bucket under {agentId}/claims/{claimId}/. Destroyed by the daily sweep at claims.purge_at; outcome proof survives only when claims.proof_consent_at is set. Path only — signed URLs are minted on demand for 10 minutes.';



CREATE TABLE IF NOT EXISTS "public"."claim_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "claim_id" "uuid" NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "status" "text" NOT NULL,
    "note" "text",
    "occurred_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."claim_events" OWNER TO "postgres";


COMMENT ON TABLE "public"."claim_events" IS 'Append-only claim timeline. Survives document purge so the claim history stays intact.';



CREATE TABLE IF NOT EXISTS "public"."claim_queries" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "claim_id" "uuid" NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "seq" integer NOT NULL,
    "question" "text" NOT NULL,
    "raised_on" "date" DEFAULT CURRENT_DATE NOT NULL,
    "raised_by" "text",
    "resolved_on" "date",
    "resolution_note" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "claim_queries_dates_sane" CHECK ((("resolved_on" IS NULL) OR ("resolved_on" >= "raised_on")))
);


ALTER TABLE "public"."claim_queries" OWNER TO "postgres";


COMMENT ON TABLE "public"."claim_queries" IS 'Insurer query rounds on a claim. Unlimited per claim; seq is the advisor-facing round number and is never reused. A claim is query_raised while any row has resolved_on IS NULL.';



CREATE TABLE IF NOT EXISTS "public"."claims" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "customer_id" "uuid",
    "claim_type" "text" DEFAULT 'reimbursement'::"text" NOT NULL,
    "status" "text" DEFAULT 'opened'::"text" NOT NULL,
    "insurer" "text",
    "tpa" "text",
    "policy_number" "text",
    "hospital" "text",
    "ailment" "text",
    "claimed_amount" numeric(14,2),
    "settled_amount" numeric(14,2),
    "admitted_on" "date",
    "discharged_on" "date",
    "retention_started_at" timestamp with time zone,
    "purge_at" timestamp with time zone,
    "extension_used" boolean DEFAULT false NOT NULL,
    "extension_granted_at" timestamp with time zone,
    "documents_purged_at" timestamp with time zone,
    "proof_consent_at" timestamp with time zone,
    "closed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "client_id" "uuid",
    CONSTRAINT "claims_claim_type_check" CHECK (("claim_type" = ANY (ARRAY['cashless'::"text", 'reimbursement'::"text"]))),
    CONSTRAINT "claims_status_check" CHECK (("status" = ANY (ARRAY['opened'::"text", 'docs_received'::"text", 'submitted'::"text", 'under_process'::"text", 'query_raised'::"text", 'settled'::"text", 'rejected'::"text"])))
);


ALTER TABLE "public"."claims" OWNER TO "postgres";


COMMENT ON TABLE "public"."claims" IS 'Health claim tickets. Uploaded documents are purged at purge_at (30 days from first upload, extendable once to 60); the row itself survives and feeds the agent claims track record. Zero AI in this lane.';



COMMENT ON COLUMN "public"."claims"."claimed_amount" IS 'What was asked for. numeric(14,2) is a backstop — the route sanitises free-text input (strips currency symbols and separators) and rejects nonsense with a 400 before it reaches here.';



COMMENT ON COLUMN "public"."claims"."settled_amount" IS 'What actually landed. Cleared when a closed claim is reopened, because the settlement no longer stands.';



COMMENT ON COLUMN "public"."claims"."documents_purged_at" IS 'When the personal and case documents were destroyed — either by the retention sweep at purge_at, or immediately on closing the claim. Outcome proof is NOT covered by this stamp: it survives, and uploading further outcome proof stays allowed after the stamp is set.';



COMMENT ON COLUMN "public"."claims"."closed_at" IS 'When the claim entered settled/rejected. Cleared on reopen — closing is a human judgement read off a letter, so it has to be reversible.';



CREATE TABLE IF NOT EXISTS "public"."clients" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "name" "text",
    "insurer" "text",
    "sum_insured" numeric,
    "expiry_date" "date",
    "pdf_url" "text",
    "score" integer,
    "flaws" "jsonb" DEFAULT '[]'::"jsonb",
    "report_data" "jsonb",
    "status" "text" DEFAULT 'pending'::"text",
    "error_message" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "batch_id" "uuid",
    "policy_name" "text",
    "policyholder_name" "text",
    "insights" "jsonb",
    "share_token" "uuid" DEFAULT "extensions"."uuid_generate_v4"(),
    "share_enabled" boolean DEFAULT true,
    "views" integer DEFAULT 0,
    "filename" "text",
    "file_size" integer,
    "client_email" "text",
    "client_phone" "text",
    "policy_identifier" "text",
    "last_shared_at" timestamp with time zone,
    "agent_notes" "text",
    "insurance_type" "text" DEFAULT 'health'::"text" NOT NULL,
    "extracted_data" "jsonb",
    "customer_id" "uuid",
    "policy_name_suggested" "text",
    "policy_name_source" "text",
    "renewed_from" "uuid",
    CONSTRAINT "clients_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'processing'::"text", 'done'::"text", 'error'::"text"])))
);


ALTER TABLE "public"."clients" OWNER TO "postgres";


COMMENT ON TABLE "public"."clients" IS 'MISNOMER: holds policy analyses (one row per uploaded PDF), not people. Actual people are in customers; clients.customer_id points there. Read via the policy_analyses view in new code.';



COMMENT ON COLUMN "public"."clients"."policy_name" IS 'Plan name READ FROM the policy document. Never a guess. NULL means we could not read it - check policy_name_suggested.';



COMMENT ON COLUMN "public"."clients"."policy_name_suggested" IS 'Best guess at the plan name when it could not be read from the document. Agent-facing only; must be accepted before it becomes policy_name.';



COMMENT ON COLUMN "public"."clients"."policy_name_source" IS 'Which extraction rule produced the name: CIS Product Name, Plan Name, Product name, UIN, Alias Map Fallback. NULL for rows written before provenance was tracked.';



CREATE TABLE IF NOT EXISTS "public"."comparison_reports" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "result" "jsonb" NOT NULL,
    "profiles" "jsonb",
    "name_a" "text",
    "name_b" "text",
    "agent_id" "uuid",
    "customer_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."comparison_reports" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."corp_auth_events" (
    "id" bigint NOT NULL,
    "org_id" integer NOT NULL,
    "member_id" bigint,
    "who" "text" NOT NULL,
    "event" "text" NOT NULL,
    "detail" "text" DEFAULT ''::"text" NOT NULL,
    "at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."corp_auth_events" OWNER TO "postgres";


ALTER TABLE "public"."corp_auth_events" ALTER COLUMN "id" ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME "public"."corp_auth_events_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."corp_book" (
    "id" integer NOT NULL,
    "version" integer NOT NULL,
    "data" "jsonb" NOT NULL,
    "saved_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."corp_book" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."corp_book_versions" (
    "version" integer NOT NULL,
    "data" "jsonb" NOT NULL,
    "saved_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "note" "text",
    "org_id" integer DEFAULT 1 NOT NULL
);


ALTER TABLE "public"."corp_book_versions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."corp_doc_text" (
    "id" "text" NOT NULL,
    "lines" "jsonb" NOT NULL
);


ALTER TABLE "public"."corp_doc_text" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."corp_feedback" (
    "id" bigint NOT NULL,
    "kind" "text" NOT NULL,
    "message" "text" NOT NULL,
    "page" "text",
    "who_name" "text",
    "who_email" "text",
    "who_role" "text",
    "browser" "text",
    "file_id" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "org_id" integer DEFAULT 1 NOT NULL
);


ALTER TABLE "public"."corp_feedback" OWNER TO "postgres";


CREATE SEQUENCE IF NOT EXISTS "public"."corp_feedback_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE "public"."corp_feedback_id_seq" OWNER TO "postgres";


ALTER SEQUENCE "public"."corp_feedback_id_seq" OWNED BY "public"."corp_feedback"."id";



CREATE TABLE IF NOT EXISTS "public"."corp_files" (
    "id" "text" NOT NULL,
    "name" "text" NOT NULL,
    "size" integer NOT NULL,
    "ext" "text" NOT NULL,
    "saved_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."corp_files" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."corp_invites" (
    "id" bigint NOT NULL,
    "org_id" integer NOT NULL,
    "kind" "text" NOT NULL,
    "email" "text" NOT NULL,
    "role" "text",
    "member_id" bigint,
    "token_hash" "text" NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "used_at" timestamp with time zone,
    "revoked_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "teams" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    CONSTRAINT "corp_invites_kind_check" CHECK (("kind" = ANY (ARRAY['owner'::"text", 'join'::"text", 'pin'::"text"])))
);


ALTER TABLE "public"."corp_invites" OWNER TO "postgres";


ALTER TABLE "public"."corp_invites" ALTER COLUMN "id" ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME "public"."corp_invites_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."corp_members" (
    "id" bigint NOT NULL,
    "org_id" integer NOT NULL,
    "user_code" "text" NOT NULL,
    "email" "text" NOT NULL,
    "name" "text" NOT NULL,
    "designation" "text" DEFAULT ''::"text" NOT NULL,
    "departments" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "role" "text" NOT NULL,
    "pin_hash" "text" NOT NULL,
    "active" boolean DEFAULT true NOT NULL,
    "failed" integer DEFAULT 0 NOT NULL,
    "locked_until" timestamp with time zone,
    "last_login" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "staff_code" "text" DEFAULT ''::"text" NOT NULL
);


ALTER TABLE "public"."corp_members" OWNER TO "postgres";


ALTER TABLE "public"."corp_members" ALTER COLUMN "id" ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME "public"."corp_members_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."corp_orgs" (
    "id" integer NOT NULL,
    "code" "text" NOT NULL,
    "name" "text" NOT NULL,
    "owner_name" "text" DEFAULT 'Owner'::"text" NOT NULL,
    "owner_email" "text",
    "owner_hash" "text",
    "active" boolean DEFAULT true NOT NULL,
    "failed" integer DEFAULT 0 NOT NULL,
    "locked_until" timestamp with time zone,
    "last_login" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."corp_orgs" OWNER TO "postgres";


ALTER TABLE "public"."corp_orgs" ALTER COLUMN "id" ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME "public"."corp_orgs_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."corp_reminders_sent" (
    "key" "text" NOT NULL,
    "sent_to" "text" NOT NULL,
    "sent_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."corp_reminders_sent" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."corp_roles" (
    "org_id" integer NOT NULL,
    "key" "text" NOT NULL,
    "name" "text" NOT NULL,
    "pages" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "actions" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."corp_roles" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."corp_team_members" (
    "team_id" bigint NOT NULL,
    "member_id" bigint NOT NULL
);


ALTER TABLE "public"."corp_team_members" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."corp_teams" (
    "id" bigint NOT NULL,
    "org_id" integer NOT NULL,
    "name" "text" NOT NULL,
    "lead_id" bigint,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."corp_teams" OWNER TO "postgres";


ALTER TABLE "public"."corp_teams" ALTER COLUMN "id" ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME "public"."corp_teams_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."corp_users" (
    "email" "text" NOT NULL,
    "name" "text" NOT NULL,
    "role" "text" NOT NULL,
    "password_hash" "text" NOT NULL,
    "active" boolean DEFAULT true NOT NULL,
    "last_login" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "corp_users_role_check" CHECK (("role" = ANY (ARRAY['ops'::"text", 'accounts'::"text", 'admin'::"text", 'readonly'::"text"])))
);


ALTER TABLE "public"."corp_users" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."customers" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "phone" "text",
    "email" "text",
    "dob" "date",
    "city" "text",
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."customers" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."empanelments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "insurer_name" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."empanelments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."gemini_usage_log" (
    "id" bigint NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "feature" "text" NOT NULL,
    "route" "text",
    "model" "text" NOT NULL,
    "source_type" "text",
    "actor_id" "text",
    "job_id" "text",
    "client_id" "text",
    "input_hash" "text",
    "prompt_tokens" integer,
    "output_tokens" integer,
    "total_tokens" integer,
    "est_cost_usd" numeric(12,6),
    "status" "text" DEFAULT 'ok'::"text" NOT NULL,
    "attempt" integer DEFAULT 1,
    "latency_ms" integer,
    "error_message" "text"
);


ALTER TABLE "public"."gemini_usage_log" OWNER TO "postgres";


CREATE SEQUENCE IF NOT EXISTS "public"."gemini_usage_log_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE "public"."gemini_usage_log_id_seq" OWNER TO "postgres";


ALTER SEQUENCE "public"."gemini_usage_log_id_seq" OWNED BY "public"."gemini_usage_log"."id";



CREATE TABLE IF NOT EXISTS "public"."grievance_requests" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "email" "text" NOT NULL,
    "phone" "text",
    "request_type" "text" NOT NULL,
    "details" "text" NOT NULL,
    "submitted_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."grievance_requests" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."individual_check_log" (
    "id" bigint NOT NULL,
    "user_id" "uuid" NOT NULL,
    "insurance_type" "text" NOT NULL,
    "policy_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."individual_check_log" OWNER TO "postgres";


CREATE SEQUENCE IF NOT EXISTS "public"."individual_check_log_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE "public"."individual_check_log_id_seq" OWNER TO "postgres";


ALTER SEQUENCE "public"."individual_check_log_id_seq" OWNED BY "public"."individual_check_log"."id";



CREATE TABLE IF NOT EXISTS "public"."individual_policies" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "job_id" "uuid",
    "insurance_type" "text" DEFAULT 'health'::"text" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "filename" "text",
    "file_size" bigint,
    "pdf_url" "text",
    "report_data" "jsonb",
    "extracted_data" "jsonb",
    "score" integer,
    "insurer" "text",
    "policy_name" "text",
    "expiry_date" "text",
    "sum_insured" "text",
    "flaws" "jsonb",
    "policyholder_name" "text",
    "error_message" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "nickname" "text",
    "renewal_date" "date",
    "reminder_sent_at" timestamp with time zone
);


ALTER TABLE "public"."individual_policies" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."individual_profiles" (
    "id" "uuid" NOT NULL,
    "full_name" "text",
    "email" "text",
    "phone" "text",
    "plan" "text" DEFAULT 'free'::"text" NOT NULL,
    "trial_started_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "marketing_consent" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "renewal_reminders_enabled" boolean DEFAULT true NOT NULL,
    "paid_until" timestamp with time zone,
    "paid_billing" "text"
);


ALTER TABLE "public"."individual_profiles" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."invite_codes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "code" "text" NOT NULL,
    "is_active" boolean DEFAULT true,
    "used_by" "uuid",
    "used_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "created_by_admin_id" "uuid",
    "expires_at" timestamp with time zone NOT NULL,
    "used_by_agent_id" "uuid",
    "max_uses" integer,
    "current_uses" integer DEFAULT 0
);


ALTER TABLE "public"."invite_codes" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."lead_policies" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "lead_id" "uuid" NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "insurance_type" "text",
    "insurer" "text",
    "policy_name" "text",
    "policyholder_name" "text",
    "premium" numeric,
    "due_date" "date",
    "file_url" "text",
    "file_name" "text",
    "extracted_data" "jsonb",
    "spoken_to" boolean DEFAULT false NOT NULL,
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."lead_policies" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."lic_due_rows" (
    "upload_id" bigint NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "sno" integer NOT NULL,
    "policy_no" "text" NOT NULL,
    "holder_name" "text" NOT NULL,
    "doc" "date" NOT NULL,
    "plan_no" integer NOT NULL,
    "lic_term" integer NOT NULL,
    "mode" "text" NOT NULL,
    "fup" "text" NOT NULL,
    "flag" "text",
    "inst_prem" numeric(14,2) NOT NULL,
    "due_count" integer NOT NULL,
    "gst" numeric(14,2) DEFAULT 0 NOT NULL,
    "total_prem" numeric(14,2) NOT NULL,
    "est_comm" numeric(14,2) NOT NULL,
    CONSTRAINT "lic_due_rows_fup_check" CHECK (("fup" ~ '^\d{4}-\d{2}$'::"text")),
    CONSTRAINT "lic_due_rows_mode_check" CHECK (("mode" = ANY (ARRAY['Y'::"text", 'H'::"text", 'Q'::"text", 'M'::"text", 'S'::"text"])))
);


ALTER TABLE "public"."lic_due_rows" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."lic_paid_rows" (
    "upload_id" bigint NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "sno" integer NOT NULL,
    "holder_name" "text" NOT NULL,
    "policy_no" "text" NOT NULL,
    "plan_no" integer NOT NULL,
    "term" integer NOT NULL,
    "due_date" "date" NOT NULL,
    "risk_date" "date" NOT NULL,
    "cbo" "text" DEFAULT ''::"text" NOT NULL,
    "adj_date" "date" NOT NULL,
    "premium" numeric(14,2) NOT NULL,
    "commission" numeric(14,2) NOT NULL
);


ALTER TABLE "public"."lic_paid_rows" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."lic_uploads" (
    "id" bigint NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "kind" "text" NOT NULL,
    "period" "text" NOT NULL,
    "batch" smallint,
    "lic_agent_code" "text" DEFAULT ''::"text" NOT NULL,
    "branch_code" "text",
    "file_sha256" "text" NOT NULL,
    "row_count" integer NOT NULL,
    "totals" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "lic_uploads_kind_check" CHECK (("kind" = ANY (ARRAY['due'::"text", 'commission'::"text"]))),
    CONSTRAINT "lic_uploads_period_check" CHECK (("period" ~ '^\d{4}-\d{2}$'::"text"))
);


ALTER TABLE "public"."lic_uploads" OWNER TO "postgres";


ALTER TABLE "public"."lic_uploads" ALTER COLUMN "id" ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME "public"."lic_uploads_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."marketing_leads" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "email" "text" NOT NULL,
    "phone" "text" NOT NULL,
    "city" "text",
    "source" "text" DEFAULT 'policy_report'::"text",
    "status" "text" DEFAULT 'new'::"text",
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "contacted_at" timestamp with time zone,
    "contacted_by" "text"
);


ALTER TABLE "public"."marketing_leads" OWNER TO "postgres";


COMMENT ON TABLE "public"."marketing_leads" IS 'Inbound leads from the public website (source=policy_report etc). Admin-only. NOT the agent CRM — that is agent_leads.';



CREATE TABLE IF NOT EXISTS "public"."notifications" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "message" "text" NOT NULL,
    "link" "text",
    "is_read" boolean DEFAULT false,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "type" "text" DEFAULT 'info'::"text"
);

ALTER TABLE ONLY "public"."notifications" REPLICA IDENTITY FULL;


ALTER TABLE "public"."notifications" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."payment_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "idempotency_key" "text",
    "event_type" "text",
    "order_ref" "text",
    "raw_body" "text" NOT NULL,
    "received_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."payment_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."payment_orders" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "order_ref" "text" NOT NULL,
    "account_kind" "text" NOT NULL,
    "account_id" "uuid",
    "sku" "text" NOT NULL,
    "amount_paise" integer NOT NULL,
    "status" "text" DEFAULT 'created'::"text" NOT NULL,
    "cf_order_id" "text",
    "cf_payment_id" "text",
    "payment_method" "text",
    "period_start" timestamp with time zone,
    "period_end" timestamp with time zone,
    "checks_granted" integer DEFAULT 0 NOT NULL,
    "granted_at" timestamp with time zone,
    "paid_at" timestamp with time zone,
    "refunded_at" timestamp with time zone,
    "reminded_before_at" timestamp with time zone,
    "reminded_end_at" timestamp with time zone,
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "payment_orders_account_kind_check" CHECK (("account_kind" = ANY (ARRAY['agent'::"text", 'individual'::"text"]))),
    CONSTRAINT "payment_orders_amount_paise_check" CHECK (("amount_paise" > 0)),
    CONSTRAINT "payment_orders_status_check" CHECK (("status" = ANY (ARRAY['created'::"text", 'pending'::"text", 'paid'::"text", 'expired'::"text", 'refunded'::"text"])))
);


ALTER TABLE "public"."payment_orders" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."pending_uploads" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "token" "text" NOT NULL,
    "storage_path" "text" NOT NULL,
    "filename" "text" NOT NULL,
    "file_size" integer NOT NULL,
    "mime_type" "text" NOT NULL,
    "insurance_type" "text" DEFAULT 'health'::"text" NOT NULL,
    "ip_hash" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone DEFAULT ("now"() + '24:00:00'::interval) NOT NULL,
    "claimed_by" "uuid",
    "claimed_at" timestamp with time zone,
    "signup_email" "text"
);


ALTER TABLE "public"."pending_uploads" OWNER TO "postgres";


COMMENT ON TABLE "public"."pending_uploads" IS 'Policy PDFs uploaded before signup. Never analysed while here — quota and Gemini spend happen at claim time in the authenticated path. Unclaimed rows and their bucket objects are swept hourly after expires_at (24h).';



COMMENT ON COLUMN "public"."pending_uploads"."signup_email" IS 'Address used at signup while this upload was held, so a confirmation email opened in another tab can still claim it. Only ever matched against a CONFIRMED auth.users email. Cleared when the row is claimed.';



CREATE TABLE IF NOT EXISTS "public"."policies" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "client_name" "text" NOT NULL,
    "client_identifier" "text",
    "insurer_name" "text" NOT NULL,
    "product_name" "text" NOT NULL,
    "policy_number" "text" NOT NULL,
    "status" "public"."policy_status_type" DEFAULT 'queued'::"public"."policy_status_type" NOT NULL,
    "score" numeric(5,2),
    "flaws_count" integer DEFAULT 0 NOT NULL,
    "priority" "public"."policy_priority_type" DEFAULT 'normal'::"public"."policy_priority_type" NOT NULL,
    "assigned_agent_id" "uuid",
    "created_by_agent_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "timezone"('utc'::"text", "now"()) NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "timezone"('utc'::"text", "now"()) NOT NULL,
    "policy_start_date" "date",
    "policy_end_date" "date",
    "last_analyzed_at" timestamp with time zone,
    "days_to_expiry" integer,
    "action_recommendation" "text",
    "shareable_link" "text"
);


ALTER TABLE "public"."policies" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."policy_analyses" WITH ("security_invoker"='true') AS
 SELECT "id",
    "agent_id",
    "name",
    "insurer",
    "sum_insured",
    "expiry_date",
    "pdf_url",
    "score",
    "flaws",
    "report_data",
    "status",
    "error_message",
    "created_at",
    "batch_id",
    "policy_name",
    "policyholder_name",
    "insights",
    "share_token",
    "share_enabled",
    "views",
    "filename",
    "file_size",
    "client_email",
    "client_phone",
    "policy_identifier",
    "last_shared_at",
    "agent_notes",
    "insurance_type",
    "extracted_data",
    "customer_id"
   FROM "public"."clients";


ALTER VIEW "public"."policy_analyses" OWNER TO "postgres";


COMMENT ON VIEW "public"."policy_analyses" IS 'Correctly-named read alias for "clients", which holds one row per uploaded policy PDF and its analysis — not one row per person. People live in customers.';



CREATE TABLE IF NOT EXISTS "public"."policy_catalog" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "uin" "text" NOT NULL,
    "insurer" "text" NOT NULL,
    "plan_name" "text" NOT NULL,
    "product_type" "text" DEFAULT 'comprehensive_health_indemnity'::"text" NOT NULL,
    "sum_insured_options" "text",
    "profile" "jsonb" NOT NULL,
    "source_file" "text",
    "status" "text" DEFAULT 'unverified'::"text" NOT NULL,
    "confidence" "text",
    "schema_version" integer DEFAULT 1 NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "variant" "text" DEFAULT ''::"text" NOT NULL,
    "plan_key" "text" GENERATED ALWAYS AS (
CASE
    WHEN ("variant" = ''::"text") THEN "uin"
    ELSE (("uin" || ':'::"text") || "variant")
END) STORED
);


ALTER TABLE "public"."policy_catalog" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."policy_document_parses" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "document_id" "uuid" NOT NULL,
    "client_id" "uuid" NOT NULL,
    "extractor_id" "text" NOT NULL,
    "extractor_version" "text" NOT NULL,
    "adapter_id" "text",
    "adapter_version" "text",
    "status" "text" NOT NULL,
    "reasons" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "page_methods" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "flags" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "policy_document_parses_status_check" CHECK (("status" = ANY (ARRAY['supported'::"text", 'unsupported'::"text", 'needs_review'::"text", 'failed'::"text"])))
);


ALTER TABLE "public"."policy_document_parses" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."policy_renewals" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "client_id" "uuid" NOT NULL,
    "due_date" "date" NOT NULL,
    "status" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "policy_renewals_status_check" CHECK (("status" = ANY (ARRAY['spoken'::"text", 'renewed'::"text", 'lost'::"text"])))
);


ALTER TABLE "public"."policy_renewals" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."policy_rule_facts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "client_id" "uuid" NOT NULL,
    "parse_id" "uuid" NOT NULL,
    "field_key" "text" NOT NULL,
    "revision" integer NOT NULL,
    "state" "text" NOT NULL,
    "document_field" "jsonb" NOT NULL,
    "corrected_value" "jsonb",
    "parser_version" "text" NOT NULL,
    "actor_id" "uuid",
    "reason" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "policy_rule_facts_check" CHECK (((("state" = 'corrected'::"text") = ("corrected_value" IS NOT NULL)) OR ("state" = 'conflicting'::"text"))),
    CONSTRAINT "policy_rule_facts_check1" CHECK ((("state" = 'document_pending'::"text") OR ("state" = 'conflicting'::"text") OR ("actor_id" IS NOT NULL))),
    CONSTRAINT "policy_rule_facts_field_key_check" CHECK (("field_key" ~ '^[a-z_]+\.[a-z0-9_]+$'::"text")),
    CONSTRAINT "policy_rule_facts_reason_check" CHECK ((("reason" IS NULL) OR ("length"("reason") <= 1000))),
    CONSTRAINT "policy_rule_facts_revision_check" CHECK (("revision" >= 1)),
    CONSTRAINT "policy_rule_facts_state_check" CHECK (("state" = ANY (ARRAY['document_pending'::"text", 'reviewed'::"text", 'corrected'::"text", 'rejected'::"text", 'conflicting'::"text"])))
);


ALTER TABLE "public"."policy_rule_facts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."policy_source_documents" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "client_id" "uuid" NOT NULL,
    "sha256" "text" NOT NULL,
    "byte_size" integer NOT NULL,
    "page_count" integer NOT NULL,
    "storage_ref" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "policy_source_documents_byte_size_check" CHECK (("byte_size" > 0)),
    CONSTRAINT "policy_source_documents_page_count_check" CHECK (("page_count" > 0)),
    CONSTRAINT "policy_source_documents_sha256_check" CHECK (("sha256" ~ '^[0-9a-f]{64}$'::"text")),
    CONSTRAINT "policy_source_documents_storage_ref_check" CHECK ((("storage_ref" IS NULL) OR ("storage_ref" !~ '^https?://'::"text")))
);


ALTER TABLE "public"."policy_source_documents" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."product_rule_sets" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "insurer" "text" NOT NULL,
    "uin" "text" NOT NULL,
    "plan_option" "text" NOT NULL,
    "benefit_variant" "text" NOT NULL,
    "applicability" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "rules" "jsonb" NOT NULL,
    "provenance" "jsonb" NOT NULL,
    "review_status" "text" DEFAULT 'draft'::"text" NOT NULL,
    "revision" integer NOT NULL,
    "supersedes" "uuid",
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "product_rule_sets_review_status_check" CHECK (("review_status" = ANY (ARRAY['draft'::"text", 'reviewed'::"text", 'withdrawn'::"text"]))),
    CONSTRAINT "product_rule_sets_revision_check" CHECK (("revision" >= 1)),
    CONSTRAINT "product_rule_sets_uin_check" CHECK (("uin" ~ '^[0-9]{3}[A-Z][0-9]{3}V[0-9]{2}$'::"text"))
);


ALTER TABLE "public"."product_rule_sets" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."public_reports" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "client_id" "uuid" NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "report_type" "text" DEFAULT 'switch_recommendation'::"text",
    "is_active" boolean DEFAULT true,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "report_data" "jsonb"
);

ALTER TABLE ONLY "public"."public_reports" REPLICA IDENTITY FULL;


ALTER TABLE "public"."public_reports" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."report_shares" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "report_id" "uuid" NOT NULL,
    "token" "text" NOT NULL,
    "expires_at" timestamp with time zone,
    "created_by_agent_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "timezone"('utc'::"text", "now"()) NOT NULL,
    "revoked_at" timestamp with time zone,
    "last_accessed_at" timestamp with time zone
);


ALTER TABLE "public"."report_shares" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."report_views" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "client_id" "uuid" NOT NULL,
    "ip_hash" "text" NOT NULL,
    "viewed_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."report_views" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."reports" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "policy_id" "uuid" NOT NULL,
    "analysis_job_id" "uuid",
    "version" integer NOT NULL,
    "status" "public"."report_status_type" DEFAULT 'pending_review'::"public"."report_status_type" NOT NULL,
    "score" numeric(5,2),
    "flaws_count" integer,
    "summary" "text",
    "report_json" "jsonb",
    "report_markdown" "text",
    "export_pdf_path" "text",
    "created_at" timestamp with time zone DEFAULT "timezone"('utc'::"text", "now"()) NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "timezone"('utc'::"text", "now"()) NOT NULL,
    "reviewed_by_agent_id" "uuid",
    "reviewed_at" timestamp with time zone,
    "archived_at" timestamp with time zone
);


ALTER TABLE "public"."reports" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."reserved_slugs" (
    "slug" "text" NOT NULL
);


ALTER TABLE "public"."reserved_slugs" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."rule_review_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "client_id" "uuid",
    "product_rule_set_id" "uuid",
    "parse_id" "uuid",
    "actor_id" "uuid" NOT NULL,
    "action" "text" NOT NULL,
    "field_key" "text",
    "flag_id" "text",
    "choice" "text",
    "from_revision" integer,
    "to_revision" integer,
    "reason" "text",
    "idempotency_key" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "rule_review_events_action_check" CHECK (("action" = ANY (ARRAY['confirm'::"text", 'correct'::"text", 'reject'::"text", 'resolve_flag'::"text"]))),
    CONSTRAINT "rule_review_events_check" CHECK ((("client_id" IS NULL) <> ("product_rule_set_id" IS NULL))),
    CONSTRAINT "rule_review_events_idempotency_key_check" CHECK ((("length"("idempotency_key") >= 8) AND ("length"("idempotency_key") <= 100))),
    CONSTRAINT "rule_review_events_reason_check" CHECK ((("reason" IS NULL) OR ("length"("reason") <= 1000)))
);


ALTER TABLE "public"."rule_review_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."saved_comparisons" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "agent_id" "uuid",
    "session_id" "text",
    "title" "text",
    "policies_data" "jsonb" NOT NULL,
    "profile_data" "jsonb",
    "share_token" "text" DEFAULT "encode"("extensions"."gen_random_bytes"(32), 'hex'::"text"),
    "is_active" boolean DEFAULT true,
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."saved_comparisons" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."team_access_log" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "team_id" "uuid" NOT NULL,
    "owner_id" "uuid" NOT NULL,
    "member_id" "uuid" NOT NULL,
    "surface" "text" NOT NULL,
    "entity_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."team_access_log" OWNER TO "postgres";


COMMENT ON TABLE "public"."team_access_log" IS 'Audit of team-owner reads. Written by the backend on every widened read; the advisor reads their own rows.';



CREATE TABLE IF NOT EXISTS "public"."team_invites" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "team_id" "uuid" NOT NULL,
    "email" "text" NOT NULL,
    "invited_name" "text",
    "token_hash" "text" NOT NULL,
    "signup_code" "text",
    "invited_by" "uuid" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "accepted_by" "uuid",
    "accepted_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "team_invites_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'accepted'::"text", 'revoked'::"text", 'expired'::"text"])))
);


ALTER TABLE "public"."team_invites" OWNER TO "postgres";


COMMENT ON TABLE "public"."team_invites" IS 'Email-bound single-use team invites. Backend-only (service role): RLS denies all direct client access. Only the SHA-256 of the token is stored.';



CREATE TABLE IF NOT EXISTS "public"."team_requests" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "agency_name" "text" NOT NULL,
    "seats_wanted" integer,
    "contact_phone" "text",
    "note" "text",
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "team_id" "uuid",
    "handled_by" "uuid",
    "handled_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "team_requests_seats_wanted_check" CHECK ((("seats_wanted" IS NULL) OR ("seats_wanted" >= 1))),
    CONSTRAINT "team_requests_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'provisioned'::"text", 'declined'::"text"])))
);


ALTER TABLE "public"."team_requests" OWNER TO "postgres";


COMMENT ON TABLE "public"."team_requests" IS 'An advisor said "agency" at signup. Captures the ask; an admin provisions the team. Never grants a seat by itself.';



COMMENT ON COLUMN "public"."team_requests"."seats_wanted" IS 'What was asked for. The number that bills is teams.seats, set at provisioning time.';



CREATE TABLE IF NOT EXISTS "public"."teams" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "owner_id" "uuid" NOT NULL,
    "seats" integer DEFAULT 5 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "teams_seats_check" CHECK (("seats" >= 1))
);


ALTER TABLE "public"."teams" OWNER TO "postgres";


COMMENT ON TABLE "public"."teams" IS 'An agency. Admin-provisioned. owner_id is the single source of truth for team ownership ΓÇö never agents.role.';



COMMENT ON COLUMN "public"."teams"."seats" IS 'Paid seat ceiling. Members + pending invites may not exceed it. Admin-set only.';



CREATE TABLE IF NOT EXISTS "public"."wa_allowlist" (
    "agent_id" "uuid" NOT NULL,
    "note" "text",
    "added_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."wa_allowlist" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."wa_conversation" (
    "agent_id" "uuid" NOT NULL,
    "state" "text" DEFAULT 'IDLE'::"text" NOT NULL,
    "current_client_id" "uuid",
    "pending_context" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."wa_conversation" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."wa_job" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "wa_message_id" "text",
    "client_id" "uuid",
    "analysis_job_id" "text",
    "file_sha256" "text" NOT NULL,
    "insurance_type" "text",
    "status" "text" DEFAULT 'queued'::"text" NOT NULL,
    "failure_reason" "text",
    "queued_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "started_at" timestamp with time zone,
    "finished_at" timestamp with time zone,
    CONSTRAINT "wa_job_status_check" CHECK (("status" = ANY (ARRAY['queued'::"text", 'processing'::"text", 'done'::"text", 'failed'::"text", 'needs_attention'::"text", 'skipped'::"text"])))
);


ALTER TABLE "public"."wa_job" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."wa_message" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "wa_message_id" "text",
    "agent_id" "uuid",
    "direction" "text" NOT NULL,
    "type" "text" NOT NULL,
    "body_redacted" "text",
    "media_sha256" "text",
    "intent" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "wa_message_direction_check" CHECK (("direction" = ANY (ARRAY['in'::"text", 'out'::"text"]))),
    CONSTRAINT "wa_message_type_check" CHECK (("type" = ANY (ARRAY['text'::"text", 'document'::"text", 'media'::"text", 'system'::"text"])))
);


ALTER TABLE "public"."wa_message" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."whatsapp_link" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "wa_number" "text" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "link_code_hash" "text",
    "code_expires_at" timestamp with time zone,
    "code_attempts" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "linked_at" timestamp with time zone,
    "revoked_at" timestamp with time zone,
    CONSTRAINT "whatsapp_link_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'active'::"text", 'revoked'::"text"])))
);


ALTER TABLE "public"."whatsapp_link" OWNER TO "postgres";


ALTER TABLE ONLY "public"."corp_feedback" ALTER COLUMN "id" SET DEFAULT "nextval"('"public"."corp_feedback_id_seq"'::"regclass");



ALTER TABLE ONLY "public"."gemini_usage_log" ALTER COLUMN "id" SET DEFAULT "nextval"('"public"."gemini_usage_log_id_seq"'::"regclass");



ALTER TABLE ONLY "public"."individual_check_log" ALTER COLUMN "id" SET DEFAULT "nextval"('"public"."individual_check_log_id_seq"'::"regclass");



ALTER TABLE ONLY "public"."access_audit_log"
    ADD CONSTRAINT "access_audit_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."agent_connect_requests"
    ADD CONSTRAINT "agent_connect_requests_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."agent_credits"
    ADD CONSTRAINT "agent_credits_agent_id_unique" UNIQUE ("agent_id");



ALTER TABLE ONLY "public"."agent_credits"
    ADD CONSTRAINT "agent_credits_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."agent_leads"
    ADD CONSTRAINT "agent_leads_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."agent_ocr_credits"
    ADD CONSTRAINT "agent_ocr_credits_pkey" PRIMARY KEY ("agent_id");



ALTER TABLE ONLY "public"."agent_page_views"
    ADD CONSTRAINT "agent_page_views_pkey" PRIMARY KEY ("page_id", "viewed_on", "utm_source", "app", "device");



ALTER TABLE ONLY "public"."agent_pages"
    ADD CONSTRAINT "agent_pages_agent_id_key" UNIQUE ("agent_id");



ALTER TABLE ONLY "public"."agent_pages"
    ADD CONSTRAINT "agent_pages_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."agent_pages"
    ADD CONSTRAINT "agent_pages_slug_key" UNIQUE ("slug");



ALTER TABLE ONLY "public"."agent_preferred_plans"
    ADD CONSTRAINT "agent_preferred_plans_pkey" PRIMARY KEY ("agent_id", "plan_key");



ALTER TABLE ONLY "public"."agent_summaries"
    ADD CONSTRAINT "agent_summaries_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."agents"
    ADD CONSTRAINT "agents_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."analysis_jobs"
    ADD CONSTRAINT "analysis_jobs_pkey1" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."batch_uploads"
    ADD CONSTRAINT "batch_uploads_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."calculator_reports"
    ADD CONSTRAINT "calculator_reports_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."claim_documents"
    ADD CONSTRAINT "claim_documents_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."claim_events"
    ADD CONSTRAINT "claim_events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."claim_queries"
    ADD CONSTRAINT "claim_queries_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."claim_queries"
    ADD CONSTRAINT "claim_queries_seq_unique" UNIQUE ("claim_id", "seq");



ALTER TABLE ONLY "public"."claims"
    ADD CONSTRAINT "claims_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."clients"
    ADD CONSTRAINT "clients_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."clients"
    ADD CONSTRAINT "clients_share_token_key" UNIQUE ("share_token");



ALTER TABLE ONLY "public"."comparison_reports"
    ADD CONSTRAINT "comparison_reports_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."corp_auth_events"
    ADD CONSTRAINT "corp_auth_events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."corp_book"
    ADD CONSTRAINT "corp_book_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."corp_book_versions"
    ADD CONSTRAINT "corp_book_versions_pkey" PRIMARY KEY ("org_id", "version");



ALTER TABLE ONLY "public"."corp_doc_text"
    ADD CONSTRAINT "corp_doc_text_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."corp_feedback"
    ADD CONSTRAINT "corp_feedback_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."corp_files"
    ADD CONSTRAINT "corp_files_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."corp_invites"
    ADD CONSTRAINT "corp_invites_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."corp_invites"
    ADD CONSTRAINT "corp_invites_token_hash_key" UNIQUE ("token_hash");



ALTER TABLE ONLY "public"."corp_members"
    ADD CONSTRAINT "corp_members_org_id_email_key" UNIQUE ("org_id", "email");



ALTER TABLE ONLY "public"."corp_members"
    ADD CONSTRAINT "corp_members_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."corp_members"
    ADD CONSTRAINT "corp_members_user_code_key" UNIQUE ("user_code");



ALTER TABLE ONLY "public"."corp_orgs"
    ADD CONSTRAINT "corp_orgs_code_key" UNIQUE ("code");



ALTER TABLE ONLY "public"."corp_orgs"
    ADD CONSTRAINT "corp_orgs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."corp_reminders_sent"
    ADD CONSTRAINT "corp_reminders_sent_pkey" PRIMARY KEY ("key");



ALTER TABLE ONLY "public"."corp_roles"
    ADD CONSTRAINT "corp_roles_pkey" PRIMARY KEY ("org_id", "key");



ALTER TABLE ONLY "public"."corp_team_members"
    ADD CONSTRAINT "corp_team_members_pkey" PRIMARY KEY ("team_id", "member_id");



ALTER TABLE ONLY "public"."corp_teams"
    ADD CONSTRAINT "corp_teams_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."corp_users"
    ADD CONSTRAINT "corp_users_pkey" PRIMARY KEY ("email");



ALTER TABLE ONLY "public"."customers"
    ADD CONSTRAINT "customers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."empanelments"
    ADD CONSTRAINT "empanelments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."gemini_usage_log"
    ADD CONSTRAINT "gemini_usage_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."grievance_requests"
    ADD CONSTRAINT "grievance_requests_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."individual_check_log"
    ADD CONSTRAINT "individual_check_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."individual_policies"
    ADD CONSTRAINT "individual_policies_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."individual_profiles"
    ADD CONSTRAINT "individual_profiles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."invite_codes"
    ADD CONSTRAINT "invite_codes_code_key" UNIQUE ("code");



ALTER TABLE ONLY "public"."invite_codes"
    ADD CONSTRAINT "invite_codes_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."lead_policies"
    ADD CONSTRAINT "lead_policies_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."lic_due_rows"
    ADD CONSTRAINT "lic_due_rows_pkey" PRIMARY KEY ("upload_id", "sno");



ALTER TABLE ONLY "public"."lic_paid_rows"
    ADD CONSTRAINT "lic_paid_rows_pkey" PRIMARY KEY ("upload_id", "sno");



ALTER TABLE ONLY "public"."lic_uploads"
    ADD CONSTRAINT "lic_uploads_agent_id_file_sha256_key" UNIQUE ("agent_id", "file_sha256");



ALTER TABLE ONLY "public"."lic_uploads"
    ADD CONSTRAINT "lic_uploads_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."marketing_leads"
    ADD CONSTRAINT "marketing_leads_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "notifications_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."payment_events"
    ADD CONSTRAINT "payment_events_idempotency_key_key" UNIQUE ("idempotency_key");



ALTER TABLE ONLY "public"."payment_events"
    ADD CONSTRAINT "payment_events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."payment_orders"
    ADD CONSTRAINT "payment_orders_order_ref_key" UNIQUE ("order_ref");



ALTER TABLE ONLY "public"."payment_orders"
    ADD CONSTRAINT "payment_orders_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."pending_uploads"
    ADD CONSTRAINT "pending_uploads_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."pending_uploads"
    ADD CONSTRAINT "pending_uploads_token_key" UNIQUE ("token");



ALTER TABLE ONLY "public"."policies"
    ADD CONSTRAINT "policies_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."policy_catalog"
    ADD CONSTRAINT "policy_catalog_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."policy_catalog"
    ADD CONSTRAINT "policy_catalog_uin_variant_key" UNIQUE ("uin", "variant");



ALTER TABLE ONLY "public"."policy_document_parses"
    ADD CONSTRAINT "policy_document_parses_id_client_id_key" UNIQUE ("id", "client_id");



ALTER TABLE ONLY "public"."policy_document_parses"
    ADD CONSTRAINT "policy_document_parses_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."policy_renewals"
    ADD CONSTRAINT "policy_renewals_agent_id_client_id_due_date_key" UNIQUE ("agent_id", "client_id", "due_date");



ALTER TABLE ONLY "public"."policy_renewals"
    ADD CONSTRAINT "policy_renewals_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."policy_rule_facts"
    ADD CONSTRAINT "policy_rule_facts_client_id_field_key_revision_key" UNIQUE ("client_id", "field_key", "revision");



ALTER TABLE ONLY "public"."policy_rule_facts"
    ADD CONSTRAINT "policy_rule_facts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."policy_source_documents"
    ADD CONSTRAINT "policy_source_documents_client_id_sha256_key" UNIQUE ("client_id", "sha256");



ALTER TABLE ONLY "public"."policy_source_documents"
    ADD CONSTRAINT "policy_source_documents_id_client_id_key" UNIQUE ("id", "client_id");



ALTER TABLE ONLY "public"."policy_source_documents"
    ADD CONSTRAINT "policy_source_documents_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."product_rule_sets"
    ADD CONSTRAINT "product_rule_sets_insurer_uin_plan_option_benefit_variant_r_key" UNIQUE ("insurer", "uin", "plan_option", "benefit_variant", "revision");



ALTER TABLE ONLY "public"."product_rule_sets"
    ADD CONSTRAINT "product_rule_sets_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."public_reports"
    ADD CONSTRAINT "public_reports_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."report_shares"
    ADD CONSTRAINT "report_shares_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."report_views"
    ADD CONSTRAINT "report_views_client_id_ip_hash_viewed_at_key" UNIQUE ("client_id", "ip_hash", "viewed_at");



ALTER TABLE ONLY "public"."report_views"
    ADD CONSTRAINT "report_views_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."reports"
    ADD CONSTRAINT "reports_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."reserved_slugs"
    ADD CONSTRAINT "reserved_slugs_pkey" PRIMARY KEY ("slug");



ALTER TABLE ONLY "public"."rule_review_events"
    ADD CONSTRAINT "rule_review_events_actor_id_idempotency_key_key" UNIQUE ("actor_id", "idempotency_key");



ALTER TABLE ONLY "public"."rule_review_events"
    ADD CONSTRAINT "rule_review_events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."saved_comparisons"
    ADD CONSTRAINT "saved_comparisons_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."saved_comparisons"
    ADD CONSTRAINT "saved_comparisons_share_token_key" UNIQUE ("share_token");



ALTER TABLE ONLY "public"."team_access_log"
    ADD CONSTRAINT "team_access_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."team_invites"
    ADD CONSTRAINT "team_invites_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."team_invites"
    ADD CONSTRAINT "team_invites_token_hash_key" UNIQUE ("token_hash");



ALTER TABLE ONLY "public"."team_requests"
    ADD CONSTRAINT "team_requests_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."teams"
    ADD CONSTRAINT "teams_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."wa_allowlist"
    ADD CONSTRAINT "wa_allowlist_pkey" PRIMARY KEY ("agent_id");



ALTER TABLE ONLY "public"."wa_conversation"
    ADD CONSTRAINT "wa_conversation_pkey" PRIMARY KEY ("agent_id");



ALTER TABLE ONLY "public"."wa_job"
    ADD CONSTRAINT "wa_job_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."wa_message"
    ADD CONSTRAINT "wa_message_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."wa_message"
    ADD CONSTRAINT "wa_message_wa_message_id_key" UNIQUE ("wa_message_id");



ALTER TABLE ONLY "public"."whatsapp_link"
    ADD CONSTRAINT "whatsapp_link_pkey" PRIMARY KEY ("id");



CREATE INDEX "agent_summaries_agent_id_idx" ON "public"."agent_summaries" USING "btree" ("agent_id");



CREATE INDEX "agents_role_idx" ON "public"."agents" USING "btree" ("role");



CREATE INDEX "agents_status_idx" ON "public"."agents" USING "btree" ("status");



CREATE INDEX "agents_team_idx" ON "public"."agents" USING "btree" ("team_id") WHERE ("team_id" IS NOT NULL);



CREATE INDEX "calculator_reports_user_id_created_idx" ON "public"."calculator_reports" USING "btree" ("user_id", "created_at" DESC) WHERE ("user_id" IS NOT NULL);



CREATE INDEX "claim_documents_claim_idx" ON "public"."claim_documents" USING "btree" ("claim_id");



CREATE INDEX "claim_events_claim_idx" ON "public"."claim_events" USING "btree" ("claim_id", "occurred_at" DESC);



CREATE INDEX "claim_queries_claim_idx" ON "public"."claim_queries" USING "btree" ("claim_id");



CREATE INDEX "claim_queries_open_idx" ON "public"."claim_queries" USING "btree" ("claim_id") WHERE ("resolved_on" IS NULL);



CREATE INDEX "claims_agent_created_idx" ON "public"."claims" USING "btree" ("agent_id", "created_at" DESC);



CREATE INDEX "claims_agent_status_idx" ON "public"."claims" USING "btree" ("agent_id", "status");



CREATE INDEX "claims_client_id_idx" ON "public"."claims" USING "btree" ("client_id") WHERE ("client_id" IS NOT NULL);



CREATE INDEX "claims_purge_due_idx" ON "public"."claims" USING "btree" ("purge_at") WHERE (("documents_purged_at" IS NULL) AND ("purge_at" IS NOT NULL));



CREATE INDEX "clients_renewed_from_idx" ON "public"."clients" USING "btree" ("renewed_from") WHERE ("renewed_from" IS NOT NULL);



CREATE INDEX "corp_auth_events_org_idx" ON "public"."corp_auth_events" USING "btree" ("org_id", "at" DESC);



CREATE INDEX "corp_invites_org_idx" ON "public"."corp_invites" USING "btree" ("org_id", "created_at" DESC);



CREATE UNIQUE INDEX "corp_roles_name_idx" ON "public"."corp_roles" USING "btree" ("org_id", "lower"("name"));



CREATE UNIQUE INDEX "corp_teams_name_idx" ON "public"."corp_teams" USING "btree" ("org_id", "lower"("name"));



CREATE INDEX "idx_access_audit_log_agent_created" ON "public"."access_audit_log" USING "btree" ("agent_id", "created_at");



CREATE INDEX "idx_access_audit_log_client_id" ON "public"."access_audit_log" USING "btree" ("client_id");



CREATE INDEX "idx_agent_connect_requests_assigned" ON "public"."agent_connect_requests" USING "btree" ("assigned_agent_id");



CREATE INDEX "idx_agent_connect_requests_status" ON "public"."agent_connect_requests" USING "btree" ("status");



CREATE INDEX "idx_agent_connect_requests_user" ON "public"."agent_connect_requests" USING "btree" ("user_id");



CREATE INDEX "idx_agent_credits_agent_id" ON "public"."agent_credits" USING "btree" ("agent_id");



CREATE INDEX "idx_agent_leads_agent" ON "public"."agent_leads" USING "btree" ("agent_id");



CREATE INDEX "idx_agent_leads_customer" ON "public"."agent_leads" USING "btree" ("customer_id");



CREATE INDEX "idx_agent_leads_landing" ON "public"."agent_leads" USING "btree" ("agent_id", "landing_slug") WHERE ("landing_slug" IS NOT NULL);



CREATE INDEX "idx_agent_leads_status" ON "public"."agent_leads" USING "btree" ("status");



CREATE INDEX "idx_agent_pages_live" ON "public"."agent_pages" USING "btree" ("slug") WHERE ("enabled" AND "published");



CREATE INDEX "idx_analysis_jobs_agent_id" ON "public"."analysis_jobs" USING "btree" ("agent_id");



CREATE INDEX "idx_analysis_jobs_status_policy" ON "public"."analysis_jobs" USING "btree" ("status", "policy_id");



CREATE INDEX "idx_batch_uploads_agent_id" ON "public"."batch_uploads" USING "btree" ("agent_id");



CREATE INDEX "idx_calc_reports_agent" ON "public"."calculator_reports" USING "btree" ("agent_id");



CREATE INDEX "idx_calc_reports_customer" ON "public"."calculator_reports" USING "btree" ("customer_id");



CREATE INDEX "idx_catalog_active" ON "public"."policy_catalog" USING "btree" ("is_active");



CREATE INDEX "idx_catalog_insurer" ON "public"."policy_catalog" USING "btree" ("insurer");



CREATE UNIQUE INDEX "idx_catalog_plan_key" ON "public"."policy_catalog" USING "btree" ("plan_key");



CREATE INDEX "idx_catalog_type" ON "public"."policy_catalog" USING "btree" ("product_type");



CREATE INDEX "idx_catalog_uin" ON "public"."policy_catalog" USING "btree" ("uin");



CREATE INDEX "idx_clients_agent_id" ON "public"."clients" USING "btree" ("agent_id");



CREATE INDEX "idx_clients_customer" ON "public"."clients" USING "btree" ("customer_id");



CREATE INDEX "idx_clients_share_token" ON "public"."clients" USING "btree" ("share_token");



CREATE INDEX "idx_clients_status" ON "public"."clients" USING "btree" ("status");



CREATE INDEX "idx_compare_reports_agent" ON "public"."comparison_reports" USING "btree" ("agent_id");



CREATE INDEX "idx_compare_reports_customer" ON "public"."comparison_reports" USING "btree" ("customer_id");



CREATE INDEX "idx_customers_agent" ON "public"."customers" USING "btree" ("agent_id");



CREATE INDEX "idx_gul_actor" ON "public"."gemini_usage_log" USING "btree" ("actor_id");



CREATE INDEX "idx_gul_created_at" ON "public"."gemini_usage_log" USING "btree" ("created_at" DESC);



CREATE INDEX "idx_gul_feature" ON "public"."gemini_usage_log" USING "btree" ("feature");



CREATE INDEX "idx_gul_input_hash" ON "public"."gemini_usage_log" USING "btree" ("input_hash");



CREATE INDEX "idx_individual_policies_job" ON "public"."individual_policies" USING "btree" ("job_id");



CREATE INDEX "idx_individual_policies_renewal" ON "public"."individual_policies" USING "btree" ("renewal_date") WHERE ("renewal_date" IS NOT NULL);



CREATE INDEX "idx_individual_policies_user" ON "public"."individual_policies" USING "btree" ("user_id");



CREATE INDEX "idx_individual_policies_user_type" ON "public"."individual_policies" USING "btree" ("user_id", "insurance_type");



CREATE INDEX "idx_lead_policies_agent" ON "public"."lead_policies" USING "btree" ("agent_id");



CREATE INDEX "idx_lead_policies_due" ON "public"."lead_policies" USING "btree" ("due_date");



CREATE INDEX "idx_lead_policies_lead" ON "public"."lead_policies" USING "btree" ("lead_id");



CREATE INDEX "idx_marketing_leads_created_at" ON "public"."marketing_leads" USING "btree" ("created_at" DESC);



CREATE INDEX "idx_marketing_leads_email" ON "public"."marketing_leads" USING "btree" ("email");



CREATE INDEX "idx_marketing_leads_status" ON "public"."marketing_leads" USING "btree" ("status");



CREATE INDEX "idx_notifications_agent_id" ON "public"."notifications" USING "btree" ("agent_id");



CREATE INDEX "idx_policies_created_at" ON "public"."policies" USING "btree" ("created_at");



CREATE INDEX "idx_policies_insurer_name" ON "public"."policies" USING "btree" ("insurer_name");



CREATE INDEX "idx_policies_status_assigned" ON "public"."policies" USING "btree" ("status", "assigned_agent_id");



CREATE INDEX "idx_public_reports_client_id" ON "public"."public_reports" USING "btree" ("client_id");



CREATE INDEX "idx_report_views_client_id" ON "public"."report_views" USING "btree" ("client_id");



CREATE INDEX "idx_report_views_recent" ON "public"."report_views" USING "btree" ("client_id", "ip_hash", "viewed_at" DESC);



CREATE INDEX "idx_reports_created_at" ON "public"."reports" USING "btree" ("created_at");



CREATE INDEX "idx_reports_policy_id" ON "public"."reports" USING "btree" ("policy_id");



CREATE INDEX "idx_reports_status" ON "public"."reports" USING "btree" ("status");



CREATE INDEX "individual_check_log_user_time" ON "public"."individual_check_log" USING "btree" ("user_id", "created_at" DESC);



CREATE UNIQUE INDEX "individual_profiles_phone_unique" ON "public"."individual_profiles" USING "btree" ("phone") WHERE ("phone" IS NOT NULL);



COMMENT ON INDEX "public"."individual_profiles_phone_unique" IS 'Makes mobile login unambiguous: one consumer account per number. Partial, because accounts created before 2026-08-14 have no phone.';



CREATE INDEX "invite_codes_admin_id_idx" ON "public"."invite_codes" USING "btree" ("created_by_admin_id");



CREATE INDEX "invite_codes_expires_at_idx" ON "public"."invite_codes" USING "btree" ("expires_at");



CREATE INDEX "lic_due_rows_agent_idx" ON "public"."lic_due_rows" USING "btree" ("agent_id", "policy_no");



CREATE INDEX "lic_paid_rows_agent_idx" ON "public"."lic_paid_rows" USING "btree" ("agent_id", "policy_no", "due_date");



CREATE INDEX "lic_uploads_agent_idx" ON "public"."lic_uploads" USING "btree" ("agent_id", "kind", "period" DESC, "created_at" DESC);



CREATE INDEX "notifications_agent_id_idx" ON "public"."notifications" USING "btree" ("agent_id");



CREATE INDEX "notifications_is_read_idx" ON "public"."notifications" USING "btree" ("is_read");



CREATE INDEX "payment_events_order_idx" ON "public"."payment_events" USING "btree" ("order_ref");



CREATE INDEX "payment_orders_account_idx" ON "public"."payment_orders" USING "btree" ("account_id", "created_at" DESC);



CREATE INDEX "payment_orders_open_idx" ON "public"."payment_orders" USING "btree" ("status", "created_at") WHERE ("status" = ANY (ARRAY['created'::"text", 'pending'::"text"]));



CREATE INDEX "pending_uploads_signup_email_idx" ON "public"."pending_uploads" USING "btree" ("lower"("signup_email"), "created_at" DESC) WHERE (("claimed_by" IS NULL) AND ("signup_email" IS NOT NULL));



CREATE INDEX "pending_uploads_sweep_idx" ON "public"."pending_uploads" USING "btree" ("expires_at") WHERE ("claimed_by" IS NULL);



CREATE INDEX "policies_created_at_idx" ON "public"."policies" USING "btree" ("created_at");



CREATE INDEX "policies_insurer_idx" ON "public"."policies" USING "btree" ("insurer_name");



CREATE INDEX "policies_status_assigned_idx" ON "public"."policies" USING "btree" ("status", "assigned_agent_id");



CREATE INDEX "policy_document_parses_client" ON "public"."policy_document_parses" USING "btree" ("client_id", "created_at" DESC);



CREATE UNIQUE INDEX "policy_document_parses_once" ON "public"."policy_document_parses" USING "btree" ("document_id", "extractor_version", COALESCE("adapter_id", ''::"text"), COALESCE("adapter_version", ''::"text"));



CREATE INDEX "policy_renewals_agent_due_idx" ON "public"."policy_renewals" USING "btree" ("agent_id", "due_date");



CREATE INDEX "public_reports_agent_id_idx" ON "public"."public_reports" USING "btree" ("agent_id");



CREATE INDEX "public_reports_client_id_idx" ON "public"."public_reports" USING "btree" ("client_id");



CREATE INDEX "report_shares_report_id_idx" ON "public"."report_shares" USING "btree" ("report_id");



CREATE UNIQUE INDEX "report_shares_token_idx" ON "public"."report_shares" USING "btree" ("token");



CREATE INDEX "reports_created_at_idx" ON "public"."reports" USING "btree" ("created_at");



CREATE INDEX "reports_policy_id_idx" ON "public"."reports" USING "btree" ("policy_id");



CREATE INDEX "reports_status_idx" ON "public"."reports" USING "btree" ("status");



CREATE INDEX "rule_review_events_client" ON "public"."rule_review_events" USING "btree" ("client_id", "created_at");



CREATE INDEX "saved_comparisons_agent_id_idx" ON "public"."saved_comparisons" USING "btree" ("agent_id");



CREATE INDEX "saved_comparisons_share_token_idx" ON "public"."saved_comparisons" USING "btree" ("share_token");



CREATE INDEX "team_access_log_member_idx" ON "public"."team_access_log" USING "btree" ("member_id", "created_at" DESC);



CREATE UNIQUE INDEX "team_invites_one_pending_per_email" ON "public"."team_invites" USING "btree" ("team_id", "lower"("email")) WHERE ("status" = 'pending'::"text");



CREATE INDEX "team_invites_team_idx" ON "public"."team_invites" USING "btree" ("team_id", "status");



CREATE UNIQUE INDEX "team_requests_one_pending_per_agent" ON "public"."team_requests" USING "btree" ("agent_id") WHERE ("status" = 'pending'::"text");



CREATE INDEX "team_requests_status_idx" ON "public"."team_requests" USING "btree" ("status", "created_at" DESC);



CREATE INDEX "teams_owner_idx" ON "public"."teams" USING "btree" ("owner_id");



CREATE INDEX "wa_job_agent_hash" ON "public"."wa_job" USING "btree" ("agent_id", "file_sha256");



CREATE INDEX "wa_job_open" ON "public"."wa_job" USING "btree" ("status") WHERE ("status" = ANY (ARRAY['queued'::"text", 'processing'::"text"]));



CREATE INDEX "wa_message_agent_time" ON "public"."wa_message" USING "btree" ("agent_id", "created_at" DESC);



CREATE INDEX "whatsapp_link_number" ON "public"."whatsapp_link" USING "btree" ("wa_number", "status");



CREATE UNIQUE INDEX "whatsapp_link_one_active_agent" ON "public"."whatsapp_link" USING "btree" ("agent_id") WHERE ("status" = 'active'::"text");



CREATE UNIQUE INDEX "whatsapp_link_one_active_number" ON "public"."whatsapp_link" USING "btree" ("wa_number") WHERE ("status" = 'active'::"text");



CREATE OR REPLACE TRIGGER "archive_old_reports" BEFORE INSERT OR UPDATE ON "public"."reports" FOR EACH ROW EXECUTE FUNCTION "public"."archive_old_reports_func"();



CREATE OR REPLACE TRIGGER "block_report_delete_trigger" BEFORE DELETE ON "public"."reports" FOR EACH ROW EXECUTE FUNCTION "public"."prevent_report_deletion"();



CREATE OR REPLACE TRIGGER "policy_renewals_touch" BEFORE INSERT OR UPDATE ON "public"."policy_renewals" FOR EACH ROW EXECUTE FUNCTION "public"."policy_renewals_touch"();



CREATE OR REPLACE TRIGGER "policy_rule_facts_no_update" BEFORE UPDATE ON "public"."policy_rule_facts" FOR EACH ROW EXECUTE FUNCTION "public"."policy_rules_no_update"();



CREATE OR REPLACE TRIGGER "reports_retention" BEFORE DELETE ON "public"."reports" FOR EACH ROW EXECUTE FUNCTION "public"."enforce_report_retention"();



CREATE OR REPLACE TRIGGER "rule_review_events_no_update" BEFORE UPDATE ON "public"."rule_review_events" FOR EACH ROW EXECUTE FUNCTION "public"."policy_rules_no_update"();



CREATE OR REPLACE TRIGGER "set_timestamp_agents" BEFORE UPDATE ON "public"."agents" FOR EACH ROW EXECUTE FUNCTION "public"."set_timestamp"();



CREATE OR REPLACE TRIGGER "set_timestamp_policies" BEFORE UPDATE ON "public"."policies" FOR EACH ROW EXECUTE FUNCTION "public"."set_timestamp"();



CREATE OR REPLACE TRIGGER "set_timestamp_reports" BEFORE UPDATE ON "public"."reports" FOR EACH ROW EXECUTE FUNCTION "public"."set_timestamp"();



CREATE OR REPLACE TRIGGER "trg_agent_pages_protect" BEFORE UPDATE ON "public"."agent_pages" FOR EACH ROW EXECUTE FUNCTION "public"."agent_pages_protect_admin_fields"();



ALTER TABLE ONLY "public"."agent_page_views"
    ADD CONSTRAINT "advisor_page_views_page_id_fkey" FOREIGN KEY ("page_id") REFERENCES "public"."agent_pages"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."agent_connect_requests"
    ADD CONSTRAINT "agent_connect_requests_assigned_agent_id_fkey" FOREIGN KEY ("assigned_agent_id") REFERENCES "public"."agents"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."agent_connect_requests"
    ADD CONSTRAINT "agent_connect_requests_pushed_lead_id_fkey" FOREIGN KEY ("pushed_lead_id") REFERENCES "public"."agent_leads"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."agent_connect_requests"
    ADD CONSTRAINT "agent_connect_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."individual_profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."agent_credits"
    ADD CONSTRAINT "agent_credits_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."agent_leads"
    ADD CONSTRAINT "agent_leads_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."agent_leads"
    ADD CONSTRAINT "agent_leads_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."agent_ocr_credits"
    ADD CONSTRAINT "agent_ocr_credits_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."agent_pages"
    ADD CONSTRAINT "agent_pages_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."agent_preferred_plans"
    ADD CONSTRAINT "agent_preferred_plans_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."agents"
    ADD CONSTRAINT "agents_id_fkey" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."agents"
    ADD CONSTRAINT "agents_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."analysis_jobs"
    ADD CONSTRAINT "analysis_jobs_policy_id_fkey1" FOREIGN KEY ("policy_id") REFERENCES "public"."policies"("id");



ALTER TABLE ONLY "public"."analysis_jobs"
    ADD CONSTRAINT "analysis_jobs_triggered_by_agent_id_fkey1" FOREIGN KEY ("triggered_by_agent_id") REFERENCES "public"."agents"("id");



ALTER TABLE ONLY "public"."calculator_reports"
    ADD CONSTRAINT "calculator_reports_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."calculator_reports"
    ADD CONSTRAINT "calculator_reports_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."calculator_reports"
    ADD CONSTRAINT "calculator_reports_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."claim_documents"
    ADD CONSTRAINT "claim_documents_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."claim_documents"
    ADD CONSTRAINT "claim_documents_claim_id_fkey" FOREIGN KEY ("claim_id") REFERENCES "public"."claims"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."claim_documents"
    ADD CONSTRAINT "claim_documents_query_id_fkey" FOREIGN KEY ("query_id") REFERENCES "public"."claim_queries"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."claim_events"
    ADD CONSTRAINT "claim_events_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."claim_events"
    ADD CONSTRAINT "claim_events_claim_id_fkey" FOREIGN KEY ("claim_id") REFERENCES "public"."claims"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."claim_queries"
    ADD CONSTRAINT "claim_queries_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."claim_queries"
    ADD CONSTRAINT "claim_queries_claim_id_fkey" FOREIGN KEY ("claim_id") REFERENCES "public"."claims"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."claims"
    ADD CONSTRAINT "claims_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."claims"
    ADD CONSTRAINT "claims_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."claims"
    ADD CONSTRAINT "claims_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."clients"
    ADD CONSTRAINT "clients_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."clients"
    ADD CONSTRAINT "clients_renewed_from_fkey" FOREIGN KEY ("renewed_from") REFERENCES "public"."clients"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."comparison_reports"
    ADD CONSTRAINT "comparison_reports_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."comparison_reports"
    ADD CONSTRAINT "comparison_reports_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."corp_auth_events"
    ADD CONSTRAINT "corp_auth_events_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "public"."corp_members"("id");



ALTER TABLE ONLY "public"."corp_auth_events"
    ADD CONSTRAINT "corp_auth_events_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."corp_orgs"("id");



ALTER TABLE ONLY "public"."corp_invites"
    ADD CONSTRAINT "corp_invites_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "public"."corp_members"("id");



ALTER TABLE ONLY "public"."corp_invites"
    ADD CONSTRAINT "corp_invites_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."corp_orgs"("id");



ALTER TABLE ONLY "public"."corp_members"
    ADD CONSTRAINT "corp_members_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."corp_orgs"("id");



ALTER TABLE ONLY "public"."corp_roles"
    ADD CONSTRAINT "corp_roles_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."corp_orgs"("id");



ALTER TABLE ONLY "public"."corp_team_members"
    ADD CONSTRAINT "corp_team_members_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "public"."corp_members"("id");



ALTER TABLE ONLY "public"."corp_team_members"
    ADD CONSTRAINT "corp_team_members_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."corp_teams"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."corp_teams"
    ADD CONSTRAINT "corp_teams_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "public"."corp_members"("id");



ALTER TABLE ONLY "public"."corp_teams"
    ADD CONSTRAINT "corp_teams_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."corp_orgs"("id");



ALTER TABLE ONLY "public"."customers"
    ADD CONSTRAINT "customers_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."individual_check_log"
    ADD CONSTRAINT "individual_check_log_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."individual_profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."individual_policies"
    ADD CONSTRAINT "individual_policies_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."individual_profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."individual_profiles"
    ADD CONSTRAINT "individual_profiles_id_fkey" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."invite_codes"
    ADD CONSTRAINT "invite_codes_created_by_admin_id_fkey" FOREIGN KEY ("created_by_admin_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."invite_codes"
    ADD CONSTRAINT "invite_codes_used_by_agent_id_fkey" FOREIGN KEY ("used_by_agent_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."invite_codes"
    ADD CONSTRAINT "invite_codes_used_by_fkey" FOREIGN KEY ("used_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."lead_policies"
    ADD CONSTRAINT "lead_policies_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."lead_policies"
    ADD CONSTRAINT "lead_policies_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "public"."agent_leads"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."lic_due_rows"
    ADD CONSTRAINT "lic_due_rows_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."lic_due_rows"
    ADD CONSTRAINT "lic_due_rows_upload_id_fkey" FOREIGN KEY ("upload_id") REFERENCES "public"."lic_uploads"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."lic_paid_rows"
    ADD CONSTRAINT "lic_paid_rows_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."lic_paid_rows"
    ADD CONSTRAINT "lic_paid_rows_upload_id_fkey" FOREIGN KEY ("upload_id") REFERENCES "public"."lic_uploads"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."lic_uploads"
    ADD CONSTRAINT "lic_uploads_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."policies"
    ADD CONSTRAINT "policies_assigned_agent_id_fkey" FOREIGN KEY ("assigned_agent_id") REFERENCES "public"."agents"("id");



ALTER TABLE ONLY "public"."policies"
    ADD CONSTRAINT "policies_created_by_agent_id_fkey" FOREIGN KEY ("created_by_agent_id") REFERENCES "public"."agents"("id");



ALTER TABLE ONLY "public"."policy_document_parses"
    ADD CONSTRAINT "policy_document_parses_document_id_client_id_fkey" FOREIGN KEY ("document_id", "client_id") REFERENCES "public"."policy_source_documents"("id", "client_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."policy_renewals"
    ADD CONSTRAINT "policy_renewals_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."policy_renewals"
    ADD CONSTRAINT "policy_renewals_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."policy_rule_facts"
    ADD CONSTRAINT "policy_rule_facts_parse_id_client_id_fkey" FOREIGN KEY ("parse_id", "client_id") REFERENCES "public"."policy_document_parses"("id", "client_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."policy_source_documents"
    ADD CONSTRAINT "policy_source_documents_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."product_rule_sets"
    ADD CONSTRAINT "product_rule_sets_supersedes_fkey" FOREIGN KEY ("supersedes") REFERENCES "public"."product_rule_sets"("id");



ALTER TABLE ONLY "public"."public_reports"
    ADD CONSTRAINT "public_reports_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."report_shares"
    ADD CONSTRAINT "report_shares_created_by_agent_id_fkey" FOREIGN KEY ("created_by_agent_id") REFERENCES "public"."agents"("id");



ALTER TABLE ONLY "public"."report_shares"
    ADD CONSTRAINT "report_shares_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "public"."reports"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."report_views"
    ADD CONSTRAINT "report_views_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."reports"
    ADD CONSTRAINT "reports_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "public"."policies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."reports"
    ADD CONSTRAINT "reports_reviewed_by_agent_id_fkey" FOREIGN KEY ("reviewed_by_agent_id") REFERENCES "public"."agents"("id");



ALTER TABLE ONLY "public"."rule_review_events"
    ADD CONSTRAINT "rule_review_events_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."rule_review_events"
    ADD CONSTRAINT "rule_review_events_product_rule_set_id_fkey" FOREIGN KEY ("product_rule_set_id") REFERENCES "public"."product_rule_sets"("id");



ALTER TABLE ONLY "public"."saved_comparisons"
    ADD CONSTRAINT "saved_comparisons_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."team_access_log"
    ADD CONSTRAINT "team_access_log_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."team_access_log"
    ADD CONSTRAINT "team_access_log_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."team_access_log"
    ADD CONSTRAINT "team_access_log_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."team_invites"
    ADD CONSTRAINT "team_invites_accepted_by_fkey" FOREIGN KEY ("accepted_by") REFERENCES "public"."agents"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."team_invites"
    ADD CONSTRAINT "team_invites_invited_by_fkey" FOREIGN KEY ("invited_by") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."team_invites"
    ADD CONSTRAINT "team_invites_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."team_requests"
    ADD CONSTRAINT "team_requests_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."team_requests"
    ADD CONSTRAINT "team_requests_handled_by_fkey" FOREIGN KEY ("handled_by") REFERENCES "public"."agents"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."team_requests"
    ADD CONSTRAINT "team_requests_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."teams"
    ADD CONSTRAINT "teams_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "public"."agents"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."wa_allowlist"
    ADD CONSTRAINT "wa_allowlist_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."wa_conversation"
    ADD CONSTRAINT "wa_conversation_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."wa_job"
    ADD CONSTRAINT "wa_job_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."wa_message"
    ADD CONSTRAINT "wa_message_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."whatsapp_link"
    ADD CONSTRAINT "whatsapp_link_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



CREATE POLICY "Admins can create invite codes" ON "public"."invite_codes" FOR INSERT WITH CHECK ((("created_by_admin_id" = "auth"."uid"()) AND ("auth"."uid"() IN ( SELECT "users"."id"
   FROM "auth"."users"
  WHERE (("users"."raw_user_meta_data" ->> 'role'::"text") = ANY (ARRAY['admin'::"text", 'manager'::"text"]))))));



CREATE POLICY "Admins can read leads" ON "public"."marketing_leads" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."agents"
  WHERE (("agents"."id" = "auth"."uid"()) AND ("agents"."is_admin" = true)))));



CREATE POLICY "Admins can update own invite codes" ON "public"."invite_codes" FOR UPDATE USING ((("created_by_admin_id" = "auth"."uid"()) OR ("auth"."uid"() IN ( SELECT "users"."id"
   FROM "auth"."users"
  WHERE (("users"."raw_user_meta_data" ->> 'role'::"text") = 'admin'::"text")))));



CREATE POLICY "Admins can view own invite codes" ON "public"."invite_codes" FOR SELECT USING ((("created_by_admin_id" = "auth"."uid"()) OR ("auth"."uid"() IN ( SELECT "users"."id"
   FROM "auth"."users"
  WHERE (("users"."raw_user_meta_data" ->> 'role'::"text") = 'admin'::"text")))));



CREATE POLICY "Agent: manage own reports" ON "public"."public_reports" USING (("auth"."uid"() = "agent_id"));



CREATE POLICY "Agent: own agent_leads" ON "public"."agent_leads" USING (("auth"."uid"() = "agent_id"));



CREATE POLICY "Agent: own batches" ON "public"."batch_uploads" USING (("auth"."uid"() = "agent_id"));



CREATE POLICY "Agent: own calc reports" ON "public"."calculator_reports" FOR SELECT USING (("auth"."uid"() = "agent_id"));



CREATE POLICY "Agent: own clients" ON "public"."clients" USING (("auth"."uid"() = "agent_id"));



CREATE POLICY "Agent: own comparison reports" ON "public"."comparison_reports" FOR SELECT USING (("auth"."uid"() = "agent_id"));



CREATE POLICY "Agent: own customers" ON "public"."customers" USING (("auth"."uid"() = "agent_id"));



CREATE POLICY "Agent: own empanelments" ON "public"."empanelments" USING (("auth"."uid"() = "agent_id"));



CREATE POLICY "Agent: own lead_policies" ON "public"."lead_policies" USING (("auth"."uid"() = "agent_id"));



CREATE POLICY "Agent: own notifications" ON "public"."notifications" USING (("auth"."uid"() = "agent_id"));



CREATE POLICY "Agent: own summaries" ON "public"."agent_summaries" USING (("auth"."uid"() = "agent_id"));



CREATE POLICY "Agent: update own calc reports" ON "public"."calculator_reports" FOR UPDATE USING (("auth"."uid"() = "agent_id"));



CREATE POLICY "Agents can insert comparisons" ON "public"."saved_comparisons" FOR INSERT WITH CHECK ((("auth"."uid"() = "agent_id") OR ("agent_id" IS NULL)));



CREATE POLICY "Agents can insert their own shares" ON "public"."report_shares" FOR INSERT WITH CHECK (("auth"."uid"() = "created_by_agent_id"));



CREATE POLICY "Agents can read own credits" ON "public"."agent_credits" FOR SELECT TO "authenticated" USING (("agent_id" = "auth"."uid"()));



CREATE POLICY "Agents can update their own comparisons" ON "public"."saved_comparisons" FOR UPDATE USING (("auth"."uid"() = "agent_id"));



CREATE POLICY "Agents can update their own shares" ON "public"."report_shares" FOR UPDATE USING (("auth"."uid"() = "created_by_agent_id"));



CREATE POLICY "Agents view self" ON "public"."agents" FOR SELECT USING (("auth"."uid"() = "id"));



CREATE POLICY "Allow public insert" ON "public"."marketing_leads" FOR INSERT TO "authenticated", "anon" WITH CHECK (true);



CREATE POLICY "Catalog: agents read active" ON "public"."policy_catalog" FOR SELECT TO "authenticated" USING (("is_active" = true));



CREATE POLICY "Public can read active comparisons by share_token" ON "public"."saved_comparisons" FOR SELECT USING (("is_active" = true));



CREATE POLICY "Public can read active report shares" ON "public"."report_shares" FOR SELECT USING (("revoked_at" IS NULL));



CREATE POLICY "Public can validate invite codes" ON "public"."invite_codes" FOR SELECT USING (true);



CREATE POLICY "Service role all access" ON "public"."marketing_leads" TO "service_role" USING (true) WITH CHECK (true);



CREATE POLICY "System can mark invite codes as used" ON "public"."invite_codes" FOR UPDATE USING (true);



ALTER TABLE "public"."access_audit_log" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."agent_connect_requests" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."agent_credits" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."agent_leads" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."agent_ocr_credits" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "agent_ocr_credits_select_own" ON "public"."agent_ocr_credits" FOR SELECT USING (("auth"."uid"() = "agent_id"));



ALTER TABLE "public"."agent_page_views" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."agent_pages" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."agent_preferred_plans" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."agent_summaries" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."agents" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "agents_edit_own_page" ON "public"."agent_pages" FOR UPDATE TO "authenticated" USING (("agent_id" = "auth"."uid"())) WITH CHECK (("agent_id" = "auth"."uid"()));



CREATE POLICY "agents_own_claim_documents" ON "public"."claim_documents" TO "authenticated" USING (("agent_id" = "auth"."uid"())) WITH CHECK (("agent_id" = "auth"."uid"()));



CREATE POLICY "agents_own_claim_events" ON "public"."claim_events" TO "authenticated" USING (("agent_id" = "auth"."uid"())) WITH CHECK (("agent_id" = "auth"."uid"()));



CREATE POLICY "agents_own_claim_queries" ON "public"."claim_queries" TO "authenticated" USING (("agent_id" = "auth"."uid"())) WITH CHECK (("agent_id" = "auth"."uid"()));



CREATE POLICY "agents_own_claims" ON "public"."claims" TO "authenticated" USING (("agent_id" = "auth"."uid"())) WITH CHECK (("agent_id" = "auth"."uid"()));



CREATE POLICY "agents_own_notifications" ON "public"."notifications" USING (("agent_id" = "auth"."uid"()));



CREATE POLICY "agents_own_page_views" ON "public"."agent_page_views" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."agent_pages" "p"
  WHERE (("p"."id" = "agent_page_views"."page_id") AND ("p"."agent_id" = "auth"."uid"())))));



CREATE POLICY "agents_own_policy_renewals" ON "public"."policy_renewals" TO "authenticated" USING ((("agent_id" = "auth"."uid"()) AND (EXISTS ( SELECT 1
   FROM "public"."clients" "c"
  WHERE (("c"."id" = "policy_renewals"."client_id") AND ("c"."agent_id" = "auth"."uid"())))))) WITH CHECK ((("agent_id" = "auth"."uid"()) AND (EXISTS ( SELECT 1
   FROM "public"."clients" "c"
  WHERE (("c"."id" = "policy_renewals"."client_id") AND ("c"."agent_id" = "auth"."uid"()))))));



CREATE POLICY "agents_own_preferred_plans" ON "public"."agent_preferred_plans" USING (("auth"."uid"() = "agent_id")) WITH CHECK (("auth"."uid"() = "agent_id"));



CREATE POLICY "agents_own_public_reports" ON "public"."public_reports" USING (("agent_id" = "auth"."uid"()));



CREATE POLICY "agents_read_own_page" ON "public"."agent_pages" FOR SELECT TO "authenticated" USING (("agent_id" = "auth"."uid"()));



CREATE POLICY "agents_read_own_team_request" ON "public"."team_requests" FOR SELECT TO "authenticated" USING (("agent_id" = "auth"."uid"()));



CREATE POLICY "agents_read_policy" ON "public"."agents" FOR SELECT USING ((("id" = "auth"."uid"()) OR ("public"."get_my_role"() = ANY (ARRAY['manager'::"text", 'admin'::"text"]))));



CREATE POLICY "agents_update_own_profile" ON "public"."agents" FOR UPDATE TO "authenticated" USING (("id" = "auth"."uid"())) WITH CHECK (("id" = "auth"."uid"()));



CREATE POLICY "agents_write_policy" ON "public"."agents" USING (("public"."get_my_role"() = 'admin'::"text"));



ALTER TABLE "public"."analysis_jobs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."batch_uploads" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."calculator_reports" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."claim_documents" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."claim_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."claim_queries" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."claims" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."clients" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."comparison_reports" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."corp_auth_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."corp_book" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."corp_book_versions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."corp_doc_text" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."corp_feedback" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."corp_files" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."corp_invites" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."corp_members" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."corp_orgs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."corp_reminders_sent" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."corp_roles" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."corp_team_members" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."corp_teams" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."corp_users" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."customers" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."empanelments" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."gemini_usage_log" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."grievance_requests" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."individual_check_log" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."individual_policies" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."individual_profiles" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "individuals_own_connect_requests" ON "public"."agent_connect_requests" USING (("user_id" = "auth"."uid"()));



CREATE POLICY "individuals_read_own_policies" ON "public"."individual_policies" FOR SELECT TO "authenticated" USING (("user_id" = "auth"."uid"()));



CREATE POLICY "individuals_read_own_profile" ON "public"."individual_profiles" FOR SELECT USING (("id" = "auth"."uid"()));



ALTER TABLE "public"."invite_codes" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."lead_policies" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."lic_due_rows" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."lic_paid_rows" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."lic_uploads" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."marketing_leads" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "member_reads_own_access_log" ON "public"."team_access_log" FOR SELECT TO "authenticated" USING ((("member_id" = "auth"."uid"()) OR ("owner_id" = "auth"."uid"())));



CREATE POLICY "members_read_own_team" ON "public"."teams" FOR SELECT TO "authenticated" USING ((("owner_id" = "auth"."uid"()) OR ("id" = ( SELECT "agents"."team_id"
   FROM "public"."agents"
  WHERE ("agents"."id" = "auth"."uid"())))));



CREATE POLICY "no_direct_client_access" ON "public"."team_invites" USING (false);



ALTER TABLE "public"."notifications" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."payment_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."payment_orders" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."pending_uploads" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."policies" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "policies_read_policy" ON "public"."policies" FOR SELECT USING ((("assigned_agent_id" = "auth"."uid"()) OR ("created_by_agent_id" = "auth"."uid"()) OR ("public"."get_my_role"() = ANY (ARRAY['manager'::"text", 'admin'::"text"]))));



CREATE POLICY "policies_write_policy" ON "public"."policies" USING ((("public"."get_my_role"() = ANY (ARRAY['manager'::"text", 'admin'::"text"])) OR ("assigned_agent_id" = "auth"."uid"()) OR ("created_by_agent_id" = "auth"."uid"())));



ALTER TABLE "public"."policy_catalog" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."policy_document_parses" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."policy_renewals" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."policy_rule_facts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."policy_source_documents" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."product_rule_sets" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "public_read_live_advisor_pages" ON "public"."agent_pages" FOR SELECT TO "authenticated", "anon" USING (("enabled" AND "published"));



ALTER TABLE "public"."public_reports" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."report_shares" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."report_views" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."reports" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "reports_read_policy" ON "public"."reports" FOR SELECT USING (((EXISTS ( SELECT 1
   FROM "public"."policies" "p"
  WHERE (("p"."id" = "reports"."policy_id") AND (("p"."assigned_agent_id" = "auth"."uid"()) OR ("p"."created_by_agent_id" = "auth"."uid"()))))) OR ("reviewed_by_agent_id" = "auth"."uid"()) OR ("public"."get_my_role"() = ANY (ARRAY['manager'::"text", 'admin'::"text"]))));



CREATE POLICY "reports_write_policy" ON "public"."reports" USING ((("public"."get_my_role"() = 'admin'::"text") OR (EXISTS ( SELECT 1
   FROM "public"."policies" "p"
  WHERE (("p"."id" = "reports"."policy_id") AND (("p"."assigned_agent_id" = "auth"."uid"()) OR ("p"."created_by_agent_id" = "auth"."uid"())))))));



ALTER TABLE "public"."reserved_slugs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."rule_review_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."saved_comparisons" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."team_access_log" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."team_invites" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."team_requests" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."teams" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."wa_allowlist" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."wa_conversation" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."wa_job" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."wa_message" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."whatsapp_link" ENABLE ROW LEVEL SECURITY;


GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";



GRANT ALL ON FUNCTION "public"."agent_pages_protect_admin_fields"() TO "anon";
GRANT ALL ON FUNCTION "public"."agent_pages_protect_admin_fields"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."agent_pages_protect_admin_fields"() TO "service_role";



GRANT ALL ON FUNCTION "public"."archive_old_reports_func"() TO "anon";
GRANT ALL ON FUNCTION "public"."archive_old_reports_func"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."archive_old_reports_func"() TO "service_role";



GRANT ALL ON FUNCTION "public"."auth_agent_role"() TO "anon";
GRANT ALL ON FUNCTION "public"."auth_agent_role"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."auth_agent_role"() TO "service_role";



GRANT ALL ON FUNCTION "public"."block_report_delete"() TO "anon";
GRANT ALL ON FUNCTION "public"."block_report_delete"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."block_report_delete"() TO "service_role";



GRANT ALL ON FUNCTION "public"."enforce_report_retention"() TO "anon";
GRANT ALL ON FUNCTION "public"."enforce_report_retention"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."enforce_report_retention"() TO "service_role";



GRANT ALL ON FUNCTION "public"."get_my_role"() TO "anon";
GRANT ALL ON FUNCTION "public"."get_my_role"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_my_role"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."policy_renewals_touch"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."policy_renewals_touch"() TO "service_role";



GRANT ALL ON FUNCTION "public"."policy_rules_no_update"() TO "anon";
GRANT ALL ON FUNCTION "public"."policy_rules_no_update"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."policy_rules_no_update"() TO "service_role";



GRANT ALL ON FUNCTION "public"."prevent_report_deletion"() TO "anon";
GRANT ALL ON FUNCTION "public"."prevent_report_deletion"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."prevent_report_deletion"() TO "service_role";



GRANT ALL ON FUNCTION "public"."rls_auto_enable"() TO "anon";
GRANT ALL ON FUNCTION "public"."rls_auto_enable"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."rls_auto_enable"() TO "service_role";



GRANT ALL ON FUNCTION "public"."set_timestamp"() TO "anon";
GRANT ALL ON FUNCTION "public"."set_timestamp"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_timestamp"() TO "service_role";



GRANT ALL ON FUNCTION "public"."slug_is_reserved"("s" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."slug_is_reserved"("s" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."slug_is_reserved"("s" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."update_agent_policies_updated_at"() TO "anon";
GRANT ALL ON FUNCTION "public"."update_agent_policies_updated_at"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_agent_policies_updated_at"() TO "service_role";



GRANT ALL ON FUNCTION "public"."update_agent_preferences_updated_at"() TO "anon";
GRANT ALL ON FUNCTION "public"."update_agent_preferences_updated_at"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_agent_preferences_updated_at"() TO "service_role";



GRANT ALL ON FUNCTION "public"."update_leads_updated_at"() TO "anon";
GRANT ALL ON FUNCTION "public"."update_leads_updated_at"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_leads_updated_at"() TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."access_audit_log" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."access_audit_log" TO "authenticated";
GRANT ALL ON TABLE "public"."access_audit_log" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."agent_connect_requests" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."agent_connect_requests" TO "authenticated";
GRANT ALL ON TABLE "public"."agent_connect_requests" TO "service_role";



GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE "public"."agent_credits" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE "public"."agent_credits" TO "authenticated";
GRANT ALL ON TABLE "public"."agent_credits" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."agent_leads" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."agent_leads" TO "authenticated";
GRANT ALL ON TABLE "public"."agent_leads" TO "service_role";



GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE "public"."agent_ocr_credits" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE "public"."agent_ocr_credits" TO "authenticated";
GRANT ALL ON TABLE "public"."agent_ocr_credits" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."agent_page_views" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."agent_page_views" TO "authenticated";
GRANT ALL ON TABLE "public"."agent_page_views" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."agent_pages" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."agent_pages" TO "authenticated";
GRANT ALL ON TABLE "public"."agent_pages" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."agent_preferred_plans" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."agent_preferred_plans" TO "authenticated";
GRANT ALL ON TABLE "public"."agent_preferred_plans" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."agent_summaries" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."agent_summaries" TO "authenticated";
GRANT ALL ON TABLE "public"."agent_summaries" TO "service_role";



GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE "public"."agents" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE "public"."agents" TO "authenticated";
GRANT ALL ON TABLE "public"."agents" TO "service_role";



GRANT UPDATE("name") ON TABLE "public"."agents" TO "authenticated";



GRANT UPDATE("location") ON TABLE "public"."agents" TO "authenticated";



GRANT UPDATE("full_name") ON TABLE "public"."agents" TO "authenticated";



GRANT UPDATE("phone") ON TABLE "public"."agents" TO "authenticated";



GRANT UPDATE("city") ON TABLE "public"."agents" TO "authenticated";



GRANT UPDATE("partnered_companies") ON TABLE "public"."agents" TO "authenticated";



GRANT UPDATE("firm_name") ON TABLE "public"."agents" TO "authenticated";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."analysis_jobs" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."analysis_jobs" TO "authenticated";
GRANT ALL ON TABLE "public"."analysis_jobs" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."batch_uploads" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."batch_uploads" TO "authenticated";
GRANT ALL ON TABLE "public"."batch_uploads" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."calculator_reports" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."calculator_reports" TO "authenticated";
GRANT ALL ON TABLE "public"."calculator_reports" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."claim_documents" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."claim_documents" TO "authenticated";
GRANT ALL ON TABLE "public"."claim_documents" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."claim_events" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."claim_events" TO "authenticated";
GRANT ALL ON TABLE "public"."claim_events" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."claim_queries" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."claim_queries" TO "authenticated";
GRANT ALL ON TABLE "public"."claim_queries" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."claims" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."claims" TO "authenticated";
GRANT ALL ON TABLE "public"."claims" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."clients" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."clients" TO "authenticated";
GRANT ALL ON TABLE "public"."clients" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."comparison_reports" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."comparison_reports" TO "authenticated";
GRANT ALL ON TABLE "public"."comparison_reports" TO "service_role";



GRANT ALL ON TABLE "public"."corp_auth_events" TO "anon";
GRANT ALL ON TABLE "public"."corp_auth_events" TO "authenticated";
GRANT ALL ON TABLE "public"."corp_auth_events" TO "service_role";



GRANT ALL ON SEQUENCE "public"."corp_auth_events_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."corp_auth_events_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."corp_auth_events_id_seq" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."corp_book" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."corp_book" TO "authenticated";
GRANT ALL ON TABLE "public"."corp_book" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."corp_book_versions" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."corp_book_versions" TO "authenticated";
GRANT ALL ON TABLE "public"."corp_book_versions" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."corp_doc_text" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."corp_doc_text" TO "authenticated";
GRANT ALL ON TABLE "public"."corp_doc_text" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."corp_feedback" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."corp_feedback" TO "authenticated";
GRANT ALL ON TABLE "public"."corp_feedback" TO "service_role";



GRANT ALL ON SEQUENCE "public"."corp_feedback_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."corp_feedback_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."corp_feedback_id_seq" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."corp_files" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."corp_files" TO "authenticated";
GRANT ALL ON TABLE "public"."corp_files" TO "service_role";



GRANT ALL ON TABLE "public"."corp_invites" TO "anon";
GRANT ALL ON TABLE "public"."corp_invites" TO "authenticated";
GRANT ALL ON TABLE "public"."corp_invites" TO "service_role";



GRANT ALL ON SEQUENCE "public"."corp_invites_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."corp_invites_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."corp_invites_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."corp_members" TO "anon";
GRANT ALL ON TABLE "public"."corp_members" TO "authenticated";
GRANT ALL ON TABLE "public"."corp_members" TO "service_role";



GRANT ALL ON SEQUENCE "public"."corp_members_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."corp_members_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."corp_members_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."corp_orgs" TO "anon";
GRANT ALL ON TABLE "public"."corp_orgs" TO "authenticated";
GRANT ALL ON TABLE "public"."corp_orgs" TO "service_role";



GRANT ALL ON SEQUENCE "public"."corp_orgs_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."corp_orgs_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."corp_orgs_id_seq" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."corp_reminders_sent" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."corp_reminders_sent" TO "authenticated";
GRANT ALL ON TABLE "public"."corp_reminders_sent" TO "service_role";



GRANT ALL ON TABLE "public"."corp_roles" TO "anon";
GRANT ALL ON TABLE "public"."corp_roles" TO "authenticated";
GRANT ALL ON TABLE "public"."corp_roles" TO "service_role";



GRANT ALL ON TABLE "public"."corp_team_members" TO "anon";
GRANT ALL ON TABLE "public"."corp_team_members" TO "authenticated";
GRANT ALL ON TABLE "public"."corp_team_members" TO "service_role";



GRANT ALL ON TABLE "public"."corp_teams" TO "anon";
GRANT ALL ON TABLE "public"."corp_teams" TO "authenticated";
GRANT ALL ON TABLE "public"."corp_teams" TO "service_role";



GRANT ALL ON SEQUENCE "public"."corp_teams_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."corp_teams_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."corp_teams_id_seq" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."corp_users" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."corp_users" TO "authenticated";
GRANT ALL ON TABLE "public"."corp_users" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."customers" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."customers" TO "authenticated";
GRANT ALL ON TABLE "public"."customers" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."empanelments" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."empanelments" TO "authenticated";
GRANT ALL ON TABLE "public"."empanelments" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."gemini_usage_log" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."gemini_usage_log" TO "authenticated";
GRANT ALL ON TABLE "public"."gemini_usage_log" TO "service_role";



GRANT ALL ON SEQUENCE "public"."gemini_usage_log_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."gemini_usage_log_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."gemini_usage_log_id_seq" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."grievance_requests" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."grievance_requests" TO "authenticated";
GRANT ALL ON TABLE "public"."grievance_requests" TO "service_role";



GRANT ALL ON TABLE "public"."individual_check_log" TO "service_role";



GRANT ALL ON SEQUENCE "public"."individual_check_log_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."individual_check_log_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."individual_check_log_id_seq" TO "service_role";



GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE "public"."individual_policies" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE "public"."individual_policies" TO "authenticated";
GRANT ALL ON TABLE "public"."individual_policies" TO "service_role";



GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE "public"."individual_profiles" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE "public"."individual_profiles" TO "authenticated";
GRANT ALL ON TABLE "public"."individual_profiles" TO "service_role";



GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE "public"."invite_codes" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE "public"."invite_codes" TO "authenticated";
GRANT ALL ON TABLE "public"."invite_codes" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."lead_policies" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."lead_policies" TO "authenticated";
GRANT ALL ON TABLE "public"."lead_policies" TO "service_role";



GRANT ALL ON TABLE "public"."lic_due_rows" TO "service_role";



GRANT ALL ON TABLE "public"."lic_paid_rows" TO "service_role";



GRANT ALL ON TABLE "public"."lic_uploads" TO "service_role";



GRANT ALL ON SEQUENCE "public"."lic_uploads_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."lic_uploads_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."lic_uploads_id_seq" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."marketing_leads" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."marketing_leads" TO "authenticated";
GRANT ALL ON TABLE "public"."marketing_leads" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."notifications" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."notifications" TO "authenticated";
GRANT ALL ON TABLE "public"."notifications" TO "service_role";



GRANT ALL ON TABLE "public"."payment_events" TO "service_role";



GRANT ALL ON TABLE "public"."payment_orders" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."pending_uploads" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."pending_uploads" TO "authenticated";
GRANT ALL ON TABLE "public"."pending_uploads" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."policies" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."policies" TO "authenticated";
GRANT ALL ON TABLE "public"."policies" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."policy_analyses" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."policy_analyses" TO "authenticated";
GRANT ALL ON TABLE "public"."policy_analyses" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."policy_catalog" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."policy_catalog" TO "authenticated";
GRANT ALL ON TABLE "public"."policy_catalog" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."policy_document_parses" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."policy_document_parses" TO "authenticated";
GRANT ALL ON TABLE "public"."policy_document_parses" TO "service_role";



GRANT ALL ON TABLE "public"."policy_renewals" TO "service_role";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."policy_renewals" TO "authenticated";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."policy_rule_facts" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."policy_rule_facts" TO "authenticated";
GRANT ALL ON TABLE "public"."policy_rule_facts" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."policy_source_documents" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."policy_source_documents" TO "authenticated";
GRANT ALL ON TABLE "public"."policy_source_documents" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."product_rule_sets" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."product_rule_sets" TO "authenticated";
GRANT ALL ON TABLE "public"."product_rule_sets" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."public_reports" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."public_reports" TO "authenticated";
GRANT ALL ON TABLE "public"."public_reports" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."report_shares" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."report_shares" TO "authenticated";
GRANT ALL ON TABLE "public"."report_shares" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."report_views" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."report_views" TO "authenticated";
GRANT ALL ON TABLE "public"."report_views" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."reports" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."reports" TO "authenticated";
GRANT ALL ON TABLE "public"."reports" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."reserved_slugs" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."reserved_slugs" TO "authenticated";
GRANT ALL ON TABLE "public"."reserved_slugs" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."rule_review_events" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."rule_review_events" TO "authenticated";
GRANT ALL ON TABLE "public"."rule_review_events" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."saved_comparisons" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."saved_comparisons" TO "authenticated";
GRANT ALL ON TABLE "public"."saved_comparisons" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."team_access_log" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."team_access_log" TO "authenticated";
GRANT ALL ON TABLE "public"."team_access_log" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."team_invites" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."team_invites" TO "authenticated";
GRANT ALL ON TABLE "public"."team_invites" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."team_requests" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."team_requests" TO "authenticated";
GRANT ALL ON TABLE "public"."team_requests" TO "service_role";



GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE "public"."teams" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE "public"."teams" TO "authenticated";
GRANT ALL ON TABLE "public"."teams" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."wa_allowlist" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."wa_allowlist" TO "authenticated";
GRANT ALL ON TABLE "public"."wa_allowlist" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."wa_conversation" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."wa_conversation" TO "authenticated";
GRANT ALL ON TABLE "public"."wa_conversation" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."wa_job" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."wa_job" TO "authenticated";
GRANT ALL ON TABLE "public"."wa_job" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."wa_message" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."wa_message" TO "authenticated";
GRANT ALL ON TABLE "public"."wa_message" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."whatsapp_link" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."whatsapp_link" TO "authenticated";
GRANT ALL ON TABLE "public"."whatsapp_link" TO "service_role";



ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";







