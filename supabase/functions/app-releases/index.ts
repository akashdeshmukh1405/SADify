import { releasePublicKey } from './releaseTrust.ts';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from 'npm:@aws-sdk/client-s3';
import { getSignedUrl } from 'npm:@aws-sdk/s3-request-presigner';
import { corsHeaders, createR2Client, getR2BucketName, jsonResponse, verifyCaller } from '../_shared/r2Client.ts';

const maxApkBytes = 16 * 1024 * 1024;
const fields = 'id,version_name,version_code,min_sdk,apk_size,sha256,notes,mandatory,status,published_at,created_at,preview_user_id';
const int = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 2147483647;
const validId = (id: unknown): id is string =>
  typeof id === 'string' && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id);
const fromBase64 = (value: string) => Uint8Array.from(atob(value), char => char.charCodeAt(0));
const asHex = (value: ArrayBuffer) => Array.from(new Uint8Array(value), byte => byte.toString(16).padStart(2,'0')).join('');

async function readForm(req: Request) {
  let size = 0;
  const stream = req.body?.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, out) {
      size += chunk.length;
      if (size > maxApkBytes + 65536) throw new Error('Request too large');
      out.enqueue(chunk);
    },
  }));
  return new Response(stream, { headers: { 'Content-Type': req.headers.get('Content-Type') ?? '' } }).formData();
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status:204, headers:corsHeaders });
  if (req.method !== 'POST') return jsonResponse({error:'Method not allowed'},405);
  const upload = (req.headers.get('Content-Type') ?? '').startsWith('multipart/form-data');
  const caller = await verifyCaller(req, { requireAdmin: upload });
  if (!caller.ok) return caller.response;
  const { adminClient:db, role, userId } = caller.ctx;
  try {
    if (upload) {
      const form = await readForm(req);
      const apk = form.get('apk'), proof = form.get('proof'), notes = form.get('notes');
      if (!(apk instanceof File) || !apk.size || apk.size > maxApkBytes ||
          typeof proof !== 'string' || proof.length > 4096 || typeof notes !== 'string' || notes.length > 5000) {
        return jsonResponse({error:'APK and release proof required. APK limit is 16 MiB.'},400);
      }
      const { versionName, versionCode, minSdk, sha256, signature } = JSON.parse(proof);
      if (typeof versionName !== 'string' || !/^\d{1,12}\.\d{1,12}\.\d{1,12}$/.test(versionName) ||
          !int(versionCode) || !int(minSdk) || minSdk < 26 || minSdk > 100 ||
          typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256) || typeof signature !== 'string' ||
          form.get('versionName') !== versionName || form.get('versionCode') !== String(versionCode)) {
        return jsonResponse({error:'Entered version does not match release proof'},400);
      }
      const key = await crypto.subtle.importKey('spki', fromBase64(releasePublicKey),
        {name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
      const statement = new TextEncoder().encode(['SADIFY-APK-1','com.sadify.app',versionName,versionCode,minSdk,apk.size,sha256].join('\n'));
      if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,fromBase64(signature),statement)) {
        return jsonResponse({error:'Release proof does not match the trusted signing key'},422);
      }
      const bytes = await apk.arrayBuffer();
      if (asHex(await crypto.subtle.digest('SHA-256',bytes)) !== sha256) return jsonResponse({error:'APK checksum mismatch'},422);
      const id = crypto.randomUUID();
      const {error: reserveError} = await db.rpc('sadify_reserve_release',{
        p_id:id,p_code:versionCode,p_name:versionName,p_sdk:minSdk,p_size:apk.size,p_hash:sha256,p_notes:notes,
      });
      if (reserveError) return jsonResponse({error:'Version is already used or too low, or storage quota was exceeded'},409);
      await createR2Client().send(new PutObjectCommand({ Bucket:getR2BucketName(),Key:'releases/'+id+'.apk',
        ContentLength:apk.size,ContentType:'application/vnd.android.package-archive',Body:new Uint8Array(bytes),IfNoneMatch:'*' }));
      const {error} = await db.rpc('sadify_release_transition',{p_id:id,p_action:'ready'});
      return error ? jsonResponse({error:'Upload needs administrator cleanup before another attempt'},503) : jsonResponse({id},201);
    }

    const body = await req.json();
    if (body?.action === 'latest') {
      if (!int(body.sdk) || !int(body.installedCode) || typeof body.installedName !== 'string' ||
          body.installedName.length < 1 || body.installedName.length > 48) return jsonResponse({error:'Invalid installed version'},400);
      const {data,error} = await db.from('app_releases').select(fields)
        .or(`status.eq.published,and(status.eq.draft,preview_user_id.eq.${userId})`)
        .lte('min_sdk',body.sdk).gt('version_code',body.installedCode).order('version_code',{ascending:false}).limit(1).maybeSingle();
      if (error) return jsonResponse({error:'Update check unavailable'},503);
      // This is client-reported telemetry, never an authorization signal.
      await db.from('app_installed_versions').upsert({user_id:userId, version_code:body.installedCode,
        version_name:body.installedName, reported_at:new Date().toISOString()});
      return jsonResponse({release:data});
    }
    if (body?.action === 'web_latest') {
      const {data,error} = await db.from('app_releases').select(fields)
        .or(`status.eq.published,and(status.eq.draft,preview_user_id.eq.${userId})`)
        .order('version_code',{ascending:false}).limit(1).maybeSingle();
      return error ? jsonResponse({error:'Update check unavailable'},503) : jsonResponse({release:data});
    }
    if (body?.action === 'download') {
      const webDownload = body.webDownload === true;
      if (!validId(body.id) || (!webDownload && (!int(body.installedCode) || !int(body.sdk)))) {
        return jsonResponse({error:'Invalid release request'},400);
      }
      let query = db.from('app_releases').select('apk_key,version_name').eq('id',body.id)
        .or(`status.eq.published,and(status.eq.draft,preview_user_id.eq.${userId})`);
      if (!webDownload) query = query.gt('version_code',body.installedCode).lte('min_sdk',body.sdk);
      const {data,error} = await query.maybeSingle();
      if (error || !data) return jsonResponse({error:'Release is no longer available'},404);
      const safeVersion = String(data.version_name ?? '').replace(/[^0-9A-Za-z._-]/g, '') || 'latest';
      const url = await getSignedUrl(createR2Client(),new GetObjectCommand({
        Bucket:getR2BucketName(),
        Key:data.apk_key,
        ...(webDownload ? {
          ResponseContentDisposition: `attachment; filename="SADify-v${safeVersion}.apk"`,
          ResponseContentType: 'application/vnd.android.package-archive',
        } : {}),
      }),{expiresIn:300});
      return jsonResponse({url,expiresIn:300});
    }
    if (role !== 'admin') return jsonResponse({error:'Active administrator required'},403);
    if (body?.action === 'history') {
      const page = Number.isInteger(body.page) && body.page >= 0 && body.page < 10000 ? body.page : 0;
      const [releases,versions,testers] = await Promise.all([
        db.from('app_releases').select(fields).order('version_code',{ascending:false}).range(page*30,page*30+29),
        db.from('app_installed_versions').select('version_name,version_code,reported_at,users!inner(display_name,is_active,status)')
          .eq('users.is_active',true).eq('users.status','approved').order('reported_at',{ascending:false}),
        db.from('users').select('id,display_name,email,role').eq('status','approved').eq('is_active',true).eq('must_change_password',false).order('display_name'),
      ]);
      return releases.error || versions.error || testers.error ? jsonResponse({error:'Release history unavailable'},503) :
        jsonResponse({releases:releases.data,versions:versions.data,testers:testers.data ?? []});
    }
    if (body?.action === 'set_preview') {
      if (!validId(body?.id) || (body.previewUserId !== null && body.previewUserId !== undefined && !validId(body.previewUserId))) {
        return jsonResponse({error:'Invalid preview target'},400);
      }
      const {error} = await db.rpc('sadify_set_release_preview',{p_id:body.id,p_preview_user_id:body.previewUserId ?? null});
      return error ? jsonResponse({error:'Preview target requires a draft release and an active approved user'},409) : jsonResponse({ok:true});
    }
    if (!validId(body?.id) || !['publish','withdraw','cleanup'].includes(body?.action)) return jsonResponse({error:'Invalid release action'},400);
    const {data,error} = await db.rpc('sadify_release_transition',{
      p_id:body.id,p_action:body.action === 'cleanup' ? 'claim' : body.action,p_mandatory:body.mandatory === true,
    });
    if (error) return jsonResponse({error:'Release state or version does not allow this action'},409);
    if (body.action === 'cleanup') {
      await createR2Client().send(new DeleteObjectCommand({Bucket:getR2BucketName(),Key:data.apk_key}));
      const retired = await db.rpc('sadify_release_transition',{p_id:body.id,p_action:'retire'});
      if (retired.error) return jsonResponse({error:'Cleanup must be retried'},503);
    }
    return jsonResponse({ok:true});
  } catch {
    return jsonResponse({error:'Release request failed. Check the inputs and try again.'},503);
  }
});
