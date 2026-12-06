const assert = require('node:assert/strict');
const fs = require('node:fs');
const { stripTypeScriptTypes } = require('node:module');
const moduleUrl = (source) => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
async function load(path, dependencies = {}) {
  let source = stripTypeScriptTypes(fs.readFileSync(path, 'utf8'));
  for (const [id, uri] of Object.entries(dependencies)) source = source.replace("'" + id + "'", "'" + uri + "'");
  return import(moduleUrl(source));
}

async function main() {
  const { canDeleteCatalogue, runCatalogueDeletion } = await load('src/lib/catalogueDeletion.ts');
  const admin = { role: 'admin', status: 'approved', is_active: true, must_change_password: false };
  assert.equal(canDeleteCatalogue(admin), true);
  for (const overrides of [{ role: 'user' }, { status: 'pending' }, { is_active: false }, { must_change_password: true }]) {
    assert.equal(canDeleteCatalogue({ ...admin, ...overrides }), false);
  }
  assert.equal(canDeleteCatalogue(null), false);

  const source = Array.from({ length: 53 }, (_, index) => ({ id: String(index), title: 'Song ' + index,
    audio_r2_key: 'audio/' + index, cover_r2_key: index === 0 ? 'covers/playlist-shared' : index === 1 ? 'covers/song-shared' : 'covers/' + index }));
  const catalogue = new Map(source.map((song) => [song.id, song]));
  const protectedKeys = new Set(['covers/playlist-shared', 'covers/song-shared', 'audio/active-upload']);
  const media = new Set([...source.flatMap((song) => [song.audio_r2_key, song.cover_r2_key]), ...protectedKeys]);
  const sqlCalls = [], edgeCalls = [], progress = [];
  const library = new Set(catalogue.keys());
  const favorites = new Set(['0', '1', '52']);
  const playlist = new Set(['0', '25', '52']);
  let blocked = true, failMedia = true, authorized = true;
  globalThis.__mockDeleteApi = {
    from(table) {
      assert.equal(table, 'songs');
      return {
        delete: () => ({ in: (column, ids) => ({ select: async (fields) => {
          assert.equal(column, 'id'); assert.equal(fields, 'id,audio_r2_key,cover_r2_key');
          sqlCalls.push(ids);
          return { data: ids.flatMap((id) => {
            const song = catalogue.get(id);
            if (!song || (id === '0' && blocked)) return [];
            catalogue.delete(id);
            return [id === '51' ? { ...song, audio_r2_key: 'audio/authoritative' } : song];
          }), error: null };
        } }) }),
        select: () => ({ in: async (column, ids) => ({ data: ids.filter((id) => catalogue.has(id)).map(id => ({ id })), error: null }) }),
      };
    },
    functions: { invoke: async (name, { body }) => {
      assert.equal(name, 'delete-r2-objects'); assert.equal(body.action, 'delete_keys');
      assert(body.keys.length <= 50); assert.equal(new Set(body.keys).size, body.keys.length);
      edgeCalls.push(body.keys);
      if (failMedia && body.keys.includes('audio/25')) return { error: new Error('simulated storage failure') };
      const deleted = body.keys.filter((key) => !protectedKeys.has(key));
      for (const key of deleted) media.delete(key);
      return { data: { deleted, skipped: body.keys.filter((key) => protectedKeys.has(key)) }, error: null };
    } },
  };
  const supabase = moduleUrl('export const isSupabaseConfigured=true; export const supabase=globalThis.__mockDeleteApi;');
  const guard = moduleUrl('export const isAuthOrRlsFailure=()=>false; export const requestSessionRevalidation=()=>{};');
  const audio = moduleUrl('export const compressCoverImage=async(blob)=>blob;');
  const metadata = moduleUrl('export const classifySong=()=>({});');
  const { deleteSongsInDb } = await load('src/lib/database.ts', { './supabase': supabase, './authGuard': guard });
  const { deleteCatalogueMedia } = await load('src/lib/storageService.ts', { './supabase': supabase, './audioMetadata': audio, './songClassification': metadata });
  const operations = {
    authorized: () => authorized,
    deleteRows: (targets) => deleteSongsInDb(targets.map(({ id }) => id)),
    cleanup: deleteCatalogueMedia,
    removeFromLibrary(ids) { for (const id of ids) { library.delete(id); favorites.delete(id); playlist.delete(id); } },
    progress: (state) => progress.push(state),
  };
  const targets = source.slice(0, 52).map((song) => ({ song, phase: 'catalogue' }));
  const result = await runCatalogueDeletion([...targets, targets[1]], operations);
  assert.deepEqual(sqlCalls.map((ids) => ids.length), [25,25,2]);
  assert.equal(result.succeeded, 26); assert.equal(result.failed.length, 26);
  assert.equal(result.failed[0].phase, 'catalogue');
  assert(result.failed.slice(1).every((item) => item.phase === 'cleanup'));
  assert.deepEqual(progress.map(({ succeeded, failed }) => succeeded + failed), [25,50,52]);
  assert.deepEqual([...library], ['0','52']);
  assert(edgeCalls.at(-1).includes('audio/authoritative'));
  assert(!edgeCalls.at(-1).includes('audio/51'));

  blocked = false; failMedia = false;
  const retry = await runCatalogueDeletion(result.failed, operations);
  assert.equal(retry.succeeded, 26); assert.deepEqual(retry.failed, []);
  assert.deepEqual(sqlCalls.slice(3), [['0']]);
  assert(!edgeCalls.slice(3).flat().includes('audio/1'));
  assert([...protectedKeys].every((key) => media.has(key)));
  assert.deepEqual([...catalogue.keys()], ['52']);
  assert.deepEqual([...library], ['52']);
  assert.deepEqual([...favorites], ['52']);
  assert.deepEqual([...playlist], ['52']);
  assert(media.has('audio/52'));
  authorized = false;
  assert.equal((await runCatalogueDeletion([{ song: source[52], phase: 'catalogue' }], operations)).failed.length, 1);
  assert.equal(sqlCalls.length, 4);
  assert(catalogue.has('52'));
  console.log('PASS: bulk batching, deduplication, SQL and cleanup failures, progress, authorized retry, authoritative keys, shared covers, and catalogue/playlist/favorite updates with mocked Supabase and R2.');
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
