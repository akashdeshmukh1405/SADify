BEGIN;

CREATE TABLE IF NOT EXISTS public.shared_playlists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 1000),
  language text NOT NULL DEFAULT 'Mixed' CHECK (language IN ('Hindi','Marathi','Gujarati','English','Punjabi','Mixed','Other')),
  category text NOT NULL DEFAULT 'Mixed' CHECK (category IN ('General','Motivational','Romantic','Sad','DJ / Dance','Party','Lo-Fi','Devotional','Chill','Mixed')),
  cover_song_id uuid REFERENCES public.songs(id) ON DELETE SET NULL,
  revision integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.shared_playlist_songs (
  playlist_id uuid NOT NULL REFERENCES public.shared_playlists(id) ON DELETE CASCADE,
  song_id uuid NOT NULL REFERENCES public.songs(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position >= 0),
  PRIMARY KEY (playlist_id, song_id)
);
CREATE INDEX IF NOT EXISTS sadify_shared_song ON public.shared_playlist_songs(song_id);
CREATE INDEX IF NOT EXISTS sadify_shared_cover_song ON public.shared_playlists(cover_song_id);

ALTER TABLE public.shared_playlists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shared_playlist_songs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shared_playlists, public.shared_playlist_songs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.shared_playlists TO authenticated;
GRANT UPDATE (name, description, language, category, cover_song_id) ON public.shared_playlists TO authenticated;
GRANT SELECT ON public.shared_playlist_songs TO authenticated;

DROP POLICY IF EXISTS shared_read ON public.shared_playlists;
CREATE POLICY shared_read ON public.shared_playlists FOR SELECT TO authenticated USING (public.is_active_user());
DROP POLICY IF EXISTS shared_insert ON public.shared_playlists;
CREATE POLICY shared_insert ON public.shared_playlists FOR INSERT TO authenticated WITH CHECK (public.is_active_admin() AND revision = 0);
DROP POLICY IF EXISTS shared_update ON public.shared_playlists;
CREATE POLICY shared_update ON public.shared_playlists FOR UPDATE TO authenticated USING (public.is_active_admin()) WITH CHECK (public.is_active_admin());
DROP POLICY IF EXISTS shared_delete ON public.shared_playlists;
CREATE POLICY shared_delete ON public.shared_playlists FOR DELETE TO authenticated USING (public.is_active_admin());
DROP POLICY IF EXISTS shared_tracks_read ON public.shared_playlist_songs;
CREATE POLICY shared_tracks_read ON public.shared_playlist_songs FOR SELECT TO authenticated USING (public.is_active_user());

CREATE OR REPLACE FUNCTION public.sadify_list_shared_playlists()
RETURNS TABLE (id uuid, name text, description text, language text, category text, cover_song_id uuid, revision integer, song_ids uuid[])
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $fn$
  SELECT p.id, p.name, p.description, p.language, p.category, p.cover_song_id, p.revision,
    ARRAY(SELECT m.song_id FROM public.shared_playlist_songs m
          WHERE m.playlist_id = p.id ORDER BY m.position, m.song_id)
  FROM public.shared_playlists p
  ORDER BY lower(p.name), p.id;
$fn$;

-- A null expected revision appends. A revision replaces the ordered membership
-- and rejects stale edits. Both paths serialize on the same playlist row.
CREATE OR REPLACE FUNCTION public.sadify_write_shared_tracks(p_playlist uuid, p_songs uuid[], p_revision integer DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE current_revision integer;
DECLARE offset_position integer := 0;
BEGIN
  IF NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'An active administrator is required' USING ERRCODE = '42501';
  END IF;
  IF coalesce(cardinality(p_songs), 0) > 5000 THEN
    RAISE EXCEPTION 'A playlist can reference at most 5000 songs' USING ERRCODE = '22023';
  END IF;

  SELECT p.revision INTO current_revision FROM public.shared_playlists p WHERE p.id = p_playlist FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shared playlist no longer exists' USING ERRCODE = 'P0002';
  END IF;
  IF p_revision IS NOT NULL AND p_revision <> current_revision THEN
    RAISE EXCEPTION 'Playlist changed. Reopen it before saving your edits.' USING ERRCODE = '40001';
  END IF;
  IF p_revision IS NOT NULL THEN
    DELETE FROM public.shared_playlist_songs WHERE playlist_id = p_playlist;
  ELSE
    SELECT coalesce(max(position) + 1, 0) INTO offset_position FROM public.shared_playlist_songs WHERE playlist_id = p_playlist;
  END IF;
  INSERT INTO public.shared_playlist_songs (playlist_id, song_id, position)
  SELECT p_playlist, input.song_id, offset_position + (row_number() OVER (ORDER BY min(input.ordinality)))::integer - 1
    FROM unnest(p_songs) WITH ORDINALITY AS input(song_id, ordinality)
    JOIN public.songs s ON s.id = input.song_id
    GROUP BY input.song_id
    ORDER BY min(input.ordinality)
  ON CONFLICT (playlist_id, song_id) DO NOTHING;

  IF FOUND OR p_revision IS NOT NULL THEN
    UPDATE public.shared_playlists SET revision = revision + 1 WHERE id = p_playlist;
  END IF;
END;
$fn$;

REVOKE ALL ON FUNCTION public.sadify_list_shared_playlists() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sadify_write_shared_tracks(uuid, uuid[], integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sadify_list_shared_playlists() TO authenticated;
GRANT EXECUTE ON FUNCTION public.sadify_write_shared_tracks(uuid, uuid[], integer) TO authenticated;
COMMIT;
