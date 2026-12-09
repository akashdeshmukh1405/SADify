const fixture = String.raw`
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {AppShell} from '/src/components/layout/AppShell.tsx';
import {FullPlayerModal} from '/src/components/player/FullPlayerModal.tsx';
import {AddToPlaylistModal} from '/src/components/playlists/AddToPlaylistModal.tsx';
import {HomeDashboard} from '/src/pages/HomeDashboard.tsx';
import {AllSongsScreen} from '/src/pages/AllSongsScreen.tsx';
import {DownloadsScreen} from '/src/pages/DownloadsScreen.tsx';
import {AdminDashboard} from '/src/pages/AdminDashboard.tsx';
import {runCatalogueDeletion} from '/src/lib/catalogueDeletion.ts';
import {AutoOrganizeLibrary} from '/src/components/admin/AutoOrganizeLibrary.tsx';
import {SmartBulkImport} from '/src/components/admin/SmartBulkImport.tsx';
import {SearchScreen} from '/src/pages/SearchScreen.tsx';
import {PlaylistsScreen} from '/src/pages/PlaylistsScreen.tsx';
import {NavigationProvider,useNavigation} from '/src/context/NavigationContext.tsx';
import {PlayerProvider} from '/src/context/PlayerContext.tsx';
import {PlaylistModalProvider} from '/src/context/PlaylistModalContext.tsx';
import '/src/index.css';
import {nativeAudioBridge} from '/src/lib/nativeAudioBridge.ts';
window.__playerState=()=>nativeAudioBridge.getCurrentState();
const owner='fixture-member';
window.__user={id:owner,display_name:'Aarohi',role:'user',is_active:true,status:'approved'};
window.__calls={studio:0,download:0,playlist:0};
window.__shared={creates:0, failDownload:true, rows:[{id:'fixture-shared',name:'Evening Focus',description:'Curated evening tracks',language:'Marathi',category:'Chill',revision:0,cover_song_id:null,song_ids:['fixture-0','fixture-2']}]};
window.__uploadTest={ puts:[], inserts:[], catalogue:[], commits:[] };
window.XMLHttpRequest=class {
 upload={};
 open(method,url){this.requestUrl=url;}
 setRequestHeader(){}
 send(blob){this.blob=blob;window.__uploadTest.puts.push(this);}
 abort(){this.onabort();this.onloadend();}
};
const rate=8000, frames=30*rate, pcm=new ArrayBuffer(44+frames*2), v=new DataView(pcm);
function put(offset,text){new Uint8Array(pcm).set(new TextEncoder().encode(text),offset);}
put(0,'RIFF');v.setUint32(4,36+frames*2,true);put(8,'WAVE');put(12,'fmt ');v.setUint32(16,16,true);
v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);
v.setUint16(32,2,true);v.setUint16(34,16,true);put(36,'data');v.setUint32(40,frames*2,true);
const audio=URL.createObjectURL(new Blob([pcm],{type:'audio/wav'}));
function art(i){
 const c=document.createElement('canvas');c.width=c.height=240;const ctx=c.getContext('2d');
 const gradient=ctx.createLinearGradient(0,0,240,240);
 gradient.addColorStop(0,['#ab624f','#6f739f','#367e66','#305c8a','#ac8346'][i%5]);gradient.addColorStop(1,'#151d1a');
 ctx.fillStyle=gradient;ctx.fillRect(0,0,240,240);
 for(let j=0;j<9;j++){ctx.strokeStyle='#ffffff35';ctx.beginPath();ctx.ellipse(155,118,30+j*9,77+j*2,0.45,0,Math.PI*2);ctx.stroke();}
 ctx.fillStyle='#eee';ctx.font='bold 16px system-ui';ctx.fillText('LOCAL FIXTURE',18,215);return c.toDataURL();
}
const initialSongs=Array.from({length:44},(_,i)=>({id:'fixture-'+i,title:['Malhar Sessions','First Rain','Sahyadri Nights','Konkan Coast'][i%4]+(i>3?' '+i:''),
 artist:['Asha','Anaya','Ishaan'][i%3],album:'Local Sessions',language:i===0?'mar':'Marathi',genre:i%2?'Folk':'Acoustic',import_metadata:i===0?{mood:'Chill'}:{mood:'General'},
 duration_seconds:30,audio_r2_key:'',cover_r2_key:null,cover_url:art(i),stream_url:audio,file_size_bytes:frames*2,file_hash:'fixture-'+i,
 created_at:new Date(Date.UTC(2026,0,1)+86400000*(44-i)).toISOString()}));
const record=song=>({userId:owner,song,downloadedAt:'2026-02-01',totalBytes:frames*2,storageBackend:'web-indexeddb'});
const playlist={id:'fixture-list',owner_id:owner,name:'Evening Rotation',description:null,cover_r2_key:null,song_ids:['fixture-2'],created_at:'2026-02-01'};
function Routes(){
 const {currentScreen,navigate}=useNavigation();window.__open=navigate;
 const Screen=({HomeDashboard,AllSongsScreen,DownloadsScreen,SearchScreen,PlaylistsScreen,UploadSongsScreen:SmartBulkImport,AdminDashboard:AutoOrganizeLibrary,ProfileScreen:AdminDashboard})[currentScreen]||HomeDashboard;
 return React.createElement(React.Fragment,null,React.createElement(AppShell,null,React.createElement(Screen)),React.createElement(FullPlayerModal),React.createElement(AddToPlaylistModal));
}
function Fixture(){
 const [songs,setSongs]=useState(initialSongs);
 window.__replaceSongs=setSongs;
 const [favorites,setFavorites]=useState(['fixture-1']);const [lists,setLists]=useState([playlist]);
 const [records,setRecords]=useState([record(initialSongs[0])]);const [history,setHistory]=useState(['fixture-0','fixture-2']);
 window.__history=setHistory;
 window.__uploadFixture=(ids=[0])=>{
   const input=document.querySelector('main input[accept^="audio/"]');
   const files=new DataTransfer();
   for(const id of ids){
     const sample=pcm.slice(0);new DataView(sample).setInt16(sample.byteLength-2,id,true);
     files.items.add(new File([sample],'Fixture audio '+id+'.wav',{type:'audio/wav'}));
   }
   input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}));
 };
 const [downloadErrors,setDownloadErrors]=useState({});
 const download=async song=>{window.__calls.download++;setRecords(old=>[...old,record(song)]);};
 window.__bulk ??= {catalogueCalls:[], cleanupCalls:[], blocked:true};
 const deleteCatalogueSongs=(items,progress)=>runCatalogueDeletion(items,{
   authorized:()=>window.__user.role==='admin',
   deleteRows:async (targets)=>{
     window.__bulk.catalogueCalls.push(targets.map(song=>song.id));
     const blockedIds=targets.filter(song=>window.__bulk.blocked&&song.id==='fixture-0').map(song=>song.id);
     return {deleted:targets.filter(song=>!blockedIds.includes(song.id)),blockedIds};
   },
   removeFromLibrary:ids=>setSongs(previous=>previous.filter(song=>!ids.includes(song.id))),
   cleanup:async keys=>{window.__bulk.cleanupCalls.push(keys);},progress,
 });
 window.__lib={deleteCatalogueSongs,refreshLibrary:async()=>setSongs(previous=>previous.map(song=>({...song,...window.__repair?.[song.id]}))),storageStats:{total_bytes:0,total_songs:44,max_songs:5000,quota_bytes:9800000000},songs,playlists:lists,recentlyPlayedIds:history,favoritesByUser:{[owner]:favorites},loading:false,songRequests:[],
   recordRecentlyPlayed:()=>{},toggleFavoriteForUser:(_,id)=>setFavorites(old=>old.includes(id)?old.filter(x=>x!==id):[...old,id]),
   addSongsToPlaylistBatch:async(id,ids)=>setLists(old=>old.map(p=>id===p.id?{...p,song_ids:[...new Set([...p.song_ids,...ids])]}:p)),
   addSongToPlaylists:async(ids,id)=>{window.__calls.playlist++;setLists(old=>old.map(p=>ids.includes(p.id)?{...p,song_ids:[...new Set([...p.song_ids,id])]}:p));return {addedPlaylistIds:ids};}};
 window.__downloads={downloads:records,downloadStates:{},loadingDownloads:false,isPersistentStorage:true,totalDownloadedBytes:records.length*frames*2,
   isDownloaded:id=>records.some(r=>r.song.id===id),getDownloadState:id=>({progressPct:0,status:records.some(r=>r.song.id===id)?'downloaded':downloadErrors[id]?'failed':'idle'}),
   downloadSong:download,downloadPlaylist:async values=>{for(const s of values){if(records.some(r=>r.song.id===s.id))continue;if(window.__shared.failDownload){window.__shared.failDownload=false;setDownloadErrors(old=>({...old,[s.id]:true}));}else await download(s);}}};
 return React.createElement(NavigationProvider,{initialScreen:'HomeDashboard'},React.createElement(PlayerProvider,null,React.createElement(PlaylistModalProvider,null,React.createElement(Routes))));
}
createRoot(document.querySelector('#fixture')).render(React.createElement(Fixture));
`;
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const root = process.cwd();
const cache = path.join(root, 'node_modules', '.cache');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const bin = [process.env.SADIFY_TEST_BROWSER,'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe','C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].find(value => value && fs.existsSync(value));
const stub = {
  AuthContext: "export const useAuth=()=>({user:window.__user,isAdmin:window.__user.role==='admin',isOfflineSession:false});",
  LibraryContext: "export const useLibrary=()=>window.__lib;",
  DownloadContext: "export const useDownloads=()=>window.__downloads;",
  SoundStudioContext: "export const useSoundStudio=()=>({settings:{masterEnabled:false,presetId:'normal',vibeMode:'original',customPresets:[]},openStudio:()=>window.__calls.studio++});",
  database: "export const fetchSongs=async()=>window.__lib.songs;export const searchSongs=async(q)=>window.__lib.songs.filter(s=>s.title.toLowerCase().includes(q.toLowerCase()));",
  UserAnalyticsSection: 'export const UserAnalyticsSection=()=>null;',
  SystemDiagnosticsModal: 'export const SystemDiagnosticsModal=()=>null;',
  organizeLibrary: 'export const readCatalogueAudioTags=async()=>({language:"hin",mood:"Romantic"});export const applySongOrganization=async(song,updates)=>{(window.__repair??={})[song.id]=updates;return true;};',
  offlineStorage: "export const peekOfflineCoverUrl=(owner,id)=>window.__downloads.downloads.find(r=>r.userId===owner&&r.song.id===id)?.song.cover_url??null;export const resolveOfflineMediaUrls=async(owner,id)=>({audioUrl:window.__downloads.downloads.find(r=>r.userId===owner&&r.song.id===id)?.song.stream_url??null,coverUrl:peekOfflineCoverUrl(owner,id)});",
  supabase: "const q={select:()=>q,gt:()=>q,order:()=>q,limit:()=>q,range:()=>q,in:async(_key,hashes)=>({data:window.__uploadTest.catalogue.filter(song=>hashes.includes(song.file_hash))}),\nabortSignal:async()=>({error:null,data:[{song_id:'fixture-2',play_count:8}]}),\ninsert:row=>({select:()=>({single:()=>new Promise(resolve=>{\nconst index=window.__uploadTest.inserts.push(row);window.__uploadTest.commit=()=>{const song={...row,id:'fixture-upload-'+index,created_at:new Date().toISOString()};window.__uploadTest.catalogue.push(song);resolve({data:song});};window.__uploadTest.commits.push(window.__uploadTest.commit);\n})})})};\nexport const isSupabaseConfigured=true;\nexport const supabase={rpc:(name,args)=>name==='sadify_list_shared_playlists'?{range:async()=>({data:window.__shared.rows.map(x=>({...x,song_ids:[...x.song_ids]}))})}:Promise.resolve((()=>{const row=window.__shared.rows.find(x=>x.id===args.p_playlist);if(!row)return{error:{message:'Unknown fixture playlist'}};row.song_ids=[...new Set(args.p_revision==null?[...row.song_ids,...args.p_songs]:args.p_songs)];return {error:null};})()),functions:{invoke:async(name,{body}={})=>({data:name==='app-releases'?{releases:[],versions:[]}:name!=='get-upload-url'?{}:body.action==='get_import_capacity'?\n{total_songs:44,total_bytes:0,pending_songs:0,pending_bytes:0,max_songs:5000,max_bytes:9800000000,resumable_attempts:[]}:\n{audioUploadUrl:'https://fixture.invalid/upload',audioKey:'audio/fixture-upload',coverKey:null,coverUploadUrl:null}})},from:(table)=>table==='shared_playlists'?{upsert:async row=>{if(!window.__shared.rows.some(item=>item.id===row.id)){window.__shared.creates++;window.__shared.rows.push({...row,revision:0,song_ids:[]});}return {error:null};},update:values=>({eq:async(key,id)=>{Object.assign(window.__shared.rows.find(row=>row.id===id),values);return {error:null};}}),delete:()=>({eq:async(key,id)=>{window.__shared.rows=window.__shared.rows.filter(row=>row.id!==id);return {error:null};}})}:q};",
};
let server,browser,profile,socket;
async function until(check,label){
 for(let attempt=0;attempt<100;attempt++){try{const value=await check();if(value)return value;}catch{}await wait(100);}
 throw new Error('Timed out: '+label);
}
(async()=>{
 assert(bin,'An installed Chromium browser is required');
 fs.mkdirSync(cache,{recursive:true});profile=fs.mkdtempSync(path.join(cache,'sadify-ui-browser-'));
 const {createServer}=await import('vite');const react=(await import('@vitejs/plugin-react')).default;
 server=await createServer({root,configFile:false,server:{host:'127.0.0.1',port:0,hmr:false},plugins:[react(),{
   name:'sadify-local-test',
   enforce:'pre',
   resolveId(id){if(id==='virtual:sadify-fixture')return id;const name=id.split('/').at(-1);if(Object.hasOwn(stub,name))return '\0sadify:'+name;},
   load(id){if(id==='virtual:sadify-fixture')return fixture;if(id.startsWith('\0sadify:'))return stub[id.slice(8)];},
   configureServer(vite){vite.middlewares.use('/fixture',(_req,res)=>{
     res.setHeader('Content-Type','text/html');
     res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><div id="fixture"></div><script type="module" src="/@id/virtual:sadify-fixture"></script>');
   });}
 }]});
 await server.listen();
 browser=spawn(bin,['--headless=new','--no-first-run','--autoplay-policy=no-user-gesture-required','--disable-background-networking','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore',windowsHide:true});
 const port=await until(()=>Number(fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0]),'browser');
 const targets=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 socket=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);
 await new Promise((ok,fail)=>{socket.addEventListener('open',ok,{once:true});socket.addEventListener('error',fail,{once:true});});
 let serial=0;const pending=new Map();
 socket.addEventListener('message',({data})=>{const msg=JSON.parse(data);const done=pending.get(msg.id);if(done){pending.delete(msg.id);msg.error?done.reject(new Error(msg.error.message)):done.resolve(msg.result);}});
 const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++serial;pending.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params}));});
 async function evaluate(expression,userGesture=false){
   const result=await call('Runtime.evaluate',{expression,userGesture,returnByValue:true,awaitPromise:true});
   if(result.exceptionDetails)throw new Error(result.exceptionDetails.exception?.description??'Browser evaluation failed');
   return result.result.value;
 }
 const has=text=>evaluate('document.body.innerText.includes('+JSON.stringify(text)+')');
 const visible=name=>evaluate('[...document.querySelectorAll("button")].some(b=>b.getClientRects().length && (b.getAttribute("aria-label")||b.textContent.trim())==='+JSON.stringify(name)+')');
 async function click(name, scope='body'){
   const found=await evaluate('(()=>{const b=[...document.querySelectorAll('+JSON.stringify(scope+' button')+')].find(b=>b.getClientRects().length&&!b.disabled&&(b.getAttribute("aria-label")||b.textContent.trim())==='+JSON.stringify(name)+');if(!b)return false;b.click();return true;})()',true);
   assert(found,'Control unavailable: '+name);
 }
 const viewport=(width,height)=>call('Emulation.setDeviceMetricsOverride',{mobile:false,width,height,deviceScaleFactor:1});
 const previewCapture = async (file) => {
   if (process.env.SADIFY_CAPTURE_TEST_UI !== '1') return;
   const shot = await call('Page.captureScreenshot',{format:'png'});
   fs.writeFileSync(path.join(cache,file),Buffer.from(shot.data,'base64'));
 };
 socket.addEventListener('message',({data})=>{const msg=JSON.parse(data);if(msg.method==='Runtime.exceptionThrown') console.error(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);});
 await call('Runtime.enable');
 await viewport(1440,900);
 await call('Page.navigate',{url:'http://127.0.0.1:'+server.httpServer.address().port+'/fixture'});
 await until(()=>has('Most Played'),'fixture home and most-played results');
 for(const title of ['Marathi Hits','Recently Played','Recently Added','Your Favorites','Your Playlists','Downloaded Music','Your Mix']) assert(await has(title),title);
 for(const title of ['Hindi Hits','Gujarati Hits','English Hits','Punjabi Hits','Upload Songs']) assert(!await has(title),title);
 await evaluate('window.__history([])');
 await until(async()=>!await has('Recently Played')&&!await has('Your Mix'),'empty listening history');
 await evaluate('window.__history(["fixture-0","fixture-2"])');
 await until(()=>visible('Play recent tracks'),'restore listening history');
 if(process.env.SADIFY_CAPTURE_TEST_UI==='1'){
   const shot=await call('Page.captureScreenshot',{format:'png'});
   fs.writeFileSync(path.join(cache,'sadify-ui-home-test.png'),Buffer.from(shot.data,'base64'));
 }
 await click('Play recent tracks');
 const playing=()=>evaluate('window.__playerState().isPlaying');
 const dock='[aria-label="Music player"]', now='[aria-label="Now playing"]';
 await until(()=>evaluate('window.__playerState().isPlaying && window.__playerState().positionSeconds > 0.2'),'real browser media position advanced');
 await click('Pause',dock);await until(async()=>!(await playing()),'pause');
 await click('Play',dock);await until(playing,'resume');
 await click('Next track',dock);await until(()=>evaluate('document.querySelector('+JSON.stringify(dock)+').innerText.includes("Sahyadri Nights")'),'next');
 await click('Previous track',dock);await until(()=>evaluate('document.querySelector('+JSON.stringify(dock)+').innerText.includes("Malhar Sessions")'),'previous');
 await click('Shuffle',dock);await until(()=>evaluate('document.querySelector("[aria-label=Shuffle]")?.getAttribute("aria-pressed")==="true"'),'shuffle');
 await click('Repeat: off',dock);await until(()=>visible('Repeat: all'),'repeat');
 await click('Pause',dock);await until(async()=>!(await playing()),'pause before seek');
 await evaluate('document.querySelector("input[aria-label=\\"Seek playback position\\"]").focus()');
 for(const key of ['Home',...Array(8).fill('ArrowRight')]){
   const code=key==='Home'?36:39;
   await call('Input.dispatchKeyEvent',{type:'rawKeyDown',key,code:key,windowsVirtualKeyCode:code});
   await call('Input.dispatchKeyEvent',{type:'keyUp',key,code:key,windowsVirtualKeyCode:code});
 }
 await until(()=>evaluate('Math.abs(window.__playerState().positionSeconds-8)<0.6'),'seek while paused');
 await click('Equalizer',dock);assert.equal(await evaluate('window.__calls.studio'),1);
 await click('Add to playlist',dock);
 await until(()=>has('Evening Rotation'),'playlist dialog');
 await evaluate('[...document.querySelectorAll("[role=dialog] button")].find(b=>b.textContent.includes("Evening Rotation")).click()',true);
 await click('Add to 1 Playlist','[aria-label="Add to Playlist"]');
 await until(()=>evaluate('window.__calls.playlist===1'),'playlist save callback');
 for(const [w,h] of [[320,680],[375,812],[412,915],[768,1024],[1024,768],[1440,900]]){
   await viewport(w,h);
   const dimensions=await evaluate('(()=>{const m=document.querySelector("main");const d=document.querySelector('+JSON.stringify(dock)+');const fit=e=>{const r=e.getBoundingClientRect();return r.left>=-2&&r.right<=innerWidth+2&&r.bottom<=innerHeight+2};return [document.documentElement.scrollWidth,m.scrollWidth,m.clientWidth,fit(d),[...d.querySelectorAll("button")].filter(b=>b.getClientRects().length).every(fit)];})()');
   assert(dimensions[0]<=w&&dimensions[1]<=dimensions[2]+1&&dimensions[3]&&dimensions[4],JSON.stringify({w,dimensions}));
 }
 await viewport(375,812);
 await click('Open Now Playing',dock);await click('Toggle up next queue',now);await click('Minimize player',now);
 const tabs='[aria-label="Primary navigation"]';
 assert.deepEqual(await evaluate('[...document.querySelectorAll('+JSON.stringify(tabs+' button')+')].map(b=>b.textContent.trim())'),['Home','Search','Library','Downloads']);
 const mobileChrome = await evaluate(`(() => {
   const root = document.documentElement;
   root.style.setProperty('--safe-area-bottom', '34px');
   root.style.setProperty('--safe-area-left', '12px');
   try {
     const nav = document.querySelector('[aria-label="Primary navigation"]');
     const dock = document.querySelector('[aria-label="Music player"]');
     const main = document.querySelector('main');
     const navBounds = nav.getBoundingClientRect();
     const dockBounds = dock.getBoundingClientRect();
     const dockMargin = parseFloat(getComputedStyle(dock).marginBottom);
     const tabsClear = [...nav.querySelectorAll('button')].every((button) => {
       const bounds = button.getBoundingClientRect();
       return bounds.bottom <= innerHeight - 34 && bounds.left >= 12;
     });
     return tabsClear && navBounds.bottom === innerHeight &&
       Math.abs(dockBounds.bottom + dockMargin - navBounds.top) < 1 &&
       main.getBoundingClientRect().bottom <= dockBounds.top;
   } finally {
     root.style.removeProperty('--safe-area-bottom');
     root.style.removeProperty('--safe-area-left');
   }
 })()`);
 assert(mobileChrome, 'browser safe area keeps tabs, mini-player, and scrollable content in separate regions');
 console.log('PASS: browser safe-area inset, mini-player spacing, and unobscured page content.');
 await click('Library',tabs);await click('Grid view');await until(()=>evaluate('Boolean(document.querySelector("main article.cover-card"))'),'grid');
 await click('Download First Rain for offline playback','main');await until(()=>evaluate('window.__calls.download===1'),'download action');
 await click('List view');await click('Downloads',tabs);await until(()=>has('Play Offline'),'downloads route');
 await evaluate('Object.defineProperty(navigator,"onLine",{configurable:true,value:false});window.dispatchEvent(new Event("offline"));');
 await click('Home',tabs);await until(()=>has('Offline - Downloads only'),'offline indicator');
 assert(await has('Downloaded Music'));assert(!await has('Recently Added'));
 await click('Play downloads');await until(playing,'local browser playback');
 await click('Library',tabs);
 assert(await evaluate('document.querySelector("main button[title=\\"Download this track to listen offline\\"]")?.disabled'));
 await evaluate('Object.defineProperty(navigator,"onLine",{configurable:true,value:true});window.dispatchEvent(new Event("online"));window.__open("HomeDashboard");');
 await until(()=>evaluate('Boolean(document.querySelector("section[aria-label=Chill]"))'),'Home mood collection');
 await click('See all','section[aria-label="Chill"]');
 await until(()=>has('Malhar Sessions'),'Home mood collection link');
 assert(!await has('First Rain'));
 await evaluate('window.__open("SearchScreen",{language:"Marathi",mood:"Chill"});');
 await until(()=>has('1 track found'),'Search language and mood intersection');
 await evaluate('window.__user.role="admin";window.__open("UploadSongsScreen");');
 await viewport(1440,900);
 await until(()=>has('Song preview'),'admin upload flow');
 assert(await has('3. SADify Playlist Destination'),'playlist destination selector prominently visible before selecting files');
 assert(await has('No Playlist')&&await has('Create New SADify Playlist')&&await has('Add to Existing SADify Playlist'));
 await previewCapture('sadify-upload-page.png');
 await viewport(320,680);
 assert(!await visible('Upload All'),'fresh screen hides the upload panel');
 assert(await evaluate('!document.querySelector("main input[accept^=audio]").disabled'));
 assert(await evaluate('Array.from(document.querySelectorAll("main fieldset select")).slice(0,2).every(select=>select.value===""&&select.selectedOptions[0].textContent==="Auto Detect")'));
 await evaluate('window.__uploadFixture()');
 await until(()=>has('Unknown artist · Unknown · General'),'automatic fallback');
 const batchChoice=(index,value)=>evaluate('(()=>{const select=document.querySelectorAll("main fieldset select")['+index+'];select.value='+JSON.stringify(value)+';select.dispatchEvent(new Event("change",{bubbles:true}));})()');
 await batchChoice(0,'Hindi'); await batchChoice(1,'Romantic');
 await until(()=>has('Unknown artist · Hindi · Romantic'),'manual batch overrides');
 await click('Edit','main');
 assert(await evaluate('Array.from(document.querySelectorAll("main details")).filter(d=>d.open).every(d=>d.querySelector("summary").textContent.startsWith("Edit "))'));
 await evaluate('(()=>{const editor=[...document.querySelectorAll("main details")].find(d=>d.open);const mood=editor.querySelectorAll("select")[1];mood.value="Sad";mood.dispatchEvent(new Event("change",{bubbles:true}));})()');
 await batchChoice(1,'Party');
 await until(()=>has('Unknown artist · Hindi · Sad'),'per-song category override survives batch changes');
 await batchChoice(1,'Romantic'); await click('Use batch defaults','main'); await click('Done','main');
 await click('Upload All','main');
 await until(()=>evaluate('window.__uploadTest.puts.length===1'),'held XHR PUT');
 const progress=()=>evaluate('document.querySelector("main progress").value');
 await evaluate('(()=>{const put=window.__uploadTest.puts[0];put.upload.onprogress({loaded:Math.floor(put.blob.size/2)});})()');
 await until(async()=>await progress()===50,'real byte-event 50%');
 await until(()=>has('estimated transfer time'),'live speed and ETA');
 assert(await has('Uploading audio'));
 await evaluate('(()=>{const put=window.__uploadTest.puts[0];put.status=200;put.onload();put.onloadend();})()');
 await until(()=>has('Saving metadata'),'separate save stage');
 assert.equal(await progress(),99);
 assert.equal(await evaluate('window.__uploadTest.inserts[0].language'), 'Hindi');
 assert.equal(await evaluate('window.__uploadTest.inserts[0].import_metadata.mood'), 'Romantic');
 await evaluate('window.__uploadTest.commit()');
 await until(async()=>await progress()===100,'100% only after catalogue save');
 assert(await has('1 newly saved'));
 const panelFits=()=>evaluate('(()=>{const main=document.querySelector("main");const panel=main.querySelector("section.sticky");const rect=panel.getBoundingClientRect();return rect.top>=main.getBoundingClientRect().top-1&&rect.bottom<=main.getBoundingClientRect().bottom+1;})()');
 await evaluate('document.querySelector("main").scrollTop=0');
 assert(await panelFits(),'progress panel visible at the top of a scrollable upload page');
 await evaluate('document.querySelector("main").scrollTop=300');
 assert(await panelFits(),'progress panel visible while scrolling');
 assert(await evaluate('document.querySelector("main").scrollWidth<=document.querySelector("main").clientWidth+1'));
 await evaluate('window.__uploadFixture([0])');
 await until(()=>has('All songs already exist. No new songs uploaded.'),'all existing duplicate batch');
 assert.equal(await progress(),0);
 assert(await has('0 newly saved')); assert(await has('1 duplicates skipped')); assert(await has('0.00 MB transferred'));
 assert.equal(await evaluate('window.__uploadTest.puts.length'),1);
 assert(!await has('estimated transfer time'));
 await evaluate('window.__uploadFixture([0,1])');
 await until(async()=>await has('Total selected: 2')&&await has('1 queued · 0 uploading · 0 newly saved'),'new batch replaces previous totals');
 assert.equal(await progress(),0); assert(await has('0.00 MB transferred'));
 await click('Upload All','main');
 await until(()=>evaluate('window.__uploadTest.puts.length===2'),'only the new file is sent');
 await evaluate('(()=>{const put=window.__uploadTest.puts[1];put.status=200;put.onload();put.onloadend();})()');
 await until(()=>has('Saving metadata'),'mixed batch saving');
 await evaluate('window.__uploadTest.commit()');
 await until(async()=>await progress()===100,'mixed batch completes');
 assert(await has('1 newly saved')); assert(await has('1 duplicates skipped')); assert(await has('0.48 MB transferred'));
 await click('Start New Import','main');
 await until(async()=>!await visible('Upload All'),'manual clear hides the panel');
 await evaluate('window.__uploadFixture([2,3])');
 await until(async()=>await has('Total selected: 2')&&await has('2 queued'),'second fresh batch');
 await click('Upload All','main');
 await until(()=>evaluate('window.__uploadTest.puts.length===4'),'in-flight files');
 await evaluate('window.__uploadTest.puts[2].upload.onprogress({loaded:240022});');
 await click('Cancel','main');
 await until(async()=>await has('Total selected: 2')&&await has('2 queued · 0 uploading')&&await has('Paused'),'cancel preserves queued files');
 await call('Page.reload');
 await until(()=>evaluate('Boolean(window.__open)&&document.body.innerText.includes("Recently Added")'),'real page refresh');
 await evaluate('window.__user.role="admin";window.__open("UploadSongsScreen");');
 await until(()=>has('Reselect the folder or files to restore access to 2 unfinished tracks.'),'interrupted queue restored');
 assert(await has('Total selected: 2')&&await has('2 queued · 0 uploading · 0 newly saved'));
 assert.equal(await progress(),0);
 assert(await has('0.24 MB transferred'));
 await evaluate('window.__uploadFixture([2,3])');
 await until(()=>has('Remaining queue items were matched by SHA-256.'),'reselect files after refresh');
 await click('Resume','main');
 await until(()=>evaluate('window.__uploadTest.puts.length===2'),'both recovered files resume');
 await evaluate('window.__uploadTest.puts.forEach(put=>{put.status=200;put.onload();put.onloadend();})');
 await until(()=>evaluate('window.__uploadTest.commits.length===2'),'resumed files wait for catalogue');
 await evaluate('window.__uploadTest.commits.forEach(commit=>commit())');
 await until(async()=>await progress()===100,'both recovered files saved');
 await call('Page.reload');
 await until(()=>evaluate('Boolean(window.__open)&&document.body.innerText.includes("Recently Added")'),'refresh after completed batch');
 await evaluate('window.__user.role="admin";window.__open("UploadSongsScreen");');
 await until(()=>has('Song preview'),'upload screen after refresh');
 assert(!await visible('Upload All'),'completed snapshot is not shown after refresh');
 console.log('PASS: no stale progress on refresh, all duplicates, consecutive batches, mixed new and duplicate uploads, and interrupted recovery using mocked services.');
 console.log('PASS: one upload UI, automatic defaults and overrides, byte-event progress, save gating, metadata and sticky panel at 320px using mocked services.');
 await evaluate('window.__uploadFixture([10,11]);');
 await until(async()=>await has('Total selected: 2')&&await has('2 queued'),'failure-report test files');
 assert.equal(await evaluate('window.__shared.creates'),0);
 await evaluate('[...document.querySelectorAll("[role=radiogroup] button")].find(b=>b.textContent.includes("Create New SADify Playlist")).click()');
 await evaluate('(()=>{const input=document.querySelector("[aria-label=\\"Playlist name\\"]");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"Hindi Workout");input.dispatchEvent(new Event("input",{bubbles:true}));})()');
 await batchChoice(0,'Hindi');
 await batchChoice(1,'Motivational');
 await viewport(1440,900);
 await previewCapture('sadify-upload-create-new.png');
 await viewport(320,680);
 await click('Upload All','main');
 await until(()=>evaluate('window.__uploadTest.puts.length===2'),'partial batch transfers');
 await evaluate('(()=>{const [good,bad]=window.__uploadTest.puts;good.status=200;good.onload();good.onloadend();bad.status=403;bad.responseText="<Error><Code>SignatureDoesNotMatch</Code><Message>Signature rejected https://test.invalid/?X-Amz-Signature=FIXTURE_SECRET</Message></Error>";bad.onload();bad.onloadend();})()');
 await until(()=>evaluate('window.__uploadTest.commits.length===1'),'successful row awaiting save');
 await evaluate('window.__uploadTest.commit()');
 await until(()=>has('Import completed with errors: 1 saved, 1 failed.'),'partial result');
 assert(await has('Failed Songs (1)'));
 assert(await has('Fixture audio 11.wav'));
 assert(await has('SignatureDoesNotMatch'));
 assert(await has('Uploading audio'));
 assert(await has('Destination:')&&await has('Hindi Workout'));
 assert(!await has('FIXTURE_SECRET'));
 await viewport(1440,900);
 await evaluate('document.querySelector("#failed-import-heading")?.scrollIntoView({block:"center"})');
 await previewCapture('sadify-failed-songs-recovery.png');
 await viewport(320,680);
 assert(await visible('Download Failed Songs Report as CSV'));
 assert(await visible('Copy Failed Song Names'));
 await evaluate('window.__open("HomeDashboard")');
 await until(()=>has('Recently Added'),'leave importer');
 await evaluate('window.__open("UploadSongsScreen")');
 await until(()=>has('Import completed with errors: 1 saved, 1 failed.'),'failure report restored');
 assert(await has('Reselect the original file or folder to enable retry'));
 await evaluate('window.__uploadFixture([10,11]);');
 await until(()=>has('Remaining queue items were matched by SHA-256.'),'reattach failed source');
 assert(await has('SignatureDoesNotMatch'));
 await click('Retry All Failed','main');
 await until(()=>evaluate('window.__uploadTest.puts.length===3'),'only failed song retried');
 await evaluate('(()=>{const put=window.__uploadTest.puts.at(-1);put.status=200;put.onload();put.onloadend();})()');
 await until(()=>evaluate('window.__uploadTest.commits.length===2'),'retry saves only the failed song');
 await evaluate('window.__uploadTest.commit()');
 await until(async()=>await progress()===100,'retry successfully saves remaining song');
 assert(!await has('Failed Songs (1)'));
 assert(await has('2 newly saved'));
 console.log('PASS: browser 320px partial batch report, signed URL redaction, restored failure and retry-all without re-uploading the saved song.');
 await until(()=>evaluate('window.__shared.rows.find(row=>row.name==="Hindi Workout")?.song_ids.length===2'),'retry attached both saved songs to the same shared playlist');
 assert.equal(await evaluate('window.__shared.creates'),1);
 await viewport(1440,900);
 await previewCapture('sadify-upload-progress-reused.png');
 await evaluate('[...document.querySelectorAll("[role=radiogroup] button")].find(b=>b.textContent.includes("Add to Existing SADify Playlist")).click()');
 await evaluate('[...document.querySelectorAll("[role=listbox] button")].find(b=>b.textContent.includes("Evening Focus")).click()');
 await previewCapture('sadify-upload-existing-playlist.png');
 await viewport(320,680);
 await evaluate('window.__uploadFixture([10]);');
 await until(()=>has('Add 1 Existing Songs to SADify Playlist'),'existing duplicate automatically selected for playlist reuse');
 await click('Add 1 Existing Songs to SADify Playlist','main');
 await until(()=>evaluate('window.__shared.rows[0].song_ids.includes("fixture-upload-1")'),'insert existing catalogue ID into shared playlist');
 assert.equal(await evaluate('window.__uploadTest.puts.length'),3);
 await evaluate('window.__user.role="user";window.__open("PlaylistsScreen")');
 await click('SADify Playlists','main');
 await until(()=>has('Evening Focus'),'member shared playlist list');
 assert(!await visible('Create shared playlist'));
 await previewCapture('sadify-shared-mobile.png');
 await viewport(1440,900);
 await evaluate('[...document.querySelectorAll("main button")].find(button=>button.textContent.includes("Evening Focus")).click()');
 await until(()=>has('Back to SADify Playlists'),'shared detail');
 await previewCapture('sadify-shared-detail.png');
 const setSelector = (selector, value) => evaluate('(()=>{const node=document.querySelector('+JSON.stringify(selector)+');node.value='+JSON.stringify(value)+';node.dispatchEvent(new Event("change",{bubbles:true}));})()');
 await setSelector('[aria-label="Personal playlist destination"]','fixture-list');
 await evaluate('[...document.querySelectorAll("main summary")].find(node=>node.textContent==="Add all songs to a personal playlist").click()');
 await click('Add All','main');
 await until(()=>has('Tracks added to your personal playlist.'),'bulk copy to personal playlist');
 assert(await evaluate('window.__lib.playlists[0].song_ids.includes("fixture-0")'));
 await evaluate('window.confirm=()=>true; [...document.querySelectorAll("main button")].find(button=>button.textContent.startsWith("Download All")).click();');
 await until(()=>has('0/1 completed · 1 failed'),'batch download skips saved track and reports failure');
 await click('Retry incomplete downloads','main');
 await until(()=>has('1/1 completed'),'retry completes only the failed track');
 await evaluate('window.__open("SearchScreen");');
 await evaluate('(()=>{const input=document.querySelector("[aria-label=\\"Search songs and playlists\\"]");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"Evening");input.dispatchEvent(new Event("input",{bubbles:true}));})()');
 await until(async()=>await has('Evening Focus')&&await has('Evening Rotation'),'global All search shows separated SADify + personal playlists');
 await previewCapture('sadify-global-search.png');
 await click('Playlists','main');
 await until(()=>has('Evening Focus'),'shared global Search');
 assert(await evaluate('Boolean([...document.querySelectorAll("section")].some(node=>node.getAttribute("aria-label")==="Matching personal playlists"))'));
 await evaluate('(()=>{const input=document.querySelector("[aria-label=\\"Search playlists\\"]");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"marathi chill");input.dispatchEvent(new Event("input",{bubbles:true}));})()');
 await until(async()=>await has('Evening Focus')&&!await has('Hindi Workout'),'global playlist query and classification matching');
 console.log('PASS: shared import creates one playlist, attaches only saved tracks, attaches retry and existing duplicates, member browsing, personal copy, mocked download skip and global search.');
 await evaluate('window.__user.role="admin";window.__open("ProfileScreen");');
 await until(()=>has('Shared playlist management'),'admin-only management disclosure');
 await evaluate('[...document.querySelectorAll("main summary")].find(node=>node.textContent==="Shared playlist management").click()');
 await click('Create shared playlist','[aria-label="Manage shared playlists"]');
 const textValue = (selector, value) => evaluate('(()=>{const input=document.querySelector('+JSON.stringify(selector)+');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,'+JSON.stringify(value)+');input.dispatchEvent(new Event("input",{bubbles:true}));})()');
 await textValue('[aria-label="Manage shared playlists"] fieldset input[maxlength="120"]','Local Admin Mix');
 await evaluate('[...document.querySelectorAll("[aria-label=\\"Manage shared playlists\\"] summary")].find(node=>node.textContent==="Add from catalogue").click();');
 await evaluate('(()=>{const picker=[...document.querySelectorAll("[aria-label=\\"Manage shared playlists\\"] details")].find(node=>node.querySelector("summary").textContent==="Add from catalogue");[...picker.querySelectorAll("input[type=checkbox]")].slice(0,2).forEach(node=>node.click());})()');
 await click('Add selected tracks','[aria-label="Manage shared playlists"]');
 await click('Save shared playlist','[aria-label="Manage shared playlists"]');
 await until(()=>evaluate('window.__shared.rows.find(row=>row.name==="Local Admin Mix")?.song_ids.length===2'),'existing catalogue tracks added by admin');
 await previewCapture('sadify-shared-admin.png');
 await evaluate('(()=>{const heading=[...document.querySelectorAll("main summary")].find(node=>node.textContent==="App Updates");heading.click();heading.scrollIntoView({block:"start"});})()');
 await until(()=>has('Upload a release draft')&&has('Last reported Android versions'),'App Updates admin management layout');
 await previewCapture('sadify-app-updates-admin.png');
 await evaluate('[...document.querySelectorAll("[aria-label=\\"Manage shared playlists\\"] button")].find(button=>button.textContent.includes("Local Admin Mix")).click()');
 await textValue('[aria-label="Manage shared playlists"] fieldset input[maxlength="120"]','Renamed Admin Mix');
 await evaluate('[...document.querySelectorAll("[aria-label=\\"Manage shared playlists\\"] summary")].find(node=>node.textContent.startsWith("Manage tracks")).click()');
 await click('Move down Malhar Sessions','[aria-label="Manage shared playlists"]');
 await click('Save shared playlist','[aria-label="Manage shared playlists"]');
 await until(()=>evaluate('window.__shared.rows.find(row=>row.name==="Renamed Admin Mix")?.song_ids[0]==="fixture-1"'),'admin reorder and rename');
 await evaluate('[...document.querySelectorAll("[aria-label=\\"Manage shared playlists\\"] button")].find(button=>button.textContent.includes("Renamed Admin Mix")).click()');
 await click('Delete shared playlist','[aria-label="Manage shared playlists"]');
 await until(()=>evaluate('!window.__shared.rows.some(row=>row.name==="Renamed Admin Mix")'),'admin deletion confirmation and list refresh');
 assert.equal(await evaluate('window.__lib.songs.length'),44);
 assert.equal(await evaluate('window.__bulk.cleanupCalls.length'),0);
 console.log('PASS: browser admin playlist create, existing catalogue selection, rename, reorder and deletion without catalogue cleanup.');
 await evaluate('window.__replaceSongs(rows=>rows.map((s,i)=>i<2?{...s,language:i===0?"":"hi",import_metadata:i===0?undefined:{mood:"Romantic"}}:s));window.__user.role="user";window.__open("AdminDashboard");');
 await until(async()=>!await has('Auto Organize Library')&&!await has('Song preview'),'member cannot open repair');
 await evaluate('window.__user.role="admin";window.__open("HomeDashboard");window.__open("AdminDashboard");');
 await until(()=>has('Auto Organize Library'),'admin repair UI');
 await evaluate('[...document.querySelectorAll("main summary")].find(n=>n.textContent==="Auto Organize Library").click()');
 await click('Preview next 2 songs','main');
 await until(()=>has('2 changes suggested'),'repair preview');
 assert(await evaluate('[...document.querySelectorAll("main button")].find(b=>b.textContent==="Apply All").disabled'));
 assert.equal(await evaluate('Object.keys(window.__repair??{}).length'),0);
 await evaluate('document.querySelector("main details input[type=checkbox]").click()');
 await click('Apply All','main');
 await until(()=>has('2 saved.'),'confirmed repair applied');
 await evaluate('window.__open("SearchScreen",{language:"Hindi",mood:"Romantic"});');
 await until(()=>has('2 tracks found'),'immediate repaired and alias Hindi intersection');
 await evaluate('window.__open("AllSongsScreen",{language:"Hindi",mood:"Romantic"});');
 await until(()=>has('2 tracks'),'All Songs after repair');
 await click('Title A–Z','main');
 assert(await evaluate('document.querySelector("main").innerText.indexOf("First Rain") < document.querySelector("main").innerText.indexOf("Malhar Sessions")'));
 await evaluate('window.__open("AllSongsScreen",{language:null,mood:null});');
 await click('Most Played','main');
 await until(()=>evaluate('document.querySelector("main").innerText.indexOf("Sahyadri Nights") < document.querySelector("main").innerText.indexOf("Malhar Sessions")'),'most played from mocked counts');
 for(const sort of ['Artist','Language','Mood','Newest']){
   await click(sort,'main');
   assert(await evaluate('[...document.querySelectorAll("main button[aria-pressed=true]")].some(b=>b.textContent.trim()==='+JSON.stringify(sort)+')'));
 }
 console.log('PASS: admin-only repair preview, confirmation, mocked apply and refresh, Hindi + Romantic in Search and All Songs, title sorting.');
 await evaluate('window.__replaceSongs(rows=>rows.map((song,i)=>({...song,title:(i<30?"Bulk candidate ":"Other song ")+i,audio_r2_key:"audio/"+i})));window.__user.role="user";window.__open("ProfileScreen");');
 await until(async()=>!await has('Manage Catalogue'),'member cannot access bulk or single deletion');
 assert(!await visible('Delete Selected'));
 await evaluate('window.__user.role="admin";window.__open("HomeDashboard");window.__open("ProfileScreen");');
 await until(()=>has('Manage Catalogue'),'admin catalogue interface');
 await evaluate('(()=>{const input=[...document.querySelectorAll("input")].find(input=>input.placeholder.startsWith("Search title, artist"));Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"Bulk candidate");input.dispatchEvent(new Event("input",{bubbles:true}));})()');
 await until(()=>has('30 matching'),'30 matching tracks');
 await evaluate('[...document.querySelectorAll("input")].find(input=>input.getAttribute("aria-label")==="Select Bulk candidate 0").click()');
 await until(()=>has('1 selected'),'individual checkbox');
 await click('Select All','main');
 await until(()=>has('15 selected'),'page selection');
 await click('Deselect All','main');
 await until(()=>has('0 selected'),'clear selection');
 await click('Select All Filtered Songs','main');
 await until(()=>has('30 selected'),'all matching tracks across pages');
 await click('Delete Selected','main');
 await until(()=>has('Are you sure you want to permanently delete these 30 songs?'),'30-song confirmation');
 await click('Cancel','dialog');
 assert.equal(await evaluate('window.__bulk.catalogueCalls.length'),0);
 await click('Delete Selected','main');await click('Delete Songs','dialog');
 await until(()=>has('30 of 30 processed · 29 successful · 1 failed'),'overall progress and failure counts');
 await evaluate('window.__bulk.blocked=false');
 await click('Retry Failed','main');
 await until(()=>has('30 of 30 processed · 30 successful · 0 failed'),'retry failed only');
 assert.deepEqual(await evaluate('window.__bulk.catalogueCalls.map(ids=>ids.length)'),[25,5,1]);
 assert.deepEqual(await evaluate('window.__bulk.catalogueCalls.at(-1)'),['fixture-0']);
 assert.equal(await evaluate('window.__lib.songs.length'),14);
 await evaluate('(()=>{const input=[...document.querySelectorAll("input")].find(input=>input.placeholder.startsWith("Search title, artist"));Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"");input.dispatchEvent(new Event("input",{bubbles:true}));})()');
 await click('Delete Other song 30','main');await click('Delete Song','dialog');
 await until(()=>evaluate('window.__lib.songs.length===13'),'single-song delete still works');
 console.log('PASS: browser admin access, checkboxes, page and filtered selection, cancel, 30-song confirmation, progress, retry and single song deletion using mock data.');
 console.log('PASS: Home and Search mood collections, upload defaults and per-song overrides, collapsed settings and batch selection at 320px.');
 console.log('PASS: Chromium layouts at 320, 375, 412, 768, 1024 and 1440px; real browser audio controls; home and offline views; playlist, download and Studio fixture wiring.');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{
 socket?.close();
 if(browser&&browser.exitCode===null){browser.kill();await wait(200);}
 await server?.close();
 if(profile&&path.dirname(path.resolve(profile))===cache&&path.basename(profile).startsWith('sadify-ui-browser-')){
   try{fs.rmSync(profile,{recursive:true,force:true});}catch{}
 }
});
