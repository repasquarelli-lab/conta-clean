-- 1. Referrals: server-only writes
DROP POLICY IF EXISTS "Users can create own referrals" ON public.referrals;
REVOKE INSERT, UPDATE, DELETE ON public.referrals FROM anon, authenticated;

-- 2. Family shares: server-only writes
DROP POLICY IF EXISTS "Invitee can accept own shares" ON public.family_shares;
DROP POLICY IF EXISTS "Owner manages own shares" ON public.family_shares;
CREATE POLICY "Owner views own shares" ON public.family_shares
  FOR SELECT TO authenticated USING (auth.uid() = owner_id);
REVOKE INSERT, UPDATE, DELETE ON public.family_shares FROM anon, authenticated;

-- 3. 2FA backup codes: server-only
DROP POLICY IF EXISTS "Users can delete their own backup codes" ON public.mfa_backup_codes;
DROP POLICY IF EXISTS "Users can mark their own backup codes used" ON public.mfa_backup_codes;
DROP POLICY IF EXISTS "Users can view their own backup codes" ON public.mfa_backup_codes;
REVOKE ALL ON public.mfa_backup_codes FROM anon, authenticated;

-- 4. Profiles: retention fields are server-managed
CREATE OR REPLACE FUNCTION public.protect_profile_system_fields()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF coalesce(auth.role(), '') IN ('authenticated', 'anon') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.subscription_ended_at := NULL;
      NEW.data_deletion_notified := false;
    ELSE
      NEW.subscription_ended_at := OLD.subscription_ended_at;
      NEW.data_deletion_notified := OLD.data_deletion_notified;
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.protect_profile_system_fields() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS protect_profile_system_fields ON public.profiles;
CREATE TRIGGER protect_profile_system_fields
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_system_fields();

-- 5. Server-side 2FA enforcement with trusted devices
CREATE TABLE public.mfa_trusted_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  token_hash text NOT NULL,
  session_id uuid,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.mfa_trusted_devices TO service_role;
ALTER TABLE public.mfa_trusted_devices ENABLE ROW LEVEL SECURITY;
CREATE INDEX mfa_trusted_devices_user_idx ON public.mfa_trusted_devices (user_id);

CREATE OR REPLACE FUNCTION public.mfa_ok()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
    OR NOT EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = auth.uid() AND f.status = 'verified')
    OR EXISTS (
      SELECT 1 FROM public.mfa_trusted_devices d
      WHERE d.user_id = auth.uid()
        AND d.session_id::text = (auth.jwt() ->> 'session_id')
        AND d.expires_at > now()
    );
$$;

CREATE OR REPLACE FUNCTION public.mfa_trust_device(_token text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' OR length(coalesce(_token, '')) < 32 THEN
    RAISE EXCEPTION 'not allowed';
  END IF;
  DELETE FROM public.mfa_trusted_devices WHERE user_id = auth.uid() AND expires_at <= now();
  INSERT INTO public.mfa_trusted_devices (user_id, token_hash, session_id, expires_at)
  VALUES (auth.uid(), encode(sha256(convert_to(_token, 'UTF8')), 'hex'),
          nullif(auth.jwt() ->> 'session_id', '')::uuid, now() + interval '30 days');
END $$;

CREATE OR REPLACE FUNCTION public.mfa_use_trusted_device(_token text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _sid uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
        _n int;
BEGIN
  IF auth.uid() IS NULL OR _sid IS NULL OR length(coalesce(_token, '')) < 32 THEN
    RETURN false;
  END IF;
  UPDATE public.mfa_trusted_devices SET session_id = _sid
  WHERE user_id = auth.uid()
    AND token_hash = encode(sha256(convert_to(_token, 'UTF8')), 'hex')
    AND expires_at > now();
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n > 0;
END $$;

CREATE OR REPLACE FUNCTION public.mfa_untrust_device(_token text DEFAULT NULL)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM public.mfa_trusted_devices
  WHERE user_id = auth.uid()
    AND (_token IS NULL OR token_hash = encode(sha256(convert_to(_token, 'UTF8')), 'hex'));
$$;

REVOKE EXECUTE ON FUNCTION public.mfa_ok() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.mfa_trust_device(text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.mfa_use_trusted_device(text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.mfa_untrust_device(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mfa_ok() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mfa_trust_device(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mfa_use_trusted_device(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mfa_untrust_device(text) TO authenticated;

CREATE POLICY "Require 2FA when enabled" ON public.entries AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.mfa_ok()));
CREATE POLICY "Require 2FA when enabled" ON public.fixed_bills AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.mfa_ok()));
CREATE POLICY "Require 2FA when enabled" ON public.budget_goals AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.mfa_ok()));
CREATE POLICY "Require 2FA when enabled" ON public.goals AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.mfa_ok()));
CREATE POLICY "Require 2FA when enabled" ON public.credit_cards AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.mfa_ok()));