-- Password-only administrator login, requested for this deployment.
-- Preserve identity, active-account, password-change and customer visibility checks.
CREATE OR REPLACE FUNCTION saradha_private.current_profile()
RETURNS TABLE(id bigint, role text, customer_id bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT p.id,p.role,p.customer_id FROM public.profiles p
 LEFT JOIN public.customers c ON c.id=p.customer_id
 WHERE p.active AND NOT p.must_change_password AND p.deleted_at IS NULL
   AND (p.role<>'user' OR c.deleted_at IS NULL)
   AND p.auth_user_id::text=COALESCE(NULLIF(current_setting('request.jwt.claim.sub',true),''),
     NULLIF(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')
$$;
