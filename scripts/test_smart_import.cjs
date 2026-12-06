const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { stripTypeScriptTypes } = require('node:module');
async function load(file, replacements = {}) {
  let js = stripTypeScriptTypes(fs.readFileSync(file, 'utf8'));
  for (const [specifier, target] of Object.entries(replacements)) js = js.replace("'" + specifier + "'", "'" + target + "'");
  return import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
}
const resolved = (name) => require('node:url').pathToFileURL(require.resolve(name)).href;
const sync = n => Buffer.from([n>>21&127,n>>14&127,n>>7&127,n&127]);
function frame(name, value) {
  const size = Buffer.alloc(4); size.writeUInt32BE(value.length);
  return Buffer.concat([Buffer.from(name), size, Buffer.alloc(2), value]);
}
function fixture(index, tags = false, language = 'eng', mood = 'Romantic') {
  const frames = Buffer.alloc(417*10);
  for (let i=0;i<10;i++) Buffer.from([255,251,144,0]).copy(frames,417*i);
  frames.writeUInt32BE(index + 1, frames.length - 8);
  if (!tags) return new File([frames], 'track-'+index+'.mp3',{type:'audio/mpeg'});
  const contents = [
    ...[['TIT2','Synthetic Song'],['TPE1','Alpha'],['TPE1','Beta'],['TPE2','Ensemble'],['TALB','Fixture Album'],['TRCK','3/12'],['TPOS','2/2'],['TCON','Jazz'],['TLAN',language],['TMOO',mood],['TYER','2024']].map(([name,v]) => frame(name,Buffer.from('\x00'+v))),
    frame('APIC',Buffer.concat([Buffer.from('\0image/png\0\x03\0'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jMuoAAAAASUVORK5CYII=','base64')])),
  ];
  const body=Buffer.concat(contents);
  return new File([Buffer.from([73,68,51,3,0,0]),sync(body.length),body,frames], 'tagged.mp3',{type:'audio/mpeg'});
}
(async () => {
  const hashName = 'data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(fs.readFileSync('src/lib/audioHash.ts','utf8'))
    .replace("'@noble/hashes/sha2.js'","'"+resolved('@noble/hashes/sha2.js')+"'")
    .replace("'@noble/hashes/utils.js'","'"+resolved('@noble/hashes/utils.js')+"'")).toString('base64');
  const {extractAudioMetadata} = await load('src/lib/audioMetadata.ts',{'./audioHash':hashName,'music-metadata':resolved('music-metadata')});
  const {computeFileSHA256} = await import(hashName);
  const {readDroppedImport, processImportQueue, selectFitting, retryImport, restoreImportQueue, serializeImportQueue, importPlaylistOrder} = await load('src/lib/smartImport.ts');
  const { asUploadLanguage, getSongMood, buildCatalogueLanguageLookup, classifySong, matchesSongClassification, proposeSongOrganization } = await load('src/lib/songClassification.ts');
  assert.equal(asUploadLanguage(' punjabi '), 'Punjabi');
  assert.equal(asUploadLanguage('Jazz'), undefined);
  assert.equal(getSongMood({ genre: 'Jazz', import_metadata: { mood: 'Chill' } }), 'Chill');
  assert.equal(getSongMood({ genre: 'Romantic', import_metadata: { mood: 'General' } }), 'General');
  assert.equal(getSongMood({ genre: 'DJ' }), 'DJ / Dance');
  assert.equal(getSongMood({ genre: 'Jazz' }), 'General');
  console.log('PASS language normalization, independent mood and embedded genre, and legacy mood labels.');
  const tagged = await extractAudioMetadata(fixture(1,true));
  assert.equal(tagged.title,'Synthetic Song'); assert.equal(tagged.album,'Fixture Album');
  assert.deepEqual(tagged.artists, ['Alpha','Beta']);
  assert.equal(tagged.albumArtist,'Ensemble'); assert.equal(tagged.language,'eng');
  assert.equal(tagged.track,3); assert.equal(tagged.disc,2); assert.equal(tagged.year,2024); assert(tagged.coverBlob.size);
  assert.equal(tagged.genre,'Jazz'); assert(tagged.bitrate > 0); assert(tagged.fileSize > 100);
  const cases = [['hin','Hindi'],['mr','Marathi'],['guj','Gujarati'],['ENG','English'],['pa','Punjabi']];
  const moods = ['Romantic', 'Sad', 'Party'];
  const classificationSource = 'data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(fs.readFileSync('src/lib/songClassification.ts','utf8'))).toString('base64');
  const mockStorage = 'data:text/javascript;base64,' + Buffer.from(
    'export const isSupabaseConfigured=true; export const supabase={functions:{invoke:async()=>({data:{audioUploadUrl:"https://local.invalid/put",audioKey:"audio/synthetic.mp3"}})},from:()=>({insert:row=>({select:()=>({single:async()=>({data:row})})})})};'
  ).toString('base64');
  const mockMetadata = 'data:text/javascript,' + encodeURIComponent('export const compressCoverImage = async blob => blob;');
  const { uploadTrackToR2 } = await load('src/lib/storageService.ts', {'./songClassification':classificationSource,'./audioMetadata':mockMetadata,'./supabase':mockStorage});
  global.XMLHttpRequest = class { upload = {}; status = 200; open() {} setRequestHeader() {} send() { this.onload(); } };
  const saved = [];
  await processImportQueue(Array.from({length:150}, (_, i) => i), async i => {
    const [alias, language] = cases[i % cases.length];
    const mood = moods[i % moods.length];
    const file = fixture(i, true, alias, mood);
    const tags = await extractAudioMetadata(file);
    const detected = classifySong({...tags, path:'Mix/Disc 1/' + file.name}, i === 0 ? { language:'Punjabi' } : {});
    assert.equal(detected.language, i === 0 ? 'Punjabi' : language);
    assert.equal(detected.mood, mood);
    const {song} = await uploadTrackToR2({...tags, ...detected, file, id:String(i), coverBlob:null, status:'Ready',
      importMetadata:{mood:detected.mood, artists:tags.artists, albumArtist:tags.albumArtist, format:tags.format}}, 'local-admin');
    assert.equal(song.language, detected.language); assert.equal(song.genre, 'Jazz');
    assert.equal(song.import_metadata.mood, mood); saved.push(song);
  }, () => false);
  assert.equal(saved.length, 150);
  const overrideBatch = [];
  await processImportQueue(Array.from({length:100}, (_, i) => i), async i => {
    const file = fixture(i, true, cases[i % cases.length][0], 'Sad');
    const tags = await extractAudioMetadata(file);
    const override = i === 99 ? { language:'Marathi', mood:'Chill' } : { language:'Hindi', mood:'Romantic' };
    const detected = classifySong(tags, override);
    const { song } = await uploadTrackToR2({ ...tags, ...detected, file, id:'override-' + i, coverBlob:null, status:'Ready',
      importMetadata:{mood:detected.mood, artists:tags.artists, albumArtist:tags.albumArtist, format:tags.format} }, 'local-admin');
    overrideBatch.push(song);
  }, () => false);
  assert.equal(overrideBatch.filter(song => matchesSongClassification(song,'Hindi','Romantic')).length,99);
  assert.equal(overrideBatch.filter(song => matchesSongClassification(song,'Marathi','Chill')).length,1);
  console.log('PASS 100-song batch override saved as Hindi/Romantic except one explicit track override, using mocked persistence.');
  const hindiSong = saved.find(song => song.language === 'Hindi');
  const lookup = buildCatalogueLanguageLookup([hindiSong]);
  assert.equal(lookup(hindiSong),'Hindi');
  assert.equal(lookup({...hindiSong, album:'Another Album'}),undefined);
  assert.equal(buildCatalogueLanguageLookup([hindiSong,{...hindiSong, language:'Punjabi'}])(hindiSong),undefined);
  assert.equal(saved.filter(song => matchesSongClassification(song,'Hindi')).length, 29);
  assert.equal(saved.filter(song => matchesSongClassification(song,'Hindi','Romantic')).length, 9);
  assert.equal(classifySong({title:'Sessions',artist:'Multilingual Artist'}).language, 'Unknown');
  assert.equal(classifySong({path:'Marathi/Sessions/01.mp3'}).language, 'Marathi');
  assert.equal(classifySong({language:'hin',path:'Marathi/01.mp3'}).language, 'Hindi');
  const missing = {...saved[0], language:'', import_metadata:undefined};
  const repair = proposeSongOrganization(missing,{language:'hin',mood:'Sad'});
  assert.equal(repair.language, 'Hindi'); assert.equal(repair.import_metadata.mood, 'Sad');
  const manual = {...saved[0], language:'Other', import_metadata:{...saved[0].import_metadata,mood:'General',classification:{languageManual:true,moodManual:true}}};
  assert.deepEqual(proposeSongOrganization(manual,{language:'hin',mood:'Sad'}), {});
  assert.equal(proposeSongOrganization({...saved[0],language:' hi '}).language,'Hindi');
  const headerOnly = await extractAudioMetadata(new File([(await fixture(10,true,'hin','Sad').arrayBuffer()).slice(0,1024)], 'header.mp3'),false);
  assert.equal(headerOnly.language,'hin'); assert.equal(headerOnly.mood,'Sad'); assert.equal(headerOnly.fileHash,'');
  console.log('PASS 150 mixed-language uploads through mocked R2/Supabase insert, ID3 mood, combined filters, header-only repair and manual protection.');
  const plain = await extractAudioMetadata(fixture(10));
  assert.equal(plain.title,'track-10'); assert.equal(plain.artist,''); assert.equal(plain.album,'');
  await assert.rejects(() => extractAudioMetadata(new File(['corrupt fixture'], 'bad.mp3')));
  const large = Buffer.alloc(32*1024*1024,72);
  assert.equal(await computeFileSHA256(new Blob([large])),createHash('sha256').update(large).digest('hex'));
  assert.equal(await computeFileSHA256(fixture(2)),await computeFileSHA256(fixture(2)));
  for (const count of [10,49,100,500,1000]) {
    global.gc?.();
    const before = process.memoryUsage().heapUsed, start = performance.now(), hashes = new Set();
    for (let index=0;index<count;index++) hashes.add((await extractAudioMetadata(fixture(index))).fileHash);
    assert.equal(hashes.size,count);
    console.log('PASS '+count+' synthetic MP3s: '+Math.round(performance.now()-start)+' ms; end heap delta '+((process.memoryUsage().heapUsed-before)/1048576).toFixed(1)+' MiB');
  }
  const leaf={name:'sample.mp3',isFile:true,file:resolve=>resolve(fixture(1))};
  function dir(name, entries) { return {name,isDirectory:true,createReader:()=>({readEntries:resolve=>resolve(entries.splice(0,1))})}; }
  const nested=await readDroppedImport([{webkitGetAsEntry:()=>dir('Folder',[dir('Nested',[leaf])])}],[]);
  assert.equal(nested[0].path,'Folder/Nested/sample.mp3');
  assert.deepEqual(selectFitting([4,8,2,3],2,6,x=>x),[4,2]);
  let active=0, peak=0, stopped=false;
  const completed=new Set(), items=Array.from({length:1000},(_,i)=>i);
  const run=async (x)=>{ active++; peak=Math.max(peak,active); await Promise.resolve(); completed.add(x); active--; if (completed.size===20) stopped=true; };
  await processImportQueue(items, run, ()=>stopped);
  assert(completed.size>=20 && completed.size<1000);
  stopped=false;
  await processImportQueue(items.filter(x=>!completed.has(x)),run,()=>stopped);
  assert.equal(completed.size,1000); assert.equal(peak,3);
  const delays=[]; let attempts=0;
  assert.equal(await retryImport(async()=>{if (++attempts<3) throw new Error('network'); return 'saved';},()=>true,async ms=>delays.push(ms)),'saved');
  assert.deepEqual(delays,[750,1500]);
  const stored=serializeImportQueue({ folder:'Folder', rows: [
    { file:fixture(1), coverBlob:new Blob(['cover']), fileHash:'hash-one', status:'Uploading' },
    { savedId:'done', fileHash:'hash-two', status:'Saved', coverBlob:null },
  ]});
  const restored=restoreImportQueue(stored);
  assert.equal(restored.folder,'Folder'); assert.equal(restored.rows[0].status,'Ready');
  assert.equal(restored.rows[0].file,undefined); assert.equal(restored.rows[0].fileHash,'hash-one');
  assert.equal(restored.rows[1].status,'Saved');
  assert.deepEqual(importPlaylistOrder([
    {savedId:'two',selected:true,importMetadata:{track:2}}, {savedId:'one',selected:true,importMetadata:{track:1}},
    {catalogueId:'existing',selected:true}, {catalogueId:'ignored',selected:false}, {savedId:'one',selected:true}
  ],true),['one','two','existing']);
  console.log('PASS persisted queue recovery and playlist ordering/deduplication.');
  console.log('PASS metadata, artwork, corruption, nested scan, SHA-256, capacity, three-worker queue, pause/resume and retry backoff.');
})().catch(error=>{ console.error(error); process.exitCode=1; });
