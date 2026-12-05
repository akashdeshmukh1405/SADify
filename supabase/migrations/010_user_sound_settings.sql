-- ============================================================================
-- SADify Migration 010: Per-User Sound Studio Preferences (Optional Cloud Sync)
-- Idempotent migration script (preserves all existing users, songs & analytics)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.user_sound_preferences (
  user_id UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  settings JSONB NOT NULL DEFAULT '{}'::JSONB,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.user_sound_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sound_preferences_owner_select" ON public.user_sound_preferences;
CREATE POLICY "sound_preferences_owner_select"
  ON public.user_sound_preferences
  FOR SELECT
  USING (auth.uid() = user_id AND public.is_active_user());

DROP POLICY IF EXISTS "sound_preferences_owner_upsert" ON public.user_sound_preferences;
CREATE POLICY "sound_preferences_owner_upsert"
  ON public.user_sound_preferences
  FOR INSERT
  WITH CHECK (auth.uid() = user_id AND public.is_active_user());

DROP POLICY IF EXISTS "sound_preferences_owner_update" ON public.user_sound_preferences;
CREATE POLICY "sound_preferences_owner_update"
  ON public.user_sound_preferences
  FOR UPDATE
  USING (auth.uid() = user_id AND public.is_active_user())
  WITH CHECK (auth.uid() = user_id AND public.is_active_user());

DROP POLICY IF EXISTS "sound_preferences_owner_delete" ON public.user_sound_preferences;
CREATE POLICY "sound_preferences_owner_delete"
  ON public.user_sound_preferences
  FOR DELETE
  USING (auth.uid() = user_id AND public.is_active_user());
