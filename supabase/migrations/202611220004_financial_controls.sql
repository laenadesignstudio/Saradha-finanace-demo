CREATE TABLE saradha_private.mobile_changes (
  token_hash text PRIMARY KEY,
  customer_id bigint NOT NULL UNIQUE REFERENCES public.customers(id),
  admin_id bigint NOT NULL REFERENCES public.profiles(id),
  session_hash text NOT NULL,
  old_phone text NOT NULL,
  new_phone text NOT NULL UNIQUE,
  old_auth_id uuid,
  new_auth_id uuid NOT NULL,
  code_hash text NOT NULL,
  reason varchar(300) NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL DEFAULT now()+interval '5 minutes'
);
CREATE TABLE saradha_private.auth_cleanup (
  auth_user_id uuid PRIMARY KEY,
  retry_after timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0
);
REVOKE ALL ON saradha_private.mobile_changes,saradha_private.auth_cleanup FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON saradha_private.mobile_changes,saradha_private.auth_cleanup FROM anon; END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON saradha_private.mobile_changes,saradha_private.auth_cleanup FROM authenticated; END IF;
END $$;
