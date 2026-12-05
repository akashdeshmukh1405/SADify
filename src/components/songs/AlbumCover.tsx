import { Capacitor } from '@capacitor/core';
import { Music2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { peekOfflineCoverUrl, resolveOfflineMediaUrls } from '../../lib/offlineStorage';
import { getCachedCoverUrl, getPeekCachedCoverUrl } from '../../lib/urlCache';
import type { Song } from '../../types';

export interface AlbumCoverProps {
  song: Pick<Song, 'title' | 'cover_url' | 'cover_r2_key' | 'artwork_gradient'> & { id?: string };
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<AlbumCoverProps['size']>, string> = {
  sm: 'h-11 w-11 rounded-xl',
  md: 'h-14 w-14 rounded-2xl',
  lg: 'h-32 w-32 rounded-2xl',
  xl: 'h-64 w-64 rounded-3xl',
};

const ICON_CLASSES: Record<NonNullable<AlbumCoverProps['size']>, string> = {
  sm: 'h-5 w-5',
  md: 'h-6 w-6',
  lg: 'h-10 w-10',
  xl: 'h-20 w-20',
};

const DETERMINISTIC_GRADIENTS = [
  'from-emerald-500/35 via-teal-500/20 to-bg-surface',
  'from-indigo-500/35 via-sky-500/20 to-bg-surface',
  'from-rose-500/35 via-amber-500/20 to-bg-surface',
  'from-violet-500/35 via-fuchsia-500/20 to-bg-surface',
  'from-cyan-500/35 via-emerald-500/20 to-bg-surface',
];

function pickDeterministicGradient(title: string): string {
  let hash = 0;
  for (let i = 0; i < title.length; i += 1) {
    hash = (hash * 31 + title.charCodeAt(i)) | 0;
  }
  return DETERMINISTIC_GRADIENTS[Math.abs(hash) % DETERMINISTIC_GRADIENTS.length];
}

export function AlbumCover({ song, size = 'sm', className = '' }: AlbumCoverProps) {
  const { user } = useAuth();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(
    () => typeof IntersectionObserver === 'undefined'
  );
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(
    () =>
      (song.id ? peekOfflineCoverUrl(user?.id, song.id) : null) ||
      song.cover_url ||
      getPeekCachedCoverUrl(song.cover_r2_key)
  );
  const [imgLoaded, setImgLoaded] = useState(false);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '120px' }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setImgError(false);

    if (song.id) {
      const offlineCover = peekOfflineCoverUrl(user?.id, song.id);
      if (offlineCover) {
        setResolvedUrl(offlineCover);
        return;
      }
    }

    if (song.cover_url) {
      setResolvedUrl(song.cover_url);
      return;
    }

    const peeked = getPeekCachedCoverUrl(song.cover_r2_key);
    if (peeked) {
      setResolvedUrl(peeked);
      return;
    }

    if (!inView) return;

    let cancelled = false;
    const resolveAsync = async () => {
      if (song.id && user?.id) {
        const local = await resolveOfflineMediaUrls(user.id, song.id);
        if (!cancelled && local.coverUrl) {
          const displayUrl = Capacitor.isNativePlatform()
            ? Capacitor.convertFileSrc(local.coverUrl)
            : local.coverUrl;
          setResolvedUrl(displayUrl);
          return;
        }
      }

      if (!song.cover_r2_key) {
        if (!cancelled) setResolvedUrl(null);
        return;
      }

      const url = await getCachedCoverUrl(song.cover_r2_key);
      if (!cancelled && url) {
        setResolvedUrl(url);
      }
    };

    void resolveAsync();

    return () => {
      cancelled = true;
    };
  }, [song.id, song.cover_url, song.cover_r2_key, inView, user?.id]);

  const gradient = song.artwork_gradient ?? pickDeterministicGradient(song.title);
  const shouldShowImage = Boolean(resolvedUrl) && !imgError;
  const isResolvingUrl = Boolean(song.cover_r2_key) && !resolvedUrl && !imgError;

  return (
    <div
      ref={containerRef}
      className={`relative shrink-0 overflow-hidden border border-white/10 bg-gradient-to-br ${gradient} ${SIZE_CLASSES[size]} ${className}`}
    >
      {/* Fallback icon */}
      <div className="flex h-full w-full items-center justify-center">
        <Music2 className={`text-text-primary/80 ${ICON_CLASSES[size]}`} />
      </div>

      {/* Shimmer skeleton while presigned cover URL or image bytes load */}
      {(isResolvingUrl || (shouldShowImage && !imgLoaded)) && (
        <div
          aria-hidden="true"
          className="absolute inset-0 animate-pulse bg-gradient-to-r from-bg-elevated via-bg-surface to-bg-elevated"
        />
      )}

      {shouldShowImage && (
        <img
          src={resolvedUrl!}
          alt={song.title}
          loading="lazy"
          onLoad={() => setImgLoaded(true)}
          onError={() => setImgError(true)}
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${
            imgLoaded ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}
    </div>
  );
}
