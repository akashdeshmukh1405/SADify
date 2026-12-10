import { getSongMood, SONG_MOODS } from '../lib/songClassification';
import { ArrowDownToLine, ArrowUpRight, Disc3, Flame, Headphones, Heart, ListMusic, Play } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { AlbumCover } from '../components/songs/AlbumCover';
import { useTrending } from '../components/trending/TrendingAnnouncementProvider';
import { WebApkUpdateCard } from '../components/updates/WebApkUpdateCard';
import { useAuth } from '../context/AuthContext';
import { useDownloads } from '../context/DownloadContext';
import { useLibrary } from '../context/LibraryContext';
import { useNavigation } from '../context/NavigationContext';
import { usePlayer } from '../context/PlayerContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { getTimeGreeting } from '../lib/format';
import { buildHomeCollections, type SongPlayCount } from '../lib/homeCollections';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type { Song } from '../types';

function TrackShelf({ title, songs, onPlay, onBrowse, offlineOnly }: {
  title: string;
  songs: Song[];
  onPlay: (song: Song) => void;
  onBrowse?: () => void;
  offlineOnly: boolean;
}) {
  if (!songs.length) return null;
  return (
    <section aria-label={title} className="shelf">
      <div className="shelf-heading">
        <h2>{title}</h2>
        {onBrowse && <button type="button" onClick={onBrowse} className="shelf-link">See all <ArrowUpRight aria-hidden size={15} /></button>}
      </div>
      <div className="cover-rail">
        {songs.slice(0, 12).map((song) => (
          <button type="button" className="cover-card group" key={song.id} onClick={() => onPlay(song)} aria-label={'Play ' + song.title}>
            <div className="relative">
              <AlbumCover song={song} size="square" offlineOnly={offlineOnly} />
              <span className="cover-play"><Play aria-hidden size={17} fill="currentColor" /></span>
            </div>
            <p className="mt-3 truncate text-sm font-semibold">{song.title}</p>
            {song.artist && <p className="mt-1 truncate text-xs text-text-muted">{song.artist}</p>}
          </button>
        ))}
      </div>
    </section>
  );
}

export function HomeDashboard() {
  const { user } = useAuth();
  const { songs, playlists, recentlyPlayedIds, loading } = useLibrary();
  const { downloads } = useDownloads();
  const { navigate } = useNavigation();
  const { playSong, favoriteIds } = usePlayer();
  const { isOffline } = useNetworkStatus();
  const { trendingSongs, trendingPlaylistId } = useTrending();
  const [ranking, setRanking] = useState<{ owner: string; rows: SongPlayCount[] } | null>(null);

  useEffect(() => {
    if (!user?.id || !isSupabaseConfigured || isOffline) return;
    const owner = user.id;
    const controller = new AbortController();
    void (async () => {
      const { data, error } = await supabase.from('song_play_stats')
        .select('song_id,play_count').gt('play_count', 0).order('play_count', { ascending: false })
        .limit(24).abortSignal(controller.signal);
      if (!error && !controller.signal.aborted) {
        setRanking({ owner, rows: data ?? [] });
      }
    })();
    return () => controller.abort();
  }, [user?.id, isOffline]);

  const localSongs = useMemo(() => downloads
    .filter((record) => record.userId === user?.id)
    .sort((a, b) => b.downloadedAt.localeCompare(a.downloadedAt))
    .map((record) => record.song), [downloads, user?.id]);
  const visibleSongs = isOffline ? localSongs : songs;
  const playStats = !isOffline && ranking?.owner === user?.id ? ranking?.rows : undefined;
  const collection = useMemo(() => buildHomeCollections(visibleSongs, recentlyPlayedIds, favoriteIds, playStats ?? []),
    [visibleSongs, recentlyPlayedIds, favoriteIds, playStats]);
  const ownedPlaylists = playlists.filter((playlist) => playlist.owner_id === user?.id);
  const featured = isOffline ? localSongs : collection.recent.length ? collection.recent : collection.newest;
  const featureSong = featured[0];
  const featureLabel = isOffline ? 'Play downloads' : collection.recent.length ? 'Play recent tracks' : 'Play recently added';
  const displayName = user?.display_name?.trim();
  const browseSongs = () => navigate('AllSongsScreen', { language: null, genre: null });
  const trendingTracks = useMemo(() => {
    if (isOffline || trendingSongs.length === 0) return [];
    const availableIds = new Set(visibleSongs.map((song) => song.id));
    return trendingSongs.filter((song) => availableIds.has(song.id));
  }, [isOffline, trendingSongs, visibleSongs]);

  const shelf = (title: string, tracks: Song[], onBrowse?: () => void) => (
    <TrackShelf key={title} title={title} songs={tracks} onBrowse={onBrowse} offlineOnly={isOffline}
      onPlay={(song) => void playSong(song, tracks)} />
  );

  return (
    <div className="home-page">
      <section className="home-hero">
        <div className="home-hero-copy">
          <h1>{getTimeGreeting()}{displayName ? ', ' + displayName : ''}</h1>
          <p>{isOffline ? 'Listen to the music saved on this device.' : 'Your Music. Your People. Your Vibe.'}</p>
          {featureSong && <button type="button" className="hero-play" onClick={() => void playSong(featureSong, featured)}>
            <Play aria-hidden size={18} fill="currentColor" /> {featureLabel}
          </button>}
        </div>
        <div aria-hidden="true" className="home-hero-visual">
          <div className="home-record"><Disc3 /></div>
          {featureSong?.cover_r2_key || featureSong?.cover_url ? (
            <AlbumCover song={featureSong} size="square" offlineOnly={isOffline} className="home-feature-art" />
          ) : null}
        </div>
      </section>

      <div className="home-shortcuts">
        <button type="button" onClick={browseSongs}><Headphones aria-hidden size={20} /> All Songs</button>
        <button type="button" onClick={() => navigate('FavoritesScreen')}><Heart aria-hidden size={20} /> Favorites</button>
        <button type="button" onClick={() => navigate('PlaylistsScreen')}><ListMusic aria-hidden size={20} /> Playlists</button>
        <button type="button" onClick={() => navigate('DownloadsScreen')}><ArrowDownToLine aria-hidden size={20} /> Downloads</button>
      </div>

      <WebApkUpdateCard placement="home" />

      {!isOffline && trendingTracks.length > 0 && (
        <section aria-label="SADify Trending" className="shelf">
          <div className="shelf-heading">
            <div className="flex items-center gap-2">
              <Flame aria-hidden className="h-5 w-5 text-accent-primary" />
              <h2>SADify Trending</h2>
              <span className="rounded-full bg-accent-primary/15 px-2.5 py-0.5 text-[11px] font-semibold text-accent-primary">
                {trendingTracks.length} {trendingTracks.length === 1 ? 'song' : 'songs'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void playSong(trendingTracks[0], trendingTracks)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-accent-primary px-3.5 text-xs font-bold text-bg-primary transition-opacity hover:opacity-90"
              >
                <Play aria-hidden size={14} fill="currentColor" />
                Play All
              </button>
              <button
                type="button"
                onClick={() => navigate('PlaylistsScreen', { playlistId: trendingPlaylistId })}
                className="shelf-link"
              >
                View Playlist <ArrowUpRight aria-hidden size={15} />
              </button>
            </div>
          </div>
          <div className="cover-rail">
            {trendingTracks.slice(0, 12).map((song) => (
              <button
                type="button"
                className="cover-card group"
                key={song.id}
                onClick={() => void playSong(song, trendingTracks)}
                aria-label={'Play trending ' + song.title}
              >
                <div className="relative">
                  <AlbumCover song={song} size="square" offlineOnly={isOffline} />
                </div>
                <p className="mt-3 truncate text-sm font-semibold">{song.title}</p>
                <p className="mt-1 truncate text-xs text-text-muted">{song.artist}</p>
              </button>
            ))}
          </div>
        </section>
      )}

      {isOffline && shelf('Downloaded Music', localSongs, () => navigate('DownloadsScreen'))}
      {shelf('Recently Played', collection.recent)}
      {!isOffline && shelf('Recently Added', collection.newest, browseSongs)}
      {!isOffline && shelf('Most Played', collection.mostPlayed)}
      {shelf('Your Favorites', collection.favorites, () => navigate('FavoritesScreen'))}

      {ownedPlaylists.length > 0 && (
        <section className="shelf" aria-label="Your Playlists">
          <div className="shelf-heading"><h2>Your Playlists</h2><button type="button" className="shelf-link" onClick={() => navigate('PlaylistsScreen')}>See all <ArrowUpRight aria-hidden size={15} /></button></div>
          <div className="cover-rail">
            {ownedPlaylists.slice(0, 12).map((playlist) => {
              const coverSong = visibleSongs.find((song) => playlist.song_ids.includes(song.id) && (song.cover_r2_key || song.cover_url));
              return <button type="button" className="cover-card" key={playlist.id}
                onClick={() => navigate('PlaylistsScreen', { playlistId: playlist.id })}>
                <AlbumCover song={coverSong ?? { title: playlist.name, cover_r2_key: playlist.cover_r2_key }} size="square" offlineOnly={isOffline} />
                <p className="mt-3 truncate text-sm font-semibold">{playlist.name}</p>
                <p className="mt-1 text-xs text-text-muted">{playlist.song_ids.length} {playlist.song_ids.length === 1 ? 'track' : 'tracks'}</p>
              </button>;
            })}
          </div>
        </section>
      )}

      {shelf('Your Mix', collection.mix)}
      {collection.genreMix && shelf(collection.genreMix.title, collection.genreMix.tracks)}
      {!isOffline && collection.languages.map(({ language, tracks }) => (
        shelf(language === 'Other' ? 'Other Languages' : language === 'Unknown' ? 'Unknown Language' : language + ' Hits', tracks, () => navigate('AllSongsScreen', { language, genre: null }))
      ))}
      {!isOffline && SONG_MOODS.map((mood) => (
        shelf(mood, collection.newest.filter((song) => getSongMood(song) === mood),
          () => navigate('AllSongsScreen', { mood, language: null, genre: null }))
      ))}
      {!isOffline && shelf('Downloaded Music', localSongs, () => navigate('DownloadsScreen'))}

      {visibleSongs.length === 0 && (
        <p className="pb-5 text-sm text-text-muted" role="status">{isOffline ? 'No downloads are available for this account.' : loading ? 'Loading your music...' : 'Your library has no tracks yet.'}</p>
      )}
    </div>
  );
}
