ALTER TABLE saradha_private.mobile_changes ADD COLUMN phone_verified_at timestamptz;
-- The SF2027 prefix is a business identifier, not the current calendar year.
ALTER TABLE public.profiles ADD COLUMN customer_password_ready boolean NOT NULL DEFAULT false;
-- Refuse conflicting staff identifiers rather than silently changing another account.
UPDATE public.profiles SET username='sf2027'||customer_id::text,session_version=session_version+1
 WHERE role='user' AND deleted_at IS NULL;
DELETE FROM saradha_private.sessions WHERE user_id IN (SELECT id FROM public.profiles WHERE role='user');
DELETE FROM saradha_private.otp_challenges;
CREATE OR REPLACE FUNCTION saradha_private.current_profile()
RETURNS TABLE(id bigint, role text, customer_id bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT p.id,p.role,p.customer_id FROM public.profiles p
 LEFT JOIN public.customers c ON c.id=p.customer_id
 WHERE p.active AND NOT p.must_change_password AND p.deleted_at IS NULL
   AND (p.role<>'user' OR (p.customer_password_ready AND c.deleted_at IS NULL))
   AND p.auth_user_id::text=COALESCE(NULLIF(current_setting('request.jwt.claim.sub',true),''),
     NULLIF(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')
$$;
