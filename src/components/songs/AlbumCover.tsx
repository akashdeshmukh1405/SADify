import { Capacitor } from '@capacitor/core';
import { Music2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { peekOfflineCoverUrl, resolveOfflineMediaUrls } from '../../lib/offlineStorage';
import { getCachedCoverUrl, getPeekCachedCoverUrl } from '../../lib/urlCache';
import type { Song } from '../../types';

export interface AlbumCoverProps {
  song: Pick<Song, 'title' | 'cover_url' | 'cover_r2_key' | 'artwork_gradient'> & { id?: string };
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'square';
  className?: string;
  offlineOnly?: boolean;
}

const sizeClass = {
  sm: 'h-11 w-11 rounded-lg',
  md: 'h-14 w-14 rounded-xl',
  lg: 'h-32 w-32 rounded-2xl',
  xl: 'h-64 w-64 rounded-3xl',
  square: 'aspect-square w-full rounded-xl',
};

const tones = [
  'from-[#28493a] to-[#14271e]',
  'from-[#293e4a] to-[#14242c]',
  'from-[#473b30] to-[#231f1b]',
  'from-[#3b3447] to-[#211d2a]',
  'from-[#224750] to-[#16292d]',
];

function coverTone(title: string) {
  let hash = 0;
  for (let i = 0; i < title.length; i++) hash = (hash * 31 + title.charCodeAt(i)) | 0;
  return tones[Math.abs(hash) % tones.length];
}

export function AlbumCover({ song, size = 'sm', className = '', offlineOnly = false }: AlbumCoverProps) {
  const { user, isOfflineSession } = useAuth();
  const owner = user?.id;
  const offline = offlineOnly || isOfflineSession || (typeof navigator !== 'undefined' && !navigator.onLine);
  const identity = [owner, song.id, song.cover_r2_key, song.cover_url, offline].join('|');
  const ref = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(() => typeof IntersectionObserver === 'undefined');
  const [resolved, setResolved] = useState<{ identity: string; url: string } | null>(null);
  const [failedUrl, setFailedUrl] = useState('');
  const immediate = (owner && song.id ? peekOfflineCoverUrl(owner, song.id) : null) ||
    (!offline ? song.cover_url || getPeekCachedCoverUrl(song.cover_r2_key) : null);
  const src = resolved?.identity === identity ? resolved.url : immediate;

  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setInView(true);
        observer.disconnect();
      }
    }, { rootMargin: '120px' });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!inView) return;
    let active = true;
    void (async () => {
      const local = owner && song.id ? await resolveOfflineMediaUrls(owner, song.id) : null;
      const coverUrl = local?.coverUrl;
      if (!active) return;
      if (coverUrl) {
        setResolved({ identity, url: Capacitor.isNativePlatform() ? Capacitor.convertFileSrc(coverUrl) : coverUrl });
      } else if (!offline && !immediate && song.cover_r2_key) {
        const remote = await getCachedCoverUrl(song.cover_r2_key);
        if (active && remote) setResolved({ identity, url: remote });
      }
    })().catch(() => undefined);
    return () => { active = false; };
  }, [inView, owner, song.id, song.cover_r2_key, identity, offline, immediate]);

  return (
    <div ref={ref} className={'relative grid shrink-0 place-items-center overflow-hidden bg-gradient-to-br ' + (song.artwork_gradient ?? coverTone(song.title)) + ' ' + sizeClass[size] + ' ' + className}>
      <Music2 className={size === 'sm' || size === 'md' ? 'h-5 w-5 text-white/50' : 'h-[22%] w-[22%] text-white/45'} aria-hidden />
      {src && failedUrl !== src && <img key={src} src={src} alt="" loading={size === 'xl' ? 'eager' : 'lazy'} decoding="async"
        onError={() => setFailedUrl(src)} className="absolute inset-0 h-full w-full object-cover" />}
    </div>
  );
}
