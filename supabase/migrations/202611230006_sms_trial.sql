ALTER TABLE saradha_private.otp_challenges
 ADD COLUMN otp_provider text NOT NULL DEFAULT 'legacy',
 ADD COLUMN verification_sid text,
 ADD COLUMN verification_service_sid text;
ALTER TABLE saradha_private.mobile_changes
 ADD COLUMN otp_provider text NOT NULL DEFAULT 'legacy',
 ADD COLUMN verification_sid text,
 ADD COLUMN verification_service_sid text;
CREATE TABLE saradha_private.sms_daily_usage(day date PRIMARY KEY, attempts integer NOT NULL CHECK(attempts>0));
REVOKE ALL ON saradha_private.sms_daily_usage FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON saradha_private.sms_daily_usage FROM anon; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON saradha_private.sms_daily_usage FROM authenticated; END IF;
END $$;
