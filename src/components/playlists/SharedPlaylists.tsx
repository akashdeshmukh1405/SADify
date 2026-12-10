import { useEffect, useMemo, useRef, useState } from 'react';
import { Disc3, Flame, Music2, Sparkles } from 'lucide-react';
import { ArtworkTile } from '../common/ArtworkTile';
import { SongRow } from '../common/SongRow';
import { useAuth } from '../../context/AuthContext';
import { useDownloads } from '../../context/DownloadContext';
import { useLibrary } from '../../context/LibraryContext';
import { usePlayer } from '../../context/PlayerContext';
import { compressCoverImage } from '../../lib/audioMetadata';
import { formatDuration } from '../../lib/format';
import { getSongLanguage, getSongMood, matchesSongClassification, SONG_MOODS, songSearchText, UPLOAD_LANGUAGES } from '../../lib/songClassification';
import { deleteCatalogueMedia, uploadSharedPlaylistCover } from '../../lib/storageService';
import { deleteSharedPlaylist, filterSharedPlaylists, isCanonicalTrendingPlaylist, listSharedPlaylists, resolveSharedCoverSong, saveSharedPlaylist, sharedCategories, sharedLanguages, sharedPlaylistSongs, writeSharedTracks, type SharedPlaylist, type SharedPlaylistDetails } from '../../lib/sharedPlaylists';
import type { Song } from '../../types';

const control = 'min-h-[44px] min-w-0 max-w-full rounded-xl border border-white/10 bg-bg-primary px-3 text-sm text-text-primary disabled:opacity-40';
const action = control + ' border-emerald-500/40 bg-emerald-500/10 font-semibold text-emerald-200';
const blank: SharedPlaylistDetails = { name: '', description: '', language: 'Mixed', category: 'Mixed', cover_song_id: null, cover_r2_key: null, cover_size_bytes: 0 };
const message = (error: unknown) => error instanceof Error ? error.message : 'The request failed. Try again.';
const categoryLabel = (category: string) => (category === 'DJ / Dance' ? 'DJ/Dance' : category);

function CoverPreview({ blob }: { blob: Blob | null }) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    if (!blob || !image.current) return;
    const url = URL.createObjectURL(blob);
    image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  if (!blob) return null;
  return <img ref={image} alt="Selected playlist cover preview" className="h-14 w-14 shrink-0 rounded-xl object-cover" />;
}

function Classification({ value, onChange, field, filter = false }: {
  value: string; onChange: (value: string) => void; field: 'Language' | 'Category'; filter?: boolean;
}) {
  return (
    <label className="grid min-w-0 gap-1 text-sm">
      <span className="text-xs font-medium text-text-muted">{field}</span>
      <select className={control} value={value} onChange={(e) => onChange(e.target.value)}>
        {filter && <option value="">All {field === 'Language' ? 'languages' : 'categories'}</option>}
        {(field === 'Language' ? sharedLanguages : sharedCategories).map((option) => (
          <option key={option} value={option}>{categoryLabel(option)}</option>
        ))}
      </select>
    </label>
  );
}

export function SharedPlaylists({ manage = false, search, initialSelectedId }: { manage?: boolean; search?: string; initialSelectedId?: string | null }) {
  const { user, isAdmin, isOfflineSession } = useAuth();
  const { songs } = useLibrary();
  const [rows, setRows] = useState<SharedPlaylist[]>([]);
  const [query, setQuery] = useState('');
  const [language, setLanguage] = useState('');
  const [category, setCategory] = useState('');
  const [selected, setSelected] = useState<string | null>(initialSelectedId ?? null);
  const [editing, setEditing] = useState<SharedPlaylist | 'new' | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const catalogue = useMemo(() => new Map(songs.map((song) => [song.id, song])), [songs]);
  const canManage = manage && isAdmin && user?.status === 'approved' && user.is_active && !user.must_change_password && !isOfflineSession;

  useEffect(() => {
    let active = true;
    if (!user?.id || isOfflineSession) { setRows([]); setLoading(false); return; }
    setRows([]);
    setSelected(initialSelectedId ?? null);
    setEditing(null);
    setLoading(true);
    listSharedPlaylists().then(
      (items) => {
        if (!active) return;
        setRows(items);
        if (initialSelectedId && items.some((row) => row.id === initialSelectedId)) {
          setSelected(initialSelectedId);
        }
        setError('');
      },
      (err) => { if (active) setError(message(err)); },
    ).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [user?.id, isOfflineSession, initialSelectedId]);

  const current = rows.find((row) => row.id === selected);
  const matching = filterSharedPlaylists(rows, search ?? query, language, category);
  if (manage && !canManage) return null;
  if (isOfflineSession) return <p className="p-3 text-sm text-text-muted">SADify Playlists are available online. Downloaded tracks remain playable in Downloads.</p>;
  if (!manage && current) {
    return (
      <SharedPlaylistDetail
        key={current.id}
        playlist={current}
        tracks={sharedPlaylistSongs(current, catalogue)}
        cover={resolveSharedCoverSong(current, catalogue)}
        back={() => setSelected(null)}
      />
    );
  }
  async function refresh() { setRows(await listSharedPlaylists()); setError(''); }

  return (
    <section className="min-w-0 space-y-3 rounded-2xl border border-white/10 bg-bg-surface/30 p-3 sm:p-4" aria-label={manage ? 'Manage shared playlists' : 'SADify Playlists'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-accent-primary" />
          <h2 className="text-lg font-bold text-text-primary">{manage ? 'Manage SADify Playlists' : 'SADify Playlists'}</h2>
        </div>
        {canManage && <button className={action} onClick={() => setEditing('new')}>Create shared playlist</button>}
      </div>

      <div className="flex flex-wrap items-end gap-2">
        {search === undefined && (
          <input
            className={control + ' flex-1'}
            aria-label="Search shared playlists"
            placeholder="Search SADify playlists..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        )}
        <Classification field="Language" value={language} onChange={setLanguage} filter />
        <Classification field="Category" value={category} onChange={setCategory} filter />
      </div>

      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}

      {loading ? (
        <p className="text-sm text-text-muted">Loading shared playlists…</p>
      ) : !rows.length && !error ? (
        <div className="rounded-2xl border border-dashed border-white/10 bg-bg-elevated/60 p-6 text-center">
          <Music2 className="mx-auto mb-2 h-6 w-6 text-accent-primary/70" />
          <p className="text-sm font-semibold text-text-primary">No SADify Playlists created yet</p>
          <p className="mt-1 text-xs text-text-muted">
            {canManage
              ? 'Create a curated playlist above or select Create New SADify Playlist while uploading songs.'
              : 'Admin-curated playlists will appear here once added.'}
          </p>
        </div>
      ) : !matching.length && !error ? (
        <div className="rounded-2xl border border-dashed border-white/10 bg-bg-elevated/60 p-5 text-center">
          <p className="text-sm font-medium text-text-primary">No matching shared playlists.</p>
          <p className="mt-1 text-xs text-text-muted">Try adjusting your search query, language, or category filter.</p>
        </div>
      ) : null}

      <ul className="grid gap-2.5 lg:grid-cols-2">
        {matching.map((row) => {
          const tracks = sharedPlaylistSongs(row, catalogue);
          const cover = resolveSharedCoverSong(row, catalogue);
          const totalDuration = tracks.reduce((total, song) => total + song.duration_seconds, 0);
          return (
            <li key={row.id} className="min-w-0 rounded-2xl border border-white/5 bg-bg-elevated p-3 transition-colors hover:border-emerald-500/30">
              <button className="flex w-full min-w-0 items-center gap-3 text-left" onClick={() => canManage ? setEditing(row) : setSelected(row.id)}>
                <ArtworkTile song={cover} size="md" className="shrink-0" />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="truncate text-sm font-bold text-text-primary">{row.name}</strong>
                    {isCanonicalTrendingPlaylist(row) && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent-primary/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-accent-primary">
                        <Flame className="h-3 w-3" />
                        Auto Trending
                      </span>
                    )}
                  </div>
                  {row.description && <p className="line-clamp-1 text-xs text-text-muted">{row.description}</p>}
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-text-muted">
                    <span className="rounded-full bg-accent-primary/15 px-2 py-0.5 font-semibold text-accent-primary">{row.language}</span>
                    <span className="rounded-full bg-bg-primary px-2 py-0.5 text-text-muted">{categoryLabel(row.category)}</span>
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <Disc3 className="h-3 w-3" />
                      {row.song_ids.length} {row.song_ids.length === 1 ? 'song' : 'songs'}
                    </span>
                    {totalDuration > 0 && <span className="tabular-nums">· {formatDuration(totalDuration)}</span>}
                  </div>
                </div>
              </button>
            </li>
          );
        })}
      </ul>

      {canManage && editing && (
        <SharedEditor
          key={editing === 'new' ? 'new' : editing.id}
          playlist={editing === 'new' ? null : editing}
          songs={songs}
          done={async () => { await refresh(); setEditing(null); }}
          close={() => setEditing(null)}
        />
      )}
    </section>
  );
}

function SharedEditor({ playlist, songs, close, done }: { playlist: SharedPlaylist | null; songs: Song[]; close: () => void; done: () => Promise<void> }) {
  const isSystemTrending = isCanonicalTrendingPlaylist(playlist);
  const [id] = useState(() => playlist?.id ?? crypto.randomUUID());
  const [values, setValues] = useState<SharedPlaylistDetails>(() => playlist ? {
    name: playlist.name,
    description: playlist.description,
    language: playlist.language,
    category: playlist.category,
    cover_song_id: playlist.cover_song_id,
    cover_r2_key: playlist.cover_r2_key ?? null,
    cover_size_bytes: playlist.cover_size_bytes ?? 0,
  } : blank);
  const [customCoverBlob, setCustomCoverBlob] = useState<Blob | null>(null);
  const [tracks, setTracks] = useState(playlist?.song_ids ?? []);
  const [query, setQuery] = useState('');
  const [catLang, setCatLang] = useState('');
  const [catMood, setCatMood] = useState('');
  const [checked, setChecked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const map = useMemo(() => new Map(songs.map((song) => [song.id, song])), [songs]);
  const existing = useMemo(() => new Set(tracks), [tracks]);
  const available = useMemo(() => {
    const q = query.trim().toLowerCase();
    return songs.filter((song) =>
      !existing.has(song.id) &&
      (!q || songSearchText(song).includes(q)) &&
      matchesSongClassification(song, catLang || null, catMood || null)
    );
  }, [songs, existing, query, catLang, catMood]);

  const [page, setPage] = useState(0);
  const edit = (partial: Partial<SharedPlaylistDetails>) => setValues((previous) => ({ ...previous, ...partial }));
  const toggle = (songId: string) => setChecked((previous) => previous.includes(songId) ? previous.filter((item) => item !== songId) : [...previous, songId]);
  function move(index: number, by: number) {
    const next = [...tracks];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    setTracks(next);
  }
  async function run(task: () => Promise<void>) {
    setBusy(true); setError('');
    try { await task(); await done(); } catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }

  return (
    <fieldset disabled={busy} className="min-w-0 space-y-3 rounded-2xl border border-emerald-500/30 bg-bg-elevated p-3.5">
      <legend className="px-2 text-sm font-bold text-accent-primary">{playlist ? 'Edit shared playlist' : 'New shared playlist'}</legend>
      {isSystemTrending && (
        <p className="rounded-xl border border-accent-primary/30 bg-accent-primary/10 px-3 py-2 text-xs text-text-primary">
          SADify Trending tracks update automatically based on active trending songs in Admin → Trending Songs. You can customize its description or cover here.
        </p>
      )}
      <label className="grid gap-1 text-sm">
        <span>Name</span>
        <input className={control} value={values.name} disabled={isSystemTrending} maxLength={120} onChange={(e) => edit({ name: e.target.value })} />
      </label>
      <label className="grid gap-1 text-sm">
        <span>Description</span>
        <textarea className={control + ' py-2'} rows={2} value={values.description} maxLength={1000} onChange={(e) => edit({ description: e.target.value })} />
      </label>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Classification field="Language" value={values.language} onChange={(language) => edit({ language })} />
        <Classification field="Category" value={values.category} onChange={(category) => edit({ category })} />
      </div>

      <div className="space-y-2 rounded-xl border border-white/10 bg-bg-primary p-3">
        <p className="text-xs font-semibold text-text-muted">Playlist Cover Image</p>
        <div className="flex flex-wrap items-center gap-3">
          {customCoverBlob ? (
            <CoverPreview blob={customCoverBlob} />
          ) : values.cover_r2_key ? (
            <ArtworkTile song={{ title: values.name || 'Cover', cover_r2_key: values.cover_r2_key }} size="md" className="shrink-0" />
          ) : null}
          <label className={control + ' inline-flex cursor-pointer items-center text-xs'}>
            Upload custom cover
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                try {
                  setCustomCoverBlob(await compressCoverImage(file));
                } catch {
                  setError('Unable to read the selected cover image.');
                }
              }}
            />
          </label>
          {(customCoverBlob || values.cover_r2_key) && (
            <button
              type="button"
              className={control + ' text-xs'}
              onClick={() => {
                setCustomCoverBlob(null);
                edit({ cover_r2_key: null, cover_size_bytes: 0 });
              }}
            >
              Remove custom cover
            </button>
          )}
        </div>
        <label className="grid gap-1 text-xs">
          <span className="text-text-muted">Or select cover artwork from track</span>
          <select className={control} value={values.cover_song_id ?? ''} onChange={(e) => edit({ cover_song_id: e.target.value || null })}>
            <option value="">First track with artwork</option>
            {songs.filter((song) => song.cover_r2_key || song.cover_url || song.id === values.cover_song_id).map((song) => (
              <option key={song.id} value={song.id}>{song.title}</option>
            ))}
          </select>
        </label>
      </div>

      {!isSystemTrending && (<>
      <details open={tracks.length > 0}>
        <summary className="cursor-pointer text-sm font-semibold">Manage tracks ({tracks.length})</summary>
        <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto">
          {tracks.map((songId, index) => (
            <li key={songId} className="flex flex-wrap items-center gap-1.5 rounded-lg bg-bg-primary px-2 py-1.5 text-sm">
              <label className="min-w-0 flex-1 break-words">
                <input type="checkbox" checked={checked.includes(songId)} onChange={() => toggle(songId)} /> {map.get(songId)?.title ?? 'Unavailable track'}
              </label>
              <button type="button" className={control} disabled={index === 0} onClick={() => move(index, -1)} aria-label={'Move up ' + (map.get(songId)?.title ?? 'track')}>↑</button>
              <button type="button" className={control} disabled={index === tracks.length - 1} onClick={() => move(index, 1)} aria-label={'Move down ' + (map.get(songId)?.title ?? 'track')}>↓</button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          className={control + ' mt-2'}
          disabled={!checked.some((songId) => existing.has(songId))}
          onClick={() => {
            setTracks(tracks.filter((songId) => !checked.includes(songId)));
            setChecked(checked.filter((songId) => !existing.has(songId)));
          }}
        >
          Remove selected tracks
        </button>
      </details>

      <details>
        <summary className="cursor-pointer text-sm font-semibold">Add from catalogue</summary>
        <div className="mt-2 space-y-2">
          <div className="flex flex-wrap gap-2">
            <input
              className={control + ' flex-1'}
              placeholder="Find catalogue songs"
              aria-label="Find catalogue songs"
              value={query}
              onChange={(e) => { setQuery(e.target.value); setPage(0); }}
            />
            <select
              className={control}
              aria-label="Filter catalogue by language"
              value={catLang}
              onChange={(e) => { setCatLang(e.target.value); setPage(0); }}
            >
              <option value="">All languages</option>
              {UPLOAD_LANGUAGES.map((lang) => <option key={lang} value={lang}>{lang}</option>)}
            </select>
            <select
              className={control}
              aria-label="Filter catalogue by category"
              value={catMood}
              onChange={(e) => { setCatMood(e.target.value); setPage(0); }}
            >
              <option value="">All categories</option>
              {SONG_MOODS.map((mood) => <option key={mood} value={mood}>{categoryLabel(mood)}</option>)}
            </select>
          </div>
          <ul className="max-h-64 space-y-1 overflow-y-auto">
            {available.slice(page * 50, page * 50 + 50).map((song) => (
              <li key={song.id} className="rounded-lg bg-bg-primary px-2 py-1 text-sm">
                <label className="block min-h-[36px] break-words">
                  <input type="checkbox" checked={checked.includes(song.id)} onChange={() => toggle(song.id)} /> {song.title} · {song.artist} · {getSongLanguage(song)} · {categoryLabel(getSongMood(song))}
                </label>
              </li>
            ))}
            {available.length === 0 && <li className="py-2 text-xs text-text-muted">No matching catalogue songs available to add.</li>}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={control} disabled={page === 0} onClick={() => setPage(page - 1)}>Previous songs</button>
            <button type="button" className={control} disabled={(page + 1) * 50 >= available.length} onClick={() => setPage(page + 1)}>Next songs</button>
            <button
              type="button"
              className={action}
              disabled={!checked.some((track) => !existing.has(track))}
              onClick={() => {
                setTracks([...tracks, ...checked.filter((track) => !existing.has(track))]);
                setChecked([]);
                setPage(0);
              }}
            >
              Add selected tracks
            </button>
          </div>
        </div>
      </details>
      </>)}

      {error && <p role="alert" className="text-rose-300">{error}</p>}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={action}
          disabled={!values.name.trim()}
          onClick={() => void run(async () => {
            const oldCustomCover = playlist?.cover_r2_key;
            let nextValues: SharedPlaylistDetails = {
              name: values.name.trim(),
              description: values.description,
              language: values.language,
              category: values.category,
              cover_song_id: values.cover_song_id,
              ...(values.cover_r2_key !== playlist?.cover_r2_key || customCoverBlob ? {
                cover_r2_key: values.cover_r2_key ?? null,
                cover_size_bytes: values.cover_size_bytes ?? 0,
              } : {}),
            };
            let uploadedCoverKey: string | null = null;
            if (customCoverBlob) {
              const uploaded = await uploadSharedPlaylistCover(customCoverBlob);
              uploadedCoverKey = uploaded.coverKey;
              nextValues = {
                ...nextValues,
                cover_r2_key: uploaded.coverKey,
                cover_size_bytes: uploaded.coverSizeBytes,
              };
            }
            try {
              if (!playlist) {
                await saveSharedPlaylist(id, nextValues, true);
                await writeSharedTracks(id, tracks);
              } else {
                if (!isSystemTrending && tracks.join() !== playlist.song_ids.join()) {
                  await writeSharedTracks(id, tracks, playlist.revision);
                }
                await saveSharedPlaylist(id, nextValues, false);
              }
            } catch (saveErr) {
              if (uploadedCoverKey) await deleteCatalogueMedia([uploadedCoverKey]).catch(() => undefined);
              throw saveErr;
            }
            if (oldCustomCover && oldCustomCover !== nextValues.cover_r2_key) {
              await deleteCatalogueMedia([oldCustomCover]).catch(() => undefined);
            }
          })}
        >
          Save shared playlist
        </button>
        <button type="button" className={control} onClick={close}>Cancel</button>
        {playlist && !isSystemTrending && (
          <button
            type="button"
            className={control + ' text-rose-300'}
            onClick={() => {
              if (window.confirm('Delete this shared playlist? Its songs will stay in the catalogue.')) {
                void run(async () => {
                  await deleteSharedPlaylist(id);
                  if (playlist.cover_r2_key) await deleteCatalogueMedia([playlist.cover_r2_key]).catch(() => undefined);
                });
              }
            }}
          >
            Delete shared playlist
          </button>
        )}
      </div>
    </fieldset>
  );
}

function SharedPlaylistDetail({ playlist, tracks, cover, back }: {
  playlist: SharedPlaylist;
  tracks: Song[];
  cover: Pick<Song, 'title' | 'cover_url' | 'cover_r2_key' | 'artwork_gradient'> & { id?: string };
  back: () => void;
}) {
  const { user } = useAuth();
  const { playlists, createPlaylist, addSongsToPlaylistBatch } = useLibrary();
  const { canPlaySong, playSong } = usePlayer();
  const { downloadPlaylist, isDownloaded, getDownloadState } = useDownloads();
  const [query, setQuery] = useState('');
  const [target, setTarget] = useState('');
  const [name, setName] = useState('');
  const [ids, setIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState('');
  const visible = tracks.filter((song) => songSearchText(song).includes(query.trim().toLowerCase()));
  const saved = (id: string) => isDownloaded(id) || getDownloadState(id).status === 'downloaded';
  const pending = tracks.filter((song) => !saved(song.id));
  const batch = tracks.filter((song) => ids.includes(song.id));
  const done = batch.filter((song) => saved(song.id)).length;
  const failed = batch.filter((song) => getDownloadState(song.id).status === 'failed');
  const unsettled = batch.filter((song) => !saved(song.id) && !['downloading', 'queued'].includes(getDownloadState(song.id).status));
  const bytes = (items: Song[]) => items.reduce((sum, song) => sum + (song.file_size_bytes ?? 0) + (song.cover_size_bytes ?? 0), 0);
  const batchBytes = bytes(batch);
  const progress = batchBytes ? batch.reduce((sum, song) => sum + bytes([song]) *
    (saved(song.id) ? 1 : Math.min(99, getDownloadState(song.id).progressPct) / 100), 0) / batchBytes * 100 : 0;
  const playable = tracks.filter((song) => canPlaySong(song.id));

  function play(shuffle: boolean) {
    const queue = [...playable];
    if (shuffle) for (let i = queue.length - 1; i > 0; i--) {
      const next = Math.floor(Math.random() * (i + 1));
      [queue[i], queue[next]] = [queue[next], queue[i]];
    }
    if (queue[0]) void playSong(queue[0], queue);
  }
  async function startDownload(items: Song[], retry = false) {
    if (!items.length || busy) return;
    if (!retry && !window.confirm('Download ' + items.length + ' songs (' + (bytes(items) / 1e6).toFixed(2) + ' MB)?')) return;
    if (!retry) setIds(items.map((song) => song.id));
    setBusy(true); setNotice('');
    try { await downloadPlaylist(items); }
    catch (error) { setNotice(message(error)); }
    finally { setBusy(false); }
  }
  async function addAll() {
    if (!user || !target || adding) return;
    setAdding(true); setNotice('');
    try {
      let id = target;
      if (target === 'new') {
        id = (await createPlaylist({ name: name.trim(), ownerId: user.id, description: null })).id;
        setTarget(id);
      }
      await addSongsToPlaylistBatch(id, tracks.map((song) => song.id));
      setNotice('Tracks added to your personal playlist.');
    } catch (error) { setNotice(message(error)); }
    finally { setAdding(false); }
  }

  return (
    <section aria-label={playlist.name} className="min-w-0 space-y-3">
      <button className={control} onClick={back}>Back to SADify Playlists</button>
      <div className="flex min-w-0 items-center gap-3 rounded-2xl border border-white/10 bg-bg-elevated p-4">
        <ArtworkTile song={cover} size="md" className="shrink-0" />
        <div className="min-w-0 flex-1 space-y-1">
          <h2 className="min-w-0 break-words text-2xl font-bold text-text-primary">{playlist.name}</h2>
          <p className="break-words text-sm text-text-muted">
            {playlist.language} · {categoryLabel(playlist.category)} · {tracks.length} {tracks.length === 1 ? 'song' : 'songs'} · {formatDuration(tracks.reduce((total, song) => total + song.duration_seconds, 0))}
          </p>
        </div>
      </div>
      {playlist.description && <p className="break-words text-sm text-text-muted">{playlist.description}</p>}
      <div className="flex flex-wrap gap-2">
        <button className={action} disabled={!playable.length} onClick={() => play(false)}>Play All</button>
        <button className={control} disabled={!playable.length} onClick={() => play(true)}>Shuffle Play</button>
        <button className={control} disabled={busy || !pending.length} onClick={() => void startDownload(pending)}>Download All · {(bytes(pending) / 1e6).toFixed(2)} MB</button>
      </div>
      {ids.length > 0 && (
        <div aria-label="Playlist download progress" className="space-y-1 rounded-xl border border-emerald-500/30 p-3">
          <progress className="sadify-import-progress w-full" max={100} value={progress} aria-label="Download progress" />
          <p role="status" className="text-xs text-text-muted">
            {Math.floor(progress)}% · {done}/{ids.length} completed · {failed.length} failed · {Math.max(0, ids.length - done - failed.length)} pending
          </p>
          {!!unsettled.length && !busy && <button className={control} onClick={() => void startDownload(unsettled, true)}>Retry incomplete downloads</button>}
        </div>
      )}
      <details className="rounded-xl border border-white/10 bg-bg-elevated p-3">
        <summary className="cursor-pointer text-sm font-medium text-text-primary">Add all songs to a personal playlist</summary>
        <div className="mt-2 flex flex-wrap gap-2">
          <select className={control} aria-label="Personal playlist destination" value={target} onChange={(event) => setTarget(event.target.value)}>
            <option value="">Select a playlist</option>
            <option value="new">New personal playlist</option>
            {playlists.filter((item) => item.owner_id === user?.id).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          {target === 'new' && <input aria-label="New personal playlist name" className={control} placeholder="Playlist name" value={name} onChange={(event) => setName(event.target.value)} />}
          <button className={action} disabled={adding || !target || !tracks.length || (target === 'new' && !name.trim())} onClick={() => void addAll()}>Add All</button>
        </div>
      </details>
      {notice && <p role="status" className="text-sm text-emerald-200">{notice}</p>}
      <input className={control + ' w-full'} aria-label="Search within playlist" placeholder="Search within playlist" value={query} onChange={(event) => setQuery(event.target.value)} />
      {visible.map((song) => <SongRow key={song.id} song={song} queueContext={visible} />)}
      {!visible.length && <p className="text-sm text-text-muted">No matching tracks.</p>}
    </section>
  );
}
