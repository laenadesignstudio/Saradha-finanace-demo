ALTER TABLE public.customers ADD COLUMN deleted_at timestamptz, ADD COLUMN deleted_by bigint REFERENCES public.profiles(id);
ALTER TABLE public.loans ADD COLUMN deleted_at timestamptz, ADD COLUMN deleted_by bigint REFERENCES public.profiles(id);
ALTER TABLE public.profiles ADD COLUMN deleted_at timestamptz, ADD COLUMN deleted_by bigint REFERENCES public.profiles(id);
CREATE INDEX customers_trash ON public.customers(deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX loans_trash ON public.loans(deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX profiles_trash ON public.profiles(deleted_at) WHERE deleted_at IS NOT NULL;

CREATE OR REPLACE FUNCTION saradha_private.current_profile()
RETURNS TABLE(id bigint, role text, customer_id bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
  SELECT p.id,p.role,p.customer_id FROM public.profiles p
  LEFT JOIN public.customers c ON c.id=p.customer_id
  WHERE p.active AND p.deleted_at IS NULL AND (p.role<>'user' OR c.deleted_at IS NULL)
    AND p.auth_user_id::text = COALESCE(NULLIF(current_setting('request.jwt.claim.sub',true),''),
      NULLIF(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')
$$;
CREATE OR REPLACE FUNCTION saradha_private.can_read_customer(target bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
  SELECT EXISTS(SELECT 1 FROM saradha_private.current_profile() p JOIN public.customers c ON c.id=target
    WHERE c.deleted_at IS NULL AND (p.role='admin' OR (p.role='employee' AND c.assigned_employee_id=p.id)
      OR (p.role='user' AND p.customer_id=c.id)))
$$;
DROP POLICY loans_read ON public.loans;
CREATE POLICY loans_read ON public.loans FOR SELECT USING (deleted_at IS NULL AND saradha_private.can_read_customer(customer_id));
DROP POLICY payments_read ON public.payments;
CREATE POLICY payments_read ON public.payments FOR SELECT USING (
  EXISTS(SELECT 1 FROM public.loans l WHERE l.id=payments.loan_id AND l.deleted_at IS NULL AND saradha_private.can_read_customer(l.customer_id))
);
-- Existing installment and allocation policies follow the scoped loans/payments RLS.
