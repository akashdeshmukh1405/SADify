const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');
const root = path.resolve('supabase/functions');
const profiles = {
  admin: { role: 'admin', status: 'approved', is_active: true, must_change_password: false },
  member: { role: 'user', status: 'approved', is_active: true, must_change_password: false },
  inactive: { role: 'admin', status: 'approved', is_active: false, must_change_password: false },
  pending: { role: 'admin', status: 'pending', is_active: true, must_change_password: false },
  forced: { role: 'admin', status: 'approved', is_active: true, must_change_password: true, temp_password_expires_at: '2099-01-01T00:00:00Z' },
  expired: { role: 'user', status: 'approved', is_active: true, must_change_password: true, temp_password_expires_at: '2000-01-01T00:00:00Z' },
};
const actions = [];
let limiter = 'allow';
let proofId = 'forced';
let stats = { total_songs: 0, total_bytes: 0 };
let duplicateReservation = false;
let pendingReserved = false;
let pendingOwnedByCaller = true;
let reservationError = false;
let refError = false;
let profileError = false;
let revocationError = false;
let cleanupObjects = [];
let cleanupCandidates = [];
let claimFailure = false;
let acknowledgementFailure = false;
const committedKeys = new Set(['audio/page-two', 'covers/committed']);
const activeKeys = new Set(['audio/reserved', 'covers/reserved']);
const claims = new Map();
let failingDelete = null;
let forcedReservation = false;
let approvedCount = 1;
const ok = (data) => ({ data, error: null });
function client(_url, key, options) {
  const server = key === 'service-mock';
  const jwt = options?.global?.headers.Authorization?.split(' ')[1];
  return {
    auth: {
      getUser: async token => ok({ user: profiles[token] ? { id: token } : null }),
      signInWithPassword: async ({password}) => {
        actions.push(['signIn']);
        return ok(password === 'correct-demo-password'
          ? { user: { id: proofId }, session: { access_token: 'mock-access', refresh_token: 'mock-refresh' } }
          : { user: null, session: null });
      },
      admin: {
        updateUserById: async (id, attrs) => { actions.push(['authUpdate', id, Object.keys(attrs)]); return ok(null); },
        signOut: async (token, scope) => { actions.push(['revoke', token, scope]); return revocationError ? { error: true } : ok(null); },
      },
    },
    rpc: async (name, args) => {
      actions.push(['rpc', name, args?.p_scope_key]);
      if (name === 'check_and_record_auth_attempt') return limiter === 'fail' ? { error: true } : ok([{ allowed: limiter === 'allow' }]);
      if (name === 'lookup_email_by_identifier') return ok({ email: 'mock@example.invalid' });
      if (name === 'check_registration_availability') return ok({ email_taken: false, mobile_taken: false });
      if (name === 'claim_sadify_r2_deletions') {
        if (claimFailure) return { error: true };
        const keys = args.p_keys ?? [...cleanupCandidates.flatMap(row => [row.audio_r2_key, row.cover_r2_key]), ...claims.keys()];
        const eligible = [...new Set(keys)].filter(key => key && !committedKeys.has(key) && !activeKeys.has(key) &&
          (!claims.get(key) || args.p_observed));
        for (const key of eligible) claims.set(key, false);
        return ok(eligible.map(object_key => ({object_key})));
      }
      if (name === 'complete_sadify_r2_deletions') {
        if (acknowledgementFailure) return { error: true };
        actions.push(['completed', args.p_keys]);
        for (const key of args.p_keys) claims.set(key, true);
        return ok(null);
      }
      if (name === 'get_sadify_import_capacity') return ok([stats]);
      if (name === 'get_sadify_pending_hash_status') return ok([{ can_recover_own: pendingOwnedByCaller, expires_at: '2099-01-01T00:00:00Z' }]);
      if (name === 'reserve_sadify_import') {
        if (duplicateReservation) return {error:{code:'23505'}};
        if (pendingReserved && !args.p_replace_own_pending) return {error:{code:'55P03'}};
        if (reservationError) return {error:{code:'mock'}};
        if (stats.total_songs >= 5000 || stats.total_bytes + args.p_audio_bytes + args.p_cover_bytes > 9800000000) return {error:{code:'23514'}};
        return ok([{audio_key:args.p_audio,cover_key:args.p_cover,expires_at:new Date(Date.now()+1200000).toISOString()}]);
      }
      throw new Error('Unexpected RPC');
    },
    from(table) {
      const filters = {};
      let operation = 'read';
      let values;
      const query = {
        select: () => query, order: () => query, range: (start) => { filters.offset = start; return query; },
        in: (field, value) => { filters[field] = value; return query; },
        eq: (field, value) => { filters[field] = value; return query; },
        gt: () => query, lte: () => query,
        insert: (input) => { operation = 'insert'; values = input; return query; },
        update: (input) => { operation = 'update'; values = input; return query; },
        single: () => resolve(), maybeSingle: () => resolve(),
        then: (fn, fail) => resolve().then(fn, fail),
      };
      async function resolve() {
        if (operation !== 'read') {
          actions.push([operation, table, values, filters]);
          if (operation === 'insert' && reservationError) return { error: true };
          return ok({ id: filters.id });
        }
        if (table === 'users') {
          if (filters.status === 'approved') return { count: approvedCount, error: null };
          if (profileError) return { error: true };
          return ok(profiles[filters.id] ? { ...profiles[filters.id], id: filters.id, email: 'mock@example.invalid' } : null);
        }
        if (table === 'songs' && 'file_hash' in filters) return ok(null);
        if (!server && table === 'songs' && typeof filters.audio_r2_key === 'string') return refError ? { error: true } : ok(filters.audio_r2_key === 'audio/known' ? {} : null);
        if (!server && table === 'songs') return ok(filters.cover_r2_key.includes('covers/song') ? [{ cover_r2_key: 'covers/song' }] : []);
        if (!server && table === 'playlists') return ok(jwt === 'member' && filters.cover_r2_key.includes('covers/mine') ? [{ cover_r2_key: 'covers/mine' }] : []);
        if (!server && table === 'shared_playlists') return ok(filters.cover_r2_key.includes('covers/shared') ? [{ cover_r2_key: 'covers/shared' }] : []);
        if (server && table === 'songs' && filters.offset === 0) return ok(Array.from({ length: 500 }, (_, i) => ({ audio_r2_key: 'audio/mock-' + i })));
        if (server && table === 'songs' && filters.offset === 500) return ok([{ audio_r2_key: 'audio/page-two' }]);
        if (server && table === 'r2_upload_reservations' && forcedReservation) return ok([{ audio_r2_key: 'audio/reserved', reserved_audio_bytes: 200, reserved_cover_bytes: 1 }]);
        return ok([]);
      }
      return query;
    },
  };
}
class GetObjectCommand { constructor(input) { this.input = input; } }
class PutObjectCommand { constructor(input) { this.input = input; } }
class DeleteObjectCommand { constructor(input) { this.input = input; } }
class ListObjectsV2Command {}
class S3Client {
  async send(command) {
    if (command instanceof ListObjectsV2Command) return { Contents: cleanupObjects };
    actions.push(['delete', command.input.Key]);
    if (command.input.Key === failingDelete) throw new Error('Mock deletion failed');
  }
}
const mocks = {
  'https://esm.sh/@supabase/supabase-js@2': { createClient: client },
  'npm:@aws-sdk/client-s3': { S3Client, GetObjectCommand, PutObjectCommand, DeleteObjectCommand, ListObjectsV2Command },
  'npm:@aws-sdk/s3-request-presigner': { getSignedUrl: async (_client, command, options) => {
    actions.push(['signed', command.input, options]);
    return 'https://synthetic.invalid/object';
  }},
};
const handlers = {};
async function loadFunction(name) {
  let handler;
  const context = vm.createContext({
    Request, Response, TextEncoder, crypto,
    Deno: { env: { get: name => name === 'SUPABASE_SERVICE_ROLE_KEY' ? 'service-mock' : 'value-mock' },
      serve: fn => { handler = fn; } },
  });
  const linker = async (specifier, source) => {
    if (mocks[specifier]) {
      const exports = mocks[specifier];
      return new vm.SyntheticModule(Object.keys(exports), function() {
        for (const [key, val] of Object.entries(exports)) this.setExport(key, val);
      }, {context});
    }
    return read(path.resolve(path.dirname(source.identifier),specifier));
  };
  const read = file => new vm.SourceTextModule(stripTypeScriptTypes(fs.readFileSync(file,'utf8')), {context,identifier:file});
  const entry = read(path.join(root,name,'index.ts'));
  await entry.link(linker);
  await entry.evaluate();
  handlers[name] = handler;
}
async function req(fn, body, token) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = 'Bearer ' + token;
  return handlers[fn](new Request('http://fixture.invalid/', { method:'POST',headers, body:JSON.stringify(body) }));
}
let checks = 0;
async function status(fn, body, token, expected) {
  const res = await req(fn,body,token);
  assert.equal(res.status,expected,[fn,body.action ?? '',token ?? 'anonymous',expected].join(' / '));
  checks++;
  return res;
}
(async () => {
  const manage = 'manage-users', upload = 'get-upload-url', stream = 'get-stream-url', del = 'delete-r2-objects';
  for (const fn of [manage,upload,stream,del]) await loadFunction(fn);
  const adminActions = ['approve_user','reject_user','toggle_active','delete_user_permanently','reset_password','approve_password_reset','decline_password_reset'];
  for (const action of adminActions) {
    await status(manage,{action},null,401);
    await status(manage,{action},'member',403);
  }
  await status(manage,{action:'bootstrap_admin'},null,401);
  await status(manage,{action:'bootstrap_admin'},'admin',400);
  await status(manage,{action:'approve_user'},'forged',401);
  for (const actor of ['inactive','pending','forced']) await status(manage,{action:'approve_user'},actor,403);
  await status(manage,{action:'approve_user',user_id:'target'},'admin',200);
  approvedCount = 15;
  await status(manage,{action:'approve_user',user_id:'target'},'admin',400);
  const pass = {action:'complete_mandatory_password_change',current_password:'correct-demo-password',new_password:'new-demo-password'};
  await status(manage,pass,'member',403);
  await status(manage,pass,'expired',403);
  await status(manage,{...pass,current_password:undefined},'forced',400);
  await status(manage,{...pass,current_password:'incorrect'},'forced',401);
  proofId = 'member';
  await status(manage,pass,'forced',401);
  proofId = 'forced';
  revocationError = true;
  await status(manage,pass,'forced',503);
  assert(!actions.some(x => x[0]==='update' && x[2].must_change_password===false));
  assert(!actions.some(x => x[0]==='authUpdate' && x[2].includes('password')));
  revocationError = false;
  await status(manage,pass,'forced',200);
  assert(actions.some(x => x[0]==='authUpdate' && x[1]==='forced' && x[2].includes('password')));
  assert(actions.some(x => x[0]==='revoke' && x[1]==='mock-access' && x[2]==='global'));
  const login = { action:'login_with_identifier',identifier:'mock@example.invalid',password:'correct-demo-password' };
  const reg = { action:'check_registration_availability',email:'mock@example.invalid',mobile_number:'+91 90000 00000' };
  limiter = 'fail';
  await status(manage,login,null,503); await status(manage,reg,null,503);
  limiter = 'deny';
  await status(manage,login,null,429); await status(manage,reg,null,429);
  limiter = 'allow'; proofId = 'member';
  await status(manage,login,null,200); await status(manage,reg,null,200);
  const up = { fileName:'mock.mp3',contentType:'audio/mpeg',fileSizeBytes:512,fileHash:'a'.repeat(64),hasCover:true,coverSizeBytes:128 };
  for (const [fn, body] of [[upload,up],[stream,{audioKey:'audio/known'}],[del,{keys:['audio/mock']}]]) {
    await status(fn,body,null,401);
    await status(fn,body,'forged',401);
    for (const actor of ['inactive','pending','forced']) await status(fn,body,actor,403);
  }
  await status(upload,up,'member',403);
  await status(del,{keys:['audio/mock']},'member',403);
  await status(stream,{audioKey:'audio/known'},'member',200);
  assert(actions.some(x => x[0]==='signed' && x[1].Key==='audio/known' && x[2].expiresIn===7200));
  await status(stream,{audioKey:'private/unknown'},'member',404);
  await status(stream,{coverKey:'covers/mine'},'admin',404);
  refError = true;
  await status(stream,{audioKey:'audio/known'},'member',503);
  refError = false;
  const cover = await (await status(stream,{coverKeys:['covers/song','covers/mine','covers/shared','covers/other']},'member',200)).json();
  assert.deepEqual(Object.keys(cover.coverUrls).sort(),['covers/mine','covers/shared','covers/song']);
  assert(actions.some(x => x[0]==='signed' && x[1].Key==='covers/mine' && x[2].expiresIn===21600));
  stats = { total_songs:5000,total_bytes:0 };
  await status(upload,up,'admin',409);
  stats = { total_songs:0,total_bytes:9799999900 };
  await status(upload,up,'admin',409);
  await status(upload,{action:'get_shared_cover_upload_url',coverSizeBytes:512},'admin',409);
  stats = { total_songs:0,total_bytes:0 };
  await status(upload,{action:'get_shared_cover_upload_url',coverSizeBytes:512},'member',403);
  const sharedCoverRes = await (await status(upload,{action:'get_shared_cover_upload_url',coverSizeBytes:512},'admin',200)).json();
  assert.match(sharedCoverRes.coverKey, /^covers\/[0-9a-f-]{36}\.jpg$/);
  reservationError = true;
  await status(upload,up,'admin',503);
  reservationError = false;
  await status(upload,up,'admin',200);
  duplicateReservation = true;
  await status(upload,up,'admin',409);
  duplicateReservation = false;
  pendingReserved = true;
  const reservedBody = await (await status(upload,up,'admin',409)).json();
  assert.equal(reservedBody.code,'RESERVED');
  assert.equal(reservedBody.canRecoverOwn,true);
  await status(upload,{...up,replaceOwnPending:true},'admin',200);
  pendingReserved = false;
  await status(upload,{action:'get_import_capacity'},'admin',200);
  assert(actions.some(x => x[0]==='signed' && x[1].ContentLength===512 && x[2].signableHeaders.has('content-length') && x[1].IfNoneMatch === '*' && x[2].expiresIn > 0 && x[2].expiresIn <= 900));
  assert(actions.some(x => x[0]==='signed' && x[1].ContentLength===128 && x[2].signableHeaders.has('content-type')));
  await status(del,{keys:['audio/mock','other/mock']},'admin',200);
  assert(actions.some(x => x[0]==='delete' && x[1]==='audio/mock'));
  assert(!actions.some(x => x[0]==='delete' && x[1]==='other/mock'));
  cleanupObjects = ['audio/orphan','audio/page-two','audio/reserved'].map(Key => ({Key, LastModified: new Date('2000-01-01'), Size: 1}));
  forcedReservation = true;
  const removed = await (await status(del,{action:'cleanup_orphans'},'admin',200)).json();
  assert.deepEqual(removed.deleted,['audio/orphan']);
  cleanupObjects = [];
  cleanupCandidates = [{ audio_r2_key: 'audio/retired', cover_r2_key: 'covers/retired' }];
  failingDelete = 'covers/retired';
  const releases = () => actions.filter(([operation]) => operation === 'completed').length;
  const beforeCleanup = releases();
  await status(del,{action:'cleanup_orphans'},'admin',500);
  assert.equal(releases(),beforeCleanup);
  failingDelete = null;
  const beforeRetry = actions.length;
  await status(del,{action:'cleanup_orphans'},'admin',200);
  assert.deepEqual(actions.slice(beforeRetry).filter(([operation]) => operation === 'delete').map(([, key]) => key).sort(),
    ['audio/retired','covers/retired']);
  assert.equal(releases(),beforeCleanup+1);
  const beforeProtected = actions.length;
  const protectedKeys = ['audio/reserved','covers/reserved','audio/page-two','covers/committed'];
  const protectedResult = await (await status(del,{keys:protectedKeys},'admin',200)).json();
  assert.deepEqual(protectedResult.deleted, []);
  assert.deepEqual(protectedResult.skipped, protectedKeys);
  assert(!actions.slice(beforeProtected).some(([type]) => type === 'delete'));
  claimFailure = true;
  const beforeClaimFailure = actions.length;
  await status(del,{keys:['audio/claim-failed']},'admin',500);
  assert(!actions.slice(beforeClaimFailure).some(([type]) => type === 'delete'));
  claimFailure = false;
  acknowledgementFailure = true;
  await status(del,{keys:['audio/unacknowledged']},'admin',500);
  assert.equal(claims.get('audio/unacknowledged'), false);
  acknowledgementFailure = false;
  await status(del,{action:'cleanup_orphans'},'admin',200);
  assert.equal(claims.get('audio/unacknowledged'), true);
  const beforeIdempotent = actions.length;
  await status(del,{keys:['audio/unacknowledged']},'admin',200);
  assert(!actions.slice(beforeIdempotent).some(([type]) => type === 'delete'));
  const config = fs.readFileSync('supabase/config.jsonc','utf8');
  assert.match(config,/"manage-users":\s*\{\s*"verify_jwt": false/);
  for (const fn of [upload,stream,del]) assert.match(config,new RegExp('"' + fn + '":\\s*\\{\\s*"verify_jwt": true'));
  console.log('PASS: ' + checks + ' mocked HTTP status assertions plus authorization, signing, cleanup, quota, session and configuration assertions.');
})().catch(error => { console.error(error); process.exitCode = 1; });
