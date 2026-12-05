-- ============================================================================
-- SADify Migration 004: Song Language Tagging & Full-Text Search Update
-- Idempotent migration script
-- ============================================================================

ALTER TABLE public.songs
  ADD COLUMN IF NOT EXISTS language TEXT NOT NULL DEFAULT 'Hindi';

CREATE INDEX IF NOT EXISTS idx_songs_language
  ON public.songs (language);

-- Recreate full-text search index to include song language alongside title, artist & album
DROP INDEX IF EXISTS idx_songs_fts;

CREATE INDEX idx_songs_fts
  ON public.songs
  USING GIN (
    to_tsvector(
      'english',
      COALESCE(title, '') || ' ' ||
      COALESCE(artist, '') || ' ' ||
      COALESCE(album, '') || ' ' ||
      COALESCE(language, '') || ' ' ||
      COALESCE(genre, '')
    )
  );
