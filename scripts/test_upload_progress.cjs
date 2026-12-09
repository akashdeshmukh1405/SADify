const assert = require('node:assert/strict');
const fs = require('node:fs');
const { stripTypeScriptTypes } = require('node:module');
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const source = (path) => stripTypeScriptTypes(fs.readFileSync(path, 'utf8'));
const { setImmediate: nextTick } = require('node:timers/promises');

async function main() {
  const { summarizeImportProgress, serializeImportQueue, restoreImportQueue, hasUnfinishedImport, describeImportFailure, failedImportCsv, failedRetryIds } = await import(url(source('src/lib/smartImport.ts')));
  const dependencies = {
    './songClassification': url(source('src/lib/songClassification.ts')),
    './audioMetadata': url('export const compressCoverImage=async(blob)=>blob;'),
    './supabase': url('export const isSupabaseConfigured=true; export const supabase=globalThis.__progressSupabase;'),
  };
  const transfers = [], inserts = [];
  let finishSave;
  globalThis.__progressSupabase = {
    functions: { invoke: async (name, { body }) => ({ data: name === 'get-upload-url' ? {
      audioUploadUrl: 'https://fixture.invalid/audio', audioKey: 'audio/fixture',
      coverUploadUrl: body.hasCover ? 'https://fixture.invalid/cover' : null, coverKey: body.hasCover ? 'covers/fixture' : null,
    } : {} }) },
    from: () => ({ insert: (row) => ({ select: () => ({ single: () => {
      inserts.push(row);
      return new Promise(resolve => { finishSave = () => resolve({ data: { ...row, id: 'saved-song' }, error: null }); });
    } }) }) }),
  };
  global.XMLHttpRequest = class {
    upload = {};
    open(method, address) { assert.equal(method, 'PUT'); this.address = address; }
    setRequestHeader() {}
    send(blob) { this.blob = blob; transfers.push(this); }
    bytes(loaded) { this.upload.onprogress({ loaded }); }
    complete(status) { this.status = status; this.onload(); this.onloadend(); }
    abort() { this.onabort(); this.onloadend(); }
  };
  let service = source('src/lib/storageService.ts');
  for (const [key, value] of Object.entries(dependencies)) service = service.replace("'" + key + "'", "'" + value + "'");
  const { uploadTrackToR2 } = await import(url(service));
  const file = new File([new Uint8Array(800000)], 'fixture.mp3', { type: 'audio/mpeg' });
  const coverBlob = new Blob([new Uint8Array(200000)], { type: 'image/jpeg' });
  const staged = { id: 'fixture', file, coverBlob, title: 'Fixture', artist: 'Fixture Artist', album: '',
    genre: 'Jazz', language: 'Hindi', importMetadata: { mood: 'Romantic', artists: [], albumArtist: '', format: 'mp3' },
    durationSeconds: 30, fileHash: 'fixture', selected: true, size: file.size, coverSize: coverBlob.size, status: 'Uploading' };
  const events = [];
  const job = uploadTrackToR2(staged, 'fixture-admin', transfer => events.push(transfer));
  const summary = () => summarizeImportProgress([{ ...staged, transfer: events.at(-1), transferredBytes: events.reduce((sum, event) => sum + event.sentBytes, 0) }]);
  await nextTick();
  assert.match(transfers[0].address, /cover$/);
  transfers[0].bytes(100000);
  assert.equal(events.at(-1).stage, 'Uploading artwork'); assert.equal(summary().percent, 10);
  transfers[0].complete(200);
  await nextTick();
  transfers[1].bytes(400000);
  assert.equal(events.at(-1).stage, 'Uploading audio');
  assert.equal(summary().uploadedBytes, 600000); assert.equal(summary().remainingBytes, 400000);
  assert.equal(summary().percent, 60);
  transfers[1].bytes(800000);
  assert.equal(summary().percent, 99);
  transfers[1].complete(200);
  await nextTick();
  assert.equal(events.at(-1).stage, 'Saving metadata'); assert.equal(summary().percent, 99);
  assert.equal(events.reduce((bytes, event) => bytes + event.sentBytes, 0), 1000000);
  assert.equal(inserts[0].language, 'Hindi'); assert.equal(inserts[0].import_metadata.mood, 'Romantic');
  assert.equal(inserts[0].genre, 'Jazz'); assert.equal(inserts[0].cover_size_bytes, 200000);
  finishSave();
  await job;
  assert.equal(summarizeImportProgress([{ ...staged, status: 'Saved' }]).percent, 100);

  const resumed = [];
  const resumeJob = uploadTrackToR2(staged, 'fixture-admin', transfer => resumed.push(transfer));
  await nextTick(); transfers[2].complete(412);
  await nextTick(); transfers[3].complete(412);
  await nextTick();
  assert.equal(resumed.at(-1).uploadedBytes, 1000000);
  assert(resumed.every(({ sentBytes }) => sentBytes === 0));
  finishSave(); await resumeJob;

  for (const artwork of [coverBlob, null]) {
    const controller = new AbortController();
    const cancelled = uploadTrackToR2({ ...staged, coverBlob: artwork }, 'fixture-admin', undefined, controller.signal);
    await nextTick();
    controller.abort();
    await assert.rejects(cancelled, { name: 'AbortError' });
  }
  assert.equal(inserts.length, 2);
  const failed = summarizeImportProgress([{ ...staged, status: 'Error', transfer: events.at(-1) }, { ...staged, status: 'Duplicate Skipped' }]);
  assert.equal(failed.percent, 99); assert.equal(failed.failed, 1); assert.equal(failed.duplicates, 1);
  assert.equal(failed.queued, 0); assert.equal(failed.uploading, 0);
  const saved = { ...staged, status: 'Saved', transferredBytes: 1000000 };
  const duplicate = { ...staged, status: 'Duplicate Skipped', selected: false, catalogueDuplicate: true, transferredBytes: 700000 };
  const queued = { ...staged, status: 'Ready' };
  const terminal = serializeImportQueue({ rows: [...Array(88).fill(saved), ...Array(88).fill(duplicate)] });
  assert.equal(restoreImportQueue(terminal), null);
  assert.equal(hasUnfinishedImport([saved, duplicate]), false);
  assert.equal(summarizeImportProgress([queued]).percent, 0);
  assert.equal(summarizeImportProgress([queued]).uploadedBytes, 0);
  const allDuplicates = summarizeImportProgress([duplicate, duplicate]);
  assert.equal(allDuplicates.allAlreadyExist, true);
  assert.equal(allDuplicates.selected, 2); assert.equal(allDuplicates.duplicates, 2);
  assert.equal(allDuplicates.percent, 0); assert.equal(allDuplicates.saved, 0);
  assert.equal(allDuplicates.totalBytes, 0); assert.equal(allDuplicates.uploadedBytes, 0);
  const mixed = summarizeImportProgress([duplicate, saved]);
  assert.equal(mixed.percent, 100); assert.equal(mixed.totalBytes, 1000000);
  assert.equal(mixed.uploadedBytes, 1000000); assert.equal(mixed.saved, 1);
  assert.equal(mixed.selected, 2); assert.equal(mixed.duplicates, 1);
  const interrupted = { ...staged, reservationAudioKey: 'audio/fixture', transferredBytes: 400000, transfer: events.at(-1) };
  const recovered = restoreImportQueue(serializeImportQueue({ rows: [saved, interrupted, duplicate] }));
  assert.equal(recovered.rows[1].status, 'Ready'); assert.equal(recovered.rows[1].file, undefined);
  assert.equal(recovered.rows[1].transfer, undefined); assert.equal(recovered.rows[1].reservationAudioKey, 'audio/fixture');
  assert.equal(summarizeImportProgress(recovered.rows).uploadedBytes, 1400000);
  assert.equal(summarizeImportProgress(recovered.rows).percent, 50);
  assert.equal(summarizeImportProgress(recovered.rows).queued, 1);
  assert.equal(summarizeImportProgress([{ ...saved, transferredBytes: undefined }]).uploadedBytes, 0);
  const failedAudio = { ...staged, coverBlob: null, coverSize: 0 };
  const failures = [];
  for (const scenario of ['network', 'expired', 'database', 'unique', 'ambiguous']) {
    let doneSaving;
    const committed = scenario === 'ambiguous';
    globalThis.__progressSupabase.from = () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: committed ? { id: 'reconciled-song' } : null }) }) }),
      insert: () => ({ select: () => ({
        single: () => new Promise((resolve) => { doneSaving = resolve; }),
      }) }),
    });
    const observed = [];
    const attempt = uploadTrackToR2(failedAudio, 'fixture-admin', (event) => observed.push(event));
    const outcome = attempt.catch((error) => error);
    await nextTick();
    const request = transfers.at(-1);
    if (scenario === 'network') {
      request.bytes(32000);
      request.onerror(); request.onloadend();
    } else if (scenario === 'expired') {
      request.responseText = '<Error><Code>RequestExpired</Code><Message>Request has expired https://test.invalid/?X-Amz-Signature=SIGNATURE_FIXTURE</Message></Error>';
      request.complete(403);
    } else {
      request.complete(200);
      await nextTick();
      doneSaving({ error: {
        code: scenario === 'unique' ? '23505' : '23514',
        message: 'Catalogue constraint rejected this song',
        details: 'password=DB_SECRET_FIXTURE',
      }, status: 409 });
    }
    const result = await outcome;
    if (committed) {
      assert.equal(result.song.id, 'reconciled-song');
      continue;
    }
    assert.equal(observed.at(-1).stage, ['network','expired'].includes(scenario) ? 'Uploading audio' : 'Saving metadata');
    assert.equal(result.code, { network: 'TRANSPORT_ERROR', expired: 'RequestExpired', database: '23514', unique: '23505' }[scenario]);
    failures.push({ ...failedAudio, id: scenario, path: 'Hindi/' + scenario + '.mp3', status: 'Error',
      failure: { stage: observed.at(-1).stage, reason: result.message } });
  }
  const invalid = { ...failedAudio, id: 'invalid', path: 'Hindi/corrupt.mp3', status: 'Invalid File', selected: false,
    reason: 'Corrupt MP3' };
  const persisted = serializeImportQueue({ rows: [saved, ...failures, invalid] });
  assert.doesNotMatch(persisted, /SIGNATURE_FIXTURE|DB_SECRET_FIXTURE|https:\/\/test\.invalid/);
  const restoredFailures = restoreImportQueue(persisted).rows;
  assert.equal(describeImportFailure(restoredFailures[2]).stage, 'Uploading audio');
  assert.match(describeImportFailure(restoredFailures[2]).reason, /HTTP 403.*RequestExpired.*URL redacted/);
  assert.equal(restoreImportQueue(serializeImportQueue({ rows: [invalid] })).rows[0].status, 'Invalid File');
  assert.equal(describeImportFailure(invalid).stage, 'Validating audio');
  assert.deepEqual(failedRetryIds([saved, ...failures, invalid]), ['network','expired','database','unique']);
  assert.deepEqual(failedRetryIds(restoredFailures), []);
  const csv = failedImportCsv([saved, { ...failures[0], title: '=cmd(),"two"' }, ...failures.slice(1), invalid]);
  assert.match(csv, /"'=cmd\(\),""two""","network.mp3"/);
  assert.match(csv, /"corrupt.mp3".*"Validating audio"/);
  assert.doesNotMatch(csv, /SIGNATURE_FIXTURE|DB_SECRET_FIXTURE|Hindi\//);
  const partial = summarizeImportProgress([
    ...Array.from({ length: 41 }, (_, i) => ({ ...saved, size: i ? 4440000 : 4270000, coverSize: 0 })),
    ...Array.from({ length: 3 }, (_, i) => ({ ...failures[0], size: i ? 4500000 : 4760000, transferredBytes: 0 })),
  ]);
  assert.deepEqual([partial.saved, partial.failed, partial.percent], [41, 3, 92]);
  console.log('PASS: mocked interrupted transport, expired signed URL, database rejection, unique constraint classification, ambiguous commit recovery, redacted persistence/CSV, and 41/3 partial batch.');
  console.log('PASS: terminal snapshots discarded; duplicates excluded from saved counts and bytes; mixed batches, fresh batches and interrupted recovery.');
  console.log('PASS: actual XHR byte events for artwork/audio, saving capped at 99%, 100% after commit, persisted Hindi/Romantic, resumable reuse, and cancellation in both transfers. Supabase and R2 mocked.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
