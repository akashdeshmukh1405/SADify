-- ============================================================================
-- SADify Migration 003: Increase Approved User Limit from 15 to 100
-- Idempotent migration script
-- ============================================================================

-- Replace 15-user trigger with 100-approved-user hard cap trigger
DROP TRIGGER IF EXISTS trg_enforce_max_15_users ON public.users;
DROP TRIGGER IF EXISTS trg_enforce_max_100_users ON public.users;
DROP FUNCTION IF EXISTS public.enforce_max_15_users();

CREATE OR REPLACE FUNCTION public.enforce_max_100_users()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  approved_count INT;
BEGIN
  IF NEW.status = 'approved' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'approved') THEN
    LOCK TABLE public.users IN SHARE ROW EXCLUSIVE MODE;
    SELECT COUNT(*) INTO approved_count
      FROM public.users
     WHERE status = 'approved';

    IF approved_count >= 100 THEN
      RAISE EXCEPTION 'SADify strictly enforces a maximum limit of 100 approved users';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_enforce_max_100_users
  BEFORE INSERT OR UPDATE OF status ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_max_100_users();
