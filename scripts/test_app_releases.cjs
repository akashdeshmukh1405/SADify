const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');
const { webcrypto, createHash } = require('node:crypto');

async function main() {
  const [apkPath, proofPath] = process.argv.slice(2);
  if (Boolean(apkPath) !== Boolean(proofPath)) throw new Error('Supply both the APK and its release proof');
  const algorithm = { name:'RSASSA-PKCS1-v1_5', modulusLength:2048, publicExponent:Uint8Array.of(1,0,1), hash:'SHA-256' };
  const trusted = await webcrypto.subtle.generateKey(algorithm,true,['sign','verify']);
  const foreign = await webcrypto.subtle.generateKey(algorithm,true,['sign','verify']);
  const publicKey = Buffer.from(await webcrypto.subtle.exportKey('spki',trusted.publicKey)).toString('base64');
  const transitions = [], puts = [], deletions = [];
  let handler;
  let latest = null;
  let telemetryUpserts = 0;
  let lastSignedCmd = null;
  const database = {
    from(table) {
      const query = {
        select: () => query, eq: () => query, or: () => query, lte: () => query, gt: () => query,
        order: () => query, limit: () => query,
        maybeSingle: async () => ({ data: latest, error:null }),
        upsert: async () => ({error:null}),
        then: (resolve) => Promise.resolve({ data: [], error: null }).then(resolve),
      };
      if (table === 'app_installed_versions') query.upsert = async row => {
        assert.equal(row.user_id,'fixture-user');
        telemetryUpserts++;
        return {error:null};
      };
      return query;
    },
    rpc: async (name, params) => {
      transitions.push([name,params]);
      return {data:{apk_key:'releases/fixture.apk'},error:null};
    },
  };
  const ctx = vm.createContext({
    Request, Response, File, FormData, TransformStream, TextEncoder, Uint8Array, atob, crypto:webcrypto,
    Deno:{serve: result => {handler=result;}},
  });
  class PutObjectCommand { constructor(options){ this.options=options; } }
  class DeleteObjectCommand { constructor(options){ this.options=options; } }
  class GetObjectCommand { constructor(options){ this.options=options; } }
  const dependencies = {
    './releaseTrust.ts':{releasePublicKey:publicKey},
    'npm:@aws-sdk/client-s3':{PutObjectCommand,DeleteObjectCommand,GetObjectCommand},
    'npm:@aws-sdk/s3-request-presigner':{getSignedUrl:async (_,cmd,options) => {
      assert.equal(options.expiresIn,300);
      assert.equal(cmd.options.Key,'releases/fixture.apk');
      lastSignedCmd = cmd.options;
      return 'https://fixture.invalid/authorized';
    }},
    '../_shared/r2Client.ts':{
      corsHeaders:{},
      createR2Client:()=>({send: async command => {
        if(command instanceof PutObjectCommand) puts.push(command.options);
        if(command instanceof DeleteObjectCommand) deletions.push(command.options);
      }}),
      getR2BucketName:()=> 'fixture',
      jsonResponse:(data,status=200)=>Response.json(data,{status}),
      verifyCaller: async (request, options) => {
        const token = request.headers.get('Authorization');
        const role = token === 'admin' ? 'admin' : 'user';
        if (!token || token === 'pending') return {ok:false,response:Response.json({}, {status:token?403:401})};
        if (options.requireAdmin && role!=='admin') return {ok:false,response:Response.json({}, {status:403})};
        return {ok:true,ctx:{adminClient:database,role,userId:'fixture-user'}};
      },
    },
  };
  const service = new vm.SourceTextModule(stripTypeScriptTypes(fs.readFileSync('supabase/functions/app-releases/index.ts','utf8')),{context:ctx});
  await service.link(specifier => {
    if (apkPath && specifier === './releaseTrust.ts') {
      return new vm.SourceTextModule(stripTypeScriptTypes(fs.readFileSync('supabase/functions/app-releases/releaseTrust.ts','utf8')),{context:ctx});
    }
    const values = dependencies[specifier];
    return new vm.SyntheticModule(Object.keys(values),function(){
      for (const [key,value] of Object.entries(values)) this.setExport(key,value);
    },{context:ctx});
  });
  await service.evaluate();
  const send = (token, body) => handler(new Request('https://fixture.invalid',{method:'POST',
    headers:{...(token?{Authorization:token}:{}),...(body instanceof FormData?{}:{'Content-Type':'application/json'})},
    body:body instanceof FormData ? body : JSON.stringify(body),
  }));
  const id = '85000000-0000-0000-0000-000000000001';
  const checkArgs = {action:'latest',installedCode:4,installedName:'1.0.3',sdk:37};
  assert.equal((await send('',checkArgs)).status,401);
  assert.equal((await send('pending',checkArgs)).status,403);
  assert.deepEqual(await (await send('member',checkArgs)).json(),{release:null});
  latest = {id, version_code:5, version_name:'1.0.4', min_sdk:26, apk_key:'releases/fixture.apk'};
  assert.equal((await (await send('member',checkArgs)).json()).release.version_code,5);
  const beforeWebTelemetry = telemetryUpserts;
  assert.equal((await send('',{action:'web_latest'})).status,401);
  assert.equal((await send('pending',{action:'web_latest'})).status,403);
  assert.equal((await (await send('member',{action:'web_latest'})).json()).release.version_code,5);
  assert.equal(telemetryUpserts, beforeWebTelemetry, 'web_latest must never overwrite native telemetry');
  const webDlRes = await send('member',{action:'download',id,webDownload:true});
  assert.equal(webDlRes.status,200);
  const webDlBody = await webDlRes.json();
  assert.equal(webDlBody.url,'https://fixture.invalid/authorized');
  assert.equal(webDlBody.expiresIn,300);
  assert.equal(lastSignedCmd.ResponseContentDisposition,'attachment; filename="SADify-v1.0.4.apk"');
  assert.equal(lastSignedCmd.ResponseContentType,'application/vnd.android.package-archive');
    assert.equal((await send('member',{action:'publish',id})).status,403);
    assert.equal((await send('member',{action:'cleanup',id})).status,403);
    assert.equal((await send('member',{action:'set_preview',id,previewUserId:id})).status,403);
    assert.equal((await send('admin',{action:'set_preview',id,previewUserId:'bad-uuid'})).status,400);
    assert.equal((await send('admin',{action:'set_preview',id,previewUserId:id})).status,200);
    assert.equal(transitions.pop()[0],'sadify_set_release_preview');
  assert.equal((await (await send('member',{action:'download',id,installedCode:4,sdk:37})).json()).url,'https://fixture.invalid/authorized');
  latest = null;
  assert.equal((await send('member',{action:'download',id,installedCode:4,sdk:37})).status,404);

  if (apkPath && proofPath) {
    const bytes = fs.readFileSync(apkPath);
    const proofText = fs.readFileSync(proofPath,'utf8');
    const proof = JSON.parse(proofText);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    assert.equal(proof.sha256, sha256);
    async function upload({ role = 'admin', contents = bytes, versionCode = String(proof.versionCode), payload = proofText } = {}) {
      const form = new FormData();
      form.set('apk',new File([contents],'test-release.apk'));
      form.set('proof',payload);
      form.set('versionName',proof.versionName);
      form.set('versionCode',versionCode);
      form.set('notes','Local validation fixture');
      return send(role,form);
    }
    assert.equal((await upload({role:'member'})).status,403);
    assert.equal((await upload({versionCode:String(proof.versionCode+1)})).status,400);
    const tampered = Buffer.from(bytes);
    tampered[64] ^= 1;
    assert.equal((await upload({contents:tampered})).status,422);
    assert.equal((await upload({payload:JSON.stringify({...proof,signature:Buffer.alloc(384).toString('base64')})})).status,422);
    assert.equal(puts.length,0);
    const accepted = await upload();
    assert.equal(accepted.status,201,await accepted.text());
    assert.equal(puts.length,1);
    assert.deepEqual(Buffer.from(puts[0].Body),bytes);
    assert.deepEqual(transitions.map(([,value])=>value.p_action ?? 'reserve'),['reserve','ready']);
    assert.equal(transitions[0][1].p_hash,sha256);
    console.log('PASS actual signed APK and proof accepted as a draft by the real Edge handler and pinned key.');
    console.log('PASS member, version mismatch, altered APK and invalid signature rejected. Database and R2 mocked.');
    return;
  }

  async function form({ signWith=trusted.privateKey, packageId='com.sadify.app', changed=false, enteredCode='5' } = {}) {
    const bytes = Buffer.from('synthetic bytes for proof test');
    const sha256=createHash('sha256').update(bytes).digest('hex');
    const versionName='1.0.4', versionCode=5, minSdk=26;
    const message=new TextEncoder().encode(['SADIFY-APK-1',packageId,versionName,versionCode,minSdk,bytes.length,sha256].join('\n'));
    const signature=Buffer.from(await webcrypto.subtle.sign(algorithm, signWith, message)).toString('base64');
    const result=new FormData();
    result.set('proof',JSON.stringify({versionName,versionCode,minSdk,sha256,signature}));
    result.set('versionName',versionName);
    result.set('versionCode',enteredCode);
    result.set('notes','Local fixture');
    result.set('apk',new File([changed?Buffer.from(bytes).fill(2):bytes],'fixture.apk'));
    return result;
  }
  assert.equal((await send('member',await form())).status,403);
  assert.equal((await send('admin',await form({enteredCode:'6'}))).status,400);
  assert.equal((await send('admin',await form({signWith:foreign.privateKey}))).status,422);
  assert.equal((await send('admin',await form({packageId:'com.fixture.other'}))).status,422);
  assert.equal((await send('admin',await form({changed:true}))).status,422);
  assert.equal(puts.length,0);
  assert.equal((await send('admin',await form())).status,201);
  assert.match(puts[0].Key,/^releases\/[a-f0-9-]+\.apk$/);
  assert.equal(puts[0].IfNoneMatch,'*');
  assert.deepEqual(transitions.map(([,args])=>args.p_action ?? 'reserve'),['reserve','ready']);
  assert.equal((await send('admin',{action:'publish',id,mandatory:true})).status,200);
  assert.equal((await send('admin',{action:'cleanup',id})).status,200);
  assert.equal(deletions.length,1);
  assert.deepEqual(transitions.slice(-3).map(([,args])=>args.p_action),['publish','claim','retire']);

  const { shouldOfferUpdate, isAppleMobileDevice } = await import('data:text/javascript;base64,'+Buffer.from(
    stripTypeScriptTypes(fs.readFileSync('src/lib/appReleases.ts','utf8')).replace(/^import .*;\r?\n/gm,'')
      .replace(/export const SadifyUpdates[\s\S]*?\('SadifyUpdates'\);/,""),
  ).toString('base64'));
  const installed = { versionCode:4, versionName:'1.0.3', sdk:37 };
  const release = { version_code:5,min_sdk:26 };
  assert(shouldOfferUpdate(installed,release,0,1000000,false));
  assert(!shouldOfferUpdate(installed,{...release,version_code:4},0,1000000,false));
  assert(!shouldOfferUpdate(installed,{...release,min_sdk:38},0,1000000,false));
  assert(!shouldOfferUpdate(installed,release,990000,1000000,false));
  assert(shouldOfferUpdate(installed,release,990000,1000000,true));
  assert(isAppleMobileDevice({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', maxTouchPoints: 5 }));
  assert(isAppleMobileDevice({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 5 }));
  assert(!isAppleMobileDevice({ userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/130.0.0.0 Mobile', maxTouchPoints: 5 }));
  assert(!isAppleMobileDevice({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0', maxTouchPoints: 0 }));
  console.log('PASS local mocked release API: authorization, compatible availability, short-lived download, detached proof, package/version mismatch, wrong signer, tampering, draft, publish, and cleanup sequencing.');
  console.log('PASS Android version comparison and optional dismissal logic.');
}
main().catch(error=>{ console.error(error); process.exitCode=1; });
