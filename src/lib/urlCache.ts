import { isAuthOrRlsFailure, requestSessionRevalidation } from './authGuard';
import { isSupabaseConfigured, supabase } from './supabase';

const COVER_TTL_MS = 5 * 60 * 60 * 1000; // 5 hours (signed URLs valid 6 hours)
const AUDIO_TTL_MS = 90 * 60 * 1000; // 90 minutes (signed URLs valid 2 hours)
const EXPIRY_REFRESH_BUFFER_MS = 10 * 60 * 1000; // Refresh if within 10 minutes of expiry

interface CacheEntry {
  url: string;
  expiresAt: number;
}

const audioUrlCache = new Map<string, CacheEntry>();
const coverUrlCache = new Map<string, CacheEntry>();
const inflightAudio = new Map<string, Promise<string | null>>();
const inflightCovers = new Map<string, Promise<string | null>>();

function readValidCache(
  cache: Map<string, CacheEntry>,
  key: string,
  bufferMs = 0
): string | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() + bufferMs >= entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.url;
}

export function getPeekCachedAudioUrl(audioKey: string | null | undefined): string | null {
  if (!audioKey) return null;
  return readValidCache(audioUrlCache, audioKey, EXPIRY_REFRESH_BUFFER_MS);
}

export function getPeekCachedCoverUrl(coverKey: string | null | undefined): string | null {
  if (!coverKey) return null;
  return readValidCache(coverUrlCache, coverKey);
}

export function invalidateAudioUrl(audioKey: string | null | undefined): void {
  if (!audioKey) return;
  audioUrlCache.delete(audioKey);
  inflightAudio.delete(audioKey);
}

export function clearUrlCache(): void {
  audioUrlCache.clear();
  coverUrlCache.clear();
  inflightAudio.clear();
  inflightCovers.clear();
}

export async function getCachedStreamUrl(
  audioKey: string,
  coverKey?: string | null,
  options?: { forceRefresh?: boolean }
): Promise<{ streamUrl: string | null; coverUrl: string | null }> {
  if (!isSupabaseConfigured || !audioKey) {
    return { streamUrl: null, coverUrl: null };
  }

  if (options?.forceRefresh) {
    invalidateAudioUrl(audioKey);
  }

  const cachedAudio = readValidCache(audioUrlCache, audioKey, EXPIRY_REFRESH_BUFFER_MS);
  const cachedCover = coverKey ? readValidCache(coverUrlCache, coverKey) : null;

  if (cachedAudio && (!coverKey || cachedCover)) {
    return { streamUrl: cachedAudio, coverUrl: cachedCover };
  }

  const existingInflight = inflightAudio.get(audioKey);
  if (existingInflight && !coverKey && !options?.forceRefresh) {
    const url = await existingInflight;
    return { streamUrl: url, coverUrl: cachedCover };
  }

  const requestPromise = (async () => {
    const { data, error } = await supabase.functions.invoke('get-stream-url', {
      body: {
        audioKey,
        coverKey: coverKey && !cachedCover ? coverKey : null,
      },
    });

    if (error) {
      if (isAuthOrRlsFailure(error)) {
        requestSessionRevalidation(true);
      }
      const status = (error.context as { status?: number } | undefined)?.status;
      throw new Error(status === 401 || status === 403
        ? 'Audio access could not be verified. Please sign in again or retry.'
        : status === 404 ? 'This audio file is unavailable.' : 'Unable to load the audio stream. Tap to retry.');
    }

    const parsed = data as {
      streamUrl?: string | null;
      coverUrl?: string | null;
      error?: string;
    } | null;

    if (parsed?.error) {
      if (isAuthOrRlsFailure({ message: parsed.error })) {
        requestSessionRevalidation(true);
      }
      throw new Error(parsed.error);
    }

    const now = Date.now();
    if (parsed?.streamUrl) {
      audioUrlCache.set(audioKey, {
        url: parsed.streamUrl,
        expiresAt: now + AUDIO_TTL_MS,
      });
    }

    if (coverKey && parsed?.coverUrl) {
      coverUrlCache.set(coverKey, {
        url: parsed.coverUrl,
        expiresAt: now + COVER_TTL_MS,
      });
    }

    return {
      streamUrl: parsed?.streamUrl ?? null,
      coverUrl:
        (coverKey ? readValidCache(coverUrlCache, coverKey) : null) ?? parsed?.coverUrl ?? null,
    };
  })();

  inflightAudio.set(
    audioKey,
    requestPromise.then((res) => res.streamUrl).catch(() => null)
  );

  try {
    return await requestPromise;
  } finally {
    inflightAudio.delete(audioKey);
  }
}

export async function getCachedCoverUrl(coverKey: string | null | undefined): Promise<string | null> {
  if (!isSupabaseConfigured || !coverKey) return null;

  const cached = readValidCache(coverUrlCache, coverKey);
  if (cached) return cached;

  const inflight = inflightCovers.get(coverKey);
  if (inflight) return inflight;

  const promise = (async () => {
    const { data, error } = await supabase.functions.invoke('get-stream-url', {
      body: { coverKey },
    });
    if (error) return null;

    const parsed = data as { coverUrl?: string | null } | null;
    if (parsed?.coverUrl) {
      coverUrlCache.set(coverKey, {
        url: parsed.coverUrl,
        expiresAt: Date.now() + COVER_TTL_MS,
      });
      return parsed.coverUrl;
    }
    return null;
  })();

  inflightCovers.set(coverKey, promise);
  try {
    return await promise;
  } finally {
    inflightCovers.delete(coverKey);
  }
}

export async function prefetchCoverUrls(
  coverKeys: Array<string | null | undefined>
): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  if (!isSupabaseConfigured) return result;

  const missing: string[] = [];
  for (const raw of coverKeys) {
    const key = raw?.trim();
    if (!key) continue;
    const cached = readValidCache(coverUrlCache, key);
    if (cached) {
      result[key] = cached;
    } else if (!missing.includes(key)) {
      missing.push(key);
    }
  }

  if (missing.length === 0) return result;

  for (let i = 0; i < missing.length; i += 100) {
    const batch = missing.slice(i, i + 100);
    const { data, error } = await supabase.functions.invoke('get-stream-url', {
      body: { coverKeys: batch },
    });

    if (error) continue;
    const parsed = data as { coverUrls?: Record<string, string> } | null;
    const now = Date.now();
    if (parsed?.coverUrls) {
      for (const [k, url] of Object.entries(parsed.coverUrls)) {
        coverUrlCache.set(k, { url, expiresAt: now + COVER_TTL_MS });
        result[k] = url;
      }
    }
  }

  return result;
}
