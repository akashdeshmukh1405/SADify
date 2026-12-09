import { useEffect, useMemo, useState } from 'react';
import { ArtworkTile } from '../common/ArtworkTile';
import { SongRow } from '../common/SongRow';
import { useAuth } from '../../context/AuthContext';
import { useDownloads } from '../../context/DownloadContext';
import { useLibrary } from '../../context/LibraryContext';
import { usePlayer } from '../../context/PlayerContext';
import { formatDuration } from '../../lib/format';
import { songSearchText } from '../../lib/songClassification';
import { deleteSharedPlaylist, filterSharedPlaylists, listSharedPlaylists, saveSharedPlaylist, sharedCategories, sharedLanguages, sharedPlaylistSongs, writeSharedTracks, type SharedPlaylist, type SharedPlaylistDetails } from '../../lib/sharedPlaylists';
import type { Song } from '../../types';

const control = 'min-h-[44px] min-w-0 max-w-full rounded-xl border border-white/10 bg-bg-primary px-3 text-sm text-text-primary disabled:opacity-40';
const action = control + ' border-emerald-500/40 text-emerald-200';
const blank: SharedPlaylistDetails = { name: '', description: '', language: 'Mixed', category: 'Mixed', cover_song_id: null };
const message = (error: unknown) => error instanceof Error ? error.message : 'The request failed. Try again.';

function Classification({ value, onChange, field, filter = false }: {
  value: string; onChange: (value: string) => void; field: 'Language' | 'Category'; filter?: boolean;
}) {
  return <label className="grid min-w-0 gap-1 text-sm">{field}
    <select className={control} value={value} onChange={(e) => onChange(e.target.value)}>
      {filter && <option value="">All {field === 'Language' ? 'languages' : 'categories'}</option>}
      {(field === 'Language' ? sharedLanguages : sharedCategories).map((option) => <option key={option}>{option}</option>)}
    </select>
  </label>;
}

export function SharedPlaylists({ manage = false, search }: { manage?: boolean; search?: string }) {
  const { user, isAdmin, isOfflineSession } = useAuth();
  const { songs } = useLibrary();
  const [rows, setRows] = useState<SharedPlaylist[]>([]);
  const [query, setQuery] = useState('');
  const [language, setLanguage] = useState('');
  const [category, setCategory] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<SharedPlaylist | 'new' | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const catalogue = useMemo(() => new Map(songs.map((song) => [song.id, song])), [songs]);
  const canManage = manage && isAdmin && user?.status === 'approved' && user.is_active && !user.must_change_password && !isOfflineSession;

  useEffect(() => {
    let active = true;
    if (!user?.id || isOfflineSession) { setRows([]); setLoading(false); return; }
    setRows([]);
    setSelected(null);
    setEditing(null);
    setLoading(true);
    listSharedPlaylists().then(
      (items) => { if (active) { setRows(items); setError(''); } },
      (err) => { if (active) setError(message(err)); },
    ).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [user?.id, isOfflineSession]);

  const current = rows.find((row) => row.id === selected);
  const matching = filterSharedPlaylists(rows, search ?? query, language, category);
  if (manage && !canManage) return null;
  if (isOfflineSession) return <p className="p-3 text-sm text-text-muted">Shared playlists are available online. Saved tracks are in Downloads.</p>;
  if (!manage && current) return <SharedPlaylistDetail key={current.id} playlist={current} tracks={sharedPlaylistSongs(current, catalogue)} cover={current.cover_song_id ? catalogue.get(current.cover_song_id) : undefined} back={() => setSelected(null)} />;
  async function refresh() { setRows(await listSharedPlaylists()); setError(''); }

  return <section className="min-w-0 space-y-3 rounded-2xl border border-white/10 p-3 sm:p-4" aria-label={manage ? 'Manage shared playlists' : 'SADify Playlists'}>
    <h2 className="text-lg font-bold">{manage ? 'Manage SADify Playlists' : 'SADify Playlists'}</h2>
    <div className="flex flex-wrap items-end gap-2">
      {search === undefined && <input className={control} aria-label="Search shared playlists" placeholder="Find a shared playlist" value={query} onChange={(e) => setQuery(e.target.value)} />}
      <Classification field="Language" value={language} onChange={setLanguage} filter />
      <Classification field="Category" value={category} onChange={setCategory} filter />
      {canManage && <button className={action} onClick={() => setEditing('new')}>Create shared playlist</button>}
    </div>
    {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
    {loading ? <p>Loading shared playlists…</p> : !matching.length && !error && <p>No matching shared playlists.</p>}
    <ul className="grid gap-2 lg:grid-cols-2">
      {matching.map((row) => {
        const tracks = sharedPlaylistSongs(row, catalogue);
        const cover = (row.cover_song_id && catalogue.get(row.cover_song_id)) || tracks.find((song) => song.cover_r2_key || song.cover_url);
        return <li key={row.id} className="min-w-0 rounded-xl bg-bg-elevated p-2">
          <button className="flex w-full min-w-0 items-center gap-3 text-left" onClick={() => canManage ? setEditing(row) : setSelected(row.id)}>
            <ArtworkTile song={cover || { title: row.name, cover_r2_key: null }} size="md" className="shrink-0" />
            <span className="min-w-0 break-words"><strong className="block">{row.name}</strong>
              <span className="text-xs text-text-muted">{row.language} · {row.category} · {row.song_ids.length} songs · {formatDuration(tracks.reduce((total, song) => total + song.duration_seconds, 0))}</span>
            </span>
          </button>
        </li>;
      })}
    </ul>
    {canManage && editing && <SharedEditor key={editing === 'new' ? 'new' : editing.id} playlist={editing === 'new' ? null : editing}
      songs={songs} done={async () => { await refresh(); setEditing(null); }} close={() => setEditing(null)} />}
  </section>;
}

function SharedEditor({ playlist, songs, close, done }: { playlist: SharedPlaylist | null; songs: Song[]; close: () => void; done: () => Promise<void> }) {
  const [id] = useState(() => playlist?.id ?? crypto.randomUUID());
  const [values, setValues] = useState<SharedPlaylistDetails>(() => playlist ? {
    name: playlist.name, description: playlist.description, language: playlist.language, category: playlist.category, cover_song_id: playlist.cover_song_id,
  } : blank);
  const [tracks, setTracks] = useState(playlist?.song_ids ?? []);
  const [query, setQuery] = useState('');
  const [checked, setChecked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const map = useMemo(() => new Map(songs.map((song) => [song.id, song])), [songs]);
  const existing = new Set(tracks);
  const available = songs.filter((song) => !existing.has(song.id) && songSearchText(song).includes(query.trim().toLowerCase()));
  const [page, setPage] = useState(0);
  const edit = (partial: Partial<SharedPlaylistDetails>) => setValues((previous) => ({ ...previous, ...partial }));
  const toggle = (id: string) => setChecked((previous) => previous.includes(id) ? previous.filter((item) => item !== id) : [...previous, id]);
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
  return <fieldset disabled={busy} className="min-w-0 space-y-3 rounded-xl border border-emerald-500/30 p-3">
    <legend className="px-2 font-semibold">{playlist ? 'Edit shared playlist' : 'New shared playlist'}</legend>
    <label className="grid gap-1">Name<input className={control} value={values.name} maxLength={120} onChange={(e) => edit({ name: e.target.value })} /></label>
    <label className="grid gap-1">Description<textarea className={control} value={values.description} maxLength={1000} onChange={(e) => edit({ description: e.target.value })} /></label>
    <div className="grid grid-cols-2 gap-2">
      <Classification field="Language" value={values.language} onChange={(language) => edit({ language })} />
      <Classification field="Category" value={values.category} onChange={(category) => edit({ category })} />
    </div>
    <label className="grid gap-1">Cover artwork
      <select className={control} value={values.cover_song_id ?? ''} onChange={(e) => edit({ cover_song_id: e.target.value || null })}>
        <option value="">First track with artwork</option>
        {songs.filter((song) => song.cover_r2_key || song.cover_url || song.id === values.cover_song_id).map((song) => <option key={song.id} value={song.id}>{song.title}</option>)}
      </select>
    </label>
    <details><summary>Manage tracks ({tracks.length})</summary>
      <ul className="max-h-64 overflow-y-auto">
        {tracks.map((id, index) => <li key={id} className="flex flex-wrap items-center gap-1 py-1">
          <label className="min-w-0 flex-1 break-words"><input type="checkbox" checked={checked.includes(id)} onChange={() => toggle(id)} /> {map.get(id)?.title ?? 'Unavailable track'}</label>
          <button className={control} disabled={index === 0} onClick={() => move(index, -1)} aria-label={'Move up ' + (map.get(id)?.title ?? 'track')}>↑</button>
          <button className={control} disabled={index === tracks.length - 1} onClick={() => move(index, 1)} aria-label={'Move down ' + (map.get(id)?.title ?? 'track')}>↓</button>
        </li>)}
      </ul>
      <button className={control} disabled={!checked.some((id) => existing.has(id))} onClick={() => { setTracks(tracks.filter((id) => !checked.includes(id))); setChecked(checked.filter((id) => !existing.has(id))); }}>Remove selected tracks</button>
    </details>
    <details><summary>Add from catalogue</summary>
      <input className={control} placeholder="Find catalogue songs" aria-label="Find catalogue songs" value={query} onChange={(e) => { setQuery(e.target.value); setPage(0); }} />
      <ul className="max-h-64 overflow-y-auto">
        {available.slice(page * 50, page * 50 + 50).map((song) => <li key={song.id}>
          <label className="block min-h-[36px] break-words"><input type="checkbox" checked={checked.includes(song.id)} onChange={() => toggle(song.id)} /> {song.title} · {song.artist}</label>
        </li>)}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button className={control} disabled={page === 0} onClick={() => setPage(page - 1)}>Previous songs</button>
        <button className={control} disabled={(page + 1) * 50 >= available.length} onClick={() => setPage(page + 1)}>Next songs</button>
        <button className={action} disabled={!checked.some((track) => !existing.has(track))} onClick={() => {
          setTracks([...tracks, ...checked.filter((track) => !existing.has(track))]); setChecked([]); setPage(0);
        }}>Add selected tracks</button>
      </div>
    </details>
    {error && <p role="alert" className="text-rose-300">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <button className={action} disabled={!values.name.trim()} onClick={() => void run(async () => {
        if (!playlist) {
          await saveSharedPlaylist(id, { ...values, name: values.name.trim() }, true);
          await writeSharedTracks(id, tracks);
        } else {
          if (tracks.join() !== playlist.song_ids.join()) await writeSharedTracks(id, tracks, playlist.revision);
          await saveSharedPlaylist(id, { ...values, name: values.name.trim() }, false);
        }
      })}>Save shared playlist</button>
      <button className={control} onClick={close}>Cancel</button>
      {playlist && <button className={control + ' text-rose-300'} onClick={() => {
        if (window.confirm('Delete this shared playlist? Its songs will stay in the catalogue.')) void run(() => deleteSharedPlaylist(id));
      }}>Delete shared playlist</button>}
    </div>
  </fieldset>;
}

function SharedPlaylistDetail({ playlist, tracks, cover, back }: { playlist: SharedPlaylist; tracks: Song[]; cover?: Song; back: () => void }) {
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

  return <section aria-label={playlist.name} className="min-w-0 space-y-3">
    <button className={control} onClick={back}>Back to SADify Playlists</button>
    <div className="flex min-w-0 items-center gap-3">
      <ArtworkTile song={cover ?? tracks.find((song) => song.cover_r2_key || song.cover_url) ?? { title: playlist.name, cover_r2_key: null }} size="md" className="shrink-0" />
      <h2 className="min-w-0 break-words text-2xl font-bold">{playlist.name}</h2>
    </div>
    <p className="break-words text-sm text-text-muted">{playlist.language} · {playlist.category} · {tracks.length} songs · {formatDuration(tracks.reduce((total, song) => total + song.duration_seconds, 0))}</p>
    {playlist.description && <p className="break-words">{playlist.description}</p>}
    <div className="flex flex-wrap gap-2">
      <button className={action} disabled={!playable.length} onClick={() => play(false)}>Play All</button>
      <button className={control} disabled={!playable.length} onClick={() => play(true)}>Shuffle Play</button>
      <button className={control} disabled={busy || !pending.length} onClick={() => void startDownload(pending)}>Download All · {(bytes(pending) / 1e6).toFixed(2)} MB</button>
    </div>
    {ids.length > 0 && <div aria-label="Playlist download progress" className="space-y-1 rounded-xl border border-emerald-500/30 p-3">
      <progress className="sadify-import-progress w-full" max={100} value={progress} aria-label="Download progress" />
      <p role="status">{Math.floor(progress)}% · {done}/{ids.length} completed · {failed.length} failed</p>
      {!!unsettled.length && !busy && <button className={control} onClick={() => void startDownload(unsettled, true)}>Retry incomplete downloads</button>}
    </div>}
    <details><summary>Add all songs to a personal playlist</summary>
      <div className="flex flex-wrap gap-2">
        <select className={control} aria-label="Personal playlist destination" value={target} onChange={(event) => setTarget(event.target.value)}>
          <option value="">Select a playlist</option><option value="new">New personal playlist</option>
          {playlists.filter((item) => item.owner_id === user?.id).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        {target === 'new' && <input aria-label="New personal playlist name" className={control} value={name} onChange={(event) => setName(event.target.value)} />}
        <button className={action} disabled={adding || !target || !tracks.length || (target === 'new' && !name.trim())} onClick={() => void addAll()}>Add All</button>
      </div>
    </details>
    {notice && <p role="status">{notice}</p>}
    <input className={control} aria-label="Search within playlist" placeholder="Search within playlist" value={query} onChange={(event) => setQuery(event.target.value)} />
    {visible.map((song) => <SongRow key={song.id} song={song} queueContext={visible} />)}
    {!visible.length && <p>No matching tracks.</p>}
  </section>;
}
