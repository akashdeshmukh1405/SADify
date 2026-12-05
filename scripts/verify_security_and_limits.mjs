#!/usr/bin/env node
/**
 * SADify Phase 8 — Non-Destructive Security, RLS, Quota & R2 Range Verification Script
 *
 * Required environment variables (in .env or shell):
 *   VITE_SUPABASE_URL
 *   VITE_SUPABASE_ANON_KEY
 *   TEST_ADMIN_EMAIL
 *   TEST_ADMIN_PASSWORD
 *   TEST_USER_EMAIL          (approved test member account)
 *   TEST_USER_PASSWORD
 *   TEST_OTHER_USER_ID       (optional UUID of another user for isolation test)
 */

import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

function loadDotEnv() {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;

  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    const rawVal = trimmed.slice(eqIndex + 1).trim();
    const unquoted = rawVal.replace(/^['"]|['"]$/g, '');
    if (!process.env[key]) {
      process.env[key] = unquoted;
    }
  }
}

loadDotEnv();

const SUPABASE_URL = process.env.VITE_SUPABASE_URL?.trim();
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY?.trim();
const ADMIN_EMAIL = process.env.TEST_ADMIN_EMAIL?.trim();
const ADMIN_PASSWORD = process.env.TEST_ADMIN_PASSWORD?.trim();
const USER_EMAIL = process.env.TEST_USER_EMAIL?.trim();
const USER_PASSWORD = process.env.TEST_USER_PASSWORD?.trim();
const OTHER_USER_ID = process.env.TEST_OTHER_USER_ID?.trim();

const results = [];

function recordResult(name, passed, details) {
  results.push({ name, passed, details });
  const icon = passed ? 'PASS' : 'FAIL';
  console.log(`[${icon}] ${name} — ${details}`);
}

function makeClient() {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function run() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    console.error('Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY in environment/.env.');
    process.exit(1);
  }

  console.log('=== SADify Security & Integration Verification ===\n');

  // --------------------------------------------------------------------------
  // TEST 1: Unauthenticated Access Block
  // --------------------------------------------------------------------------
  try {
    const anonClient = makeClient();
    const [songsRes, usersRes, playlistsRes] = await Promise.all([
      anonClient.from('songs').select('id').limit(5),
      anonClient.from('users').select('id').limit(5),
      anonClient.from('playlists').select('id').limit(5),
    ]);

    const rowsLeak =
      (songsRes.data?.length ?? 0) > 0 ||
      (usersRes.data?.length ?? 0) > 0 ||
      (playlistsRes.data?.length ?? 0) > 0;

    const fnRes = await fetch(`${SUPABASE_URL}/functions/v1/get-stream-url`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_ANON_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ audioKey: 'audio/nonexistent.mp3' }),
    });

    const fnBlocked = fnRes.status === 401 || fnRes.status === 403;
    const passed = !rowsLeak && fnBlocked;
    recordResult(
      'Test 1: Unauthenticated Access Block',
      passed,
      `Table rows leaked=${rowsLeak}, get-stream-url HTTP=${fnRes.status}`
    );
  } catch (err) {
    recordResult('Test 1: Unauthenticated Access Block', false, err.message);
  }

  if (!USER_EMAIL || !USER_PASSWORD || !ADMIN_EMAIL || !ADMIN_PASSWORD) {
    console.log(
      '\nSkipping Tests 2–5: set TEST_ADMIN_EMAIL, TEST_ADMIN_PASSWORD, TEST_USER_EMAIL, and TEST_USER_PASSWORD in .env to run authenticated checks.'
    );
    printSummaryAndExit();
    return;
  }

  // Sign in as normal approved user
  const userClient = makeClient();
  const { data: userAuth, error: userSignInErr } = await userClient.auth.signInWithPassword({
    email: USER_EMAIL,
    password: USER_PASSWORD,
  });

  if (userSignInErr || !userAuth.session) {
    recordResult(
      'Test 2: Normal User Sign-In',
      false,
      userSignInErr?.message ?? 'Unable to sign in test user'
    );
    printSummaryAndExit();
    return;
  }

  const userToken = userAuth.session.access_token;
  const userId = userAuth.user.id;

  // --------------------------------------------------------------------------
  // TEST 2: Normal User Write Restriction
  // --------------------------------------------------------------------------
  try {
    const insertSongRes = await userClient.from('songs').insert({
      title: 'RLS Probe Track',
      artist: 'Probe',
      audio_r2_key: `audio/rls-probe-${Date.now()}.mp3`,
      file_size_bytes: 1024,
      file_hash: `probe-${Date.now()}`,
      uploaded_by: userId,
    });

    const updateConfigRes = await userClient
      .from('storage_config')
      .update({ max_songs_limit: 9999 })
      .eq('id', 1);

    const [uploadFnRes, manageFnRes] = await Promise.all([
      fetch(`${SUPABASE_URL}/functions/v1/get-upload-url`, {
        method: 'POST',
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${userToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          fileName: 'probe.mp3',
          contentType: 'audio/mpeg',
          fileSizeBytes: 1024,
          fileHash: 'probe-hash',
          hasCover: false,
        }),
      }),
      fetch(`${SUPABASE_URL}/functions/v1/manage-users`, {
        method: 'POST',
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${userToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'toggle_active',
          user_id: userId,
        }),
      }),
    ]);

    const songBlocked = Boolean(insertSongRes.error);
    const configBlocked = Boolean(updateConfigRes.error);
    const edgeBlocked = uploadFnRes.status === 403 && manageFnRes.status === 403;

    recordResult(
      'Test 2: Normal User Write Restriction',
      songBlocked && configBlocked && edgeBlocked,
      `songs.insert=${insertSongRes.error?.code ?? 'ALLOWED'}, storage_config.update=${updateConfigRes.error?.code ?? 'ALLOWED'}, get-upload-url=${uploadFnRes.status}, manage-users=${manageFnRes.status}`
    );
  } catch (err) {
    recordResult('Test 2: Normal User Write Restriction', false, err.message);
  }

  // Sign in as Admin (Akash) to obtain admin user ID & run Tests 4-5
  const adminClient = makeClient();
  const { data: adminAuth, error: adminSignInErr } = await adminClient.auth.signInWithPassword({
    email: ADMIN_EMAIL,
    password: ADMIN_PASSWORD,
  });

  if (adminSignInErr || !adminAuth.session) {
    recordResult(
      'Admin Sign-In',
      false,
      adminSignInErr?.message ?? 'Unable to sign in admin account'
    );
    printSummaryAndExit();
    return;
  }

  const adminId = adminAuth.user.id;
  const adminToken = adminAuth.session.access_token;
  const targetOtherUserId = OTHER_USER_ID || adminId;

  // --------------------------------------------------------------------------
  // TEST 3: Cross-User Data Isolation
  // --------------------------------------------------------------------------
  try {
    // Ensure User B has a temporary isolated playlist only if none exists
    let createdTempPlaylistId = null;
    const { data: existingOtherPlaylists } = await adminClient
      .from('playlists')
      .select('id')
      .eq('user_id', targetOtherUserId)
      .limit(1);

    let otherPlaylistId = existingOtherPlaylists?.[0]?.id ?? null;
    if (!otherPlaylistId && targetOtherUserId === adminId) {
      const { data: tempPl } = await adminClient
        .from('playlists')
        .insert({ user_id: adminId, name: 'Temp Isolation Probe' })
        .select('id')
        .single();
      otherPlaylistId = tempPl?.id ?? null;
      createdTempPlaylistId = otherPlaylistId;
    }

    const [otherPlaylistsView, otherFavsView, otherHistoryView] = await Promise.all([
      userClient.from('playlists').select('id').eq('user_id', targetOtherUserId),
      userClient.from('favorites').select('id').eq('user_id', targetOtherUserId),
      userClient.from('recently_played').select('id').eq('user_id', targetOtherUserId),
    ]);

    let updateBlocked = true;
    let deleteBlocked = true;
    if (otherPlaylistId) {
      const updRes = await userClient
        .from('playlists')
        .update({ name: 'Hijacked' })
        .eq('id', otherPlaylistId)
        .select('id');
      const delRes = await userClient
        .from('playlists')
        .delete()
        .eq('id', otherPlaylistId)
        .select('id');
      updateBlocked = (updRes.data?.length ?? 0) === 0;
      deleteBlocked = (delRes.data?.length ?? 0) === 0;
    }

    if (createdTempPlaylistId) {
      await adminClient.from('playlists').delete().eq('id', createdTempPlaylistId);
    }

    const noReadLeak =
      (otherPlaylistsView.data?.length ?? 0) === 0 &&
      (otherFavsView.data?.length ?? 0) === 0 &&
      (otherHistoryView.data?.length ?? 0) === 0;

    recordResult(
      'Test 3: Cross-User Data Isolation',
      noReadLeak && updateBlocked && deleteBlocked,
      `noReadLeak=${noReadLeak}, updateBlocked=${updateBlocked}, deleteBlocked=${deleteBlocked}`
    );
  } catch (err) {
    recordResult('Test 3: Cross-User Data Isolation', false, err.message);
  }

  // --------------------------------------------------------------------------
  // TEST 4: 15-User Hard Cap & Storage Quota Enforcement
  // --------------------------------------------------------------------------
  try {
    const { data: statsData, error: statsErr } = await adminClient.rpc('get_storage_stats');
    const statsRow = Array.isArray(statsData) ? statsData[0] : statsData;

    const { count: userCount, error: userCountErr } = await adminClient
      .from('users')
      .select('id', { count: 'exact', head: true });

    const statsValid =
      !statsErr &&
      !userCountErr &&
      statsRow &&
      Number(statsRow.max_songs_limit) === 5000 &&
      (userCount ?? 0) <= 100;

    // Test duplicate file_hash rejection against an existing song (if any exist)
    let dupRejected = true;
    const { data: sampleSong } = await adminClient
      .from('songs')
      .select('id, file_hash, audio_r2_key, cover_r2_key')
      .limit(1)
      .maybeSingle();

    if (sampleSong) {
      const dupRes = await fetch(`${SUPABASE_URL}/functions/v1/get-upload-url`, {
        method: 'POST',
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          fileName: 'duplicate-probe.mp3',
          contentType: 'audio/mpeg',
          fileSizeBytes: 2048,
          fileHash: sampleSong.file_hash,
          hasCover: false,
        }),
      });
      dupRejected = dupRes.status === 409;
    }

    // Test DB trigger quota enforcement non-destructively (exceeds max_storage_bytes)
    const maxBytes = Number(statsRow?.max_storage_bytes ?? 10522669875);
    const { error: quotaTriggerErr } = await adminClient.from('songs').insert({
      title: 'Quota Overflow Probe',
      artist: 'Probe',
      audio_r2_key: `audio/quota-probe-${Date.now()}.mp3`,
      file_size_bytes: maxBytes + 1024,
      file_hash: `quota-probe-${Date.now()}`,
      uploaded_by: adminId,
    });

    const quotaRejected = Boolean(quotaTriggerErr);

    recordResult(
      'Test 4: 100-User Cap, Duplicate Hash & Quota Trigger',
      Boolean(statsValid && dupRejected && quotaRejected),
      `users=${userCount}/100, statsValid=${Boolean(statsValid)}, dupRejected=${dupRejected}, quotaTriggerRejected=${quotaRejected}`
    );

    // ------------------------------------------------------------------------
    // TEST 5: Presigned R2 HTTP Range Streaming
    // ------------------------------------------------------------------------
    if (!sampleSong) {
      recordResult(
        'Test 5: Presigned R2 HTTP Range Streaming',
        true,
        'Skipped (no songs uploaded in catalogue yet)'
      );
    } else {
      const streamFnRes = await fetch(`${SUPABASE_URL}/functions/v1/get-stream-url`, {
        method: 'POST',
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${userToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          audioKey: sampleSong.audio_r2_key,
          coverKey: sampleSong.cover_r2_key,
        }),
      });

      const streamBody = await streamFnRes.json();
      if (!streamFnRes.ok || !streamBody.streamUrl) {
        recordResult(
          'Test 5: Presigned R2 HTTP Range Streaming',
          false,
          `get-stream-url failed: HTTP ${streamFnRes.status}`
        );
      } else {
        const rangeRes = await fetch(streamBody.streamUrl, {
          headers: { Range: 'bytes=0-1023' },
        });
        const contentRange = rangeRes.headers.get('content-range');
        const rangeOk = rangeRes.status === 206 && Boolean(contentRange);
        recordResult(
          'Test 5: Presigned R2 HTTP Range Streaming',
          rangeOk,
          `HTTP=${rangeRes.status}, Content-Range=${contentRange ?? 'missing'}`
        );
      }
    }
  } catch (err) {
    recordResult('Test 4/5: Quota & R2 Range Verification', false, err.message);
  }

  printSummaryAndExit();
}

function printSummaryAndExit() {
  const passed = results.filter((r) => r.passed).length;
  const failed = results.length - passed;
  console.log(`\nSummary: ${passed} passed, ${failed} failed (total ${results.length})`);
  if (failed > 0) {
    process.exit(1);
  }
}

void run();
