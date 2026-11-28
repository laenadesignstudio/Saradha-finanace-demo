ALTER TABLE public.customers ADD COLUMN phone_released_at timestamptz, ADD COLUMN cleanup_failed_at timestamptz;
ALTER TABLE public.customers ADD CONSTRAINT customer_retirement_state CHECK (
  phone_released_at IS NULL OR (deleted_at IS NOT NULL AND phone='' AND address='' AND identity_reference=''
    AND phone_released_at>=deleted_at+interval '30 days')
);
CREATE INDEX customers_retirement_due ON public.customers(deleted_at) WHERE deleted_at IS NOT NULL AND phone_released_at IS NULL;
