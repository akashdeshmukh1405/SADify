# SADify metadata classification fix

## Root cause

- The metadata worker parsed embedded language, but Smart Bulk Import discarded it and used the selected batch language. It also had no embedded mood extraction. The classic uploader accepted raw aliases or a blank value and initially omitted dedicated mood metadata.
- The upload service previously saved the trimmed language as supplied. Home, Search, All Songs and playlist filters used several different label comparisons. For example, Hindi and hin represented the same language but failed exact Hindi filters. Search also queried a 200-row server search result, and All Songs could reuse a separate sorted snapshot after metadata edits that kept the same row count.
- These defects were confirmed in source and exercised with local fixtures. The exact metadata in the reported production uploads was not inspected.

## Implementation

- The existing worker reads ID3 language and mood frames and relevant custom tags along with title, artists, album, artwork, duration, release year, track/disc number, genre and bitrate. The upload service saves file size and canonical language in songs, and saves the primary mood, embedded tag values and explicit override markers in the existing import_metadata JSON field.
- Smart Bulk Import defaults to automatic language and mood. Explicit batch selections apply to eligible songs unless the song has an individual override. The classic uploader also normalizes and persists classification.
- Language detection uses explicit overrides, normalized embedded tags, unambiguous matching title/album/artist catalogue records, then conservative text hints. Artist alone does not determine language. Mood uses embedded mood and genre before text hints. Musical genre remains separate. Fallbacks are Unknown language and General mood.
- Home, Search, All Songs, Playlists and Downloads share classification helpers. Search filters the accessible catalogue from LibraryContext, which fetches up to 5,000 songs in deterministic pages. All Songs sorts this same current list and fetches aggregate play counts for Most Played. Online refresh stores the updated catalogue in the account-scoped offline snapshot. Downloads can use updated classification from that snapshot without replacing local audio.

## Repair songs already uploaded

1. After deploying the web application through the approved release process, sign in as an active, approved admin and open **Admin Dashboard → Auto Organize Library**.
2. Select **Preview next … songs**. Each scan reviews up to 25 songs. It uses stored metadata and requests a bounded header from the existing authorized private audio URL when more evidence is needed.
3. Review each proposed language and mood. Confirm the batch and select **Apply All**. If you are unsure about a suggestion, discard the preview with **Reset review** and correct the track manually before scanning again.
4. Repeat for the remaining batches. A completed apply refreshes the library. If a row changed after preview, the conditional update skips it. Reset the review to rescan any skipped rows.

The repair keeps previously valid language and mood labels and honors explicit manual markers, including an explicitly selected Unknown. It only updates catalogue metadata. It does not delete, re-upload or duplicate audio. The checked-in production-fix schema already grants song updates only to active admins and provides the metadata column through migration 012. This change introduces no migration.

## Verification

| Check | Result | Environment |
| --- | --- | --- |
| TypeScript and production build | PASS | Local, build used placeholder Supabase settings |
| Five language fixtures, aliases, embedded moods, Unknown fallback, and conservative catalogue matching | PASS | Local synthetic ID3 fixtures |
| 150 mixed-language uploads, batch override, combined filters and database payload | PASS | Actual client upload code with mocked signed URLs, R2 PUT and Supabase insert |
| Smart Bulk Import for 10, 49, 100, 500 and 1,000 files | PASS | Local synthetic MP3s, including hash, nested scan, queue recovery and three concurrent workers |
| Admin repair visibility, preview, explicit confirmation, preservation rules, refresh and combined Hindi and Romantic filters | PASS | Local classifier and Chromium fixture with mocked repair persistence |
| Library sorting, responsive upload flow, playback controls, playlist/download actions and offline UI | PASS | Local Chromium; sorting used fixture catalogue and play counts, playback used local browser audio, download and playlist persistence used fixtures |
| Edge Function regressions | PASS | 72 mocked HTTP status assertions plus authorization, signing, cleanup, quota, session and configuration assertions |
| Hosted Supabase update and private R2 header access | NOT TESTED | Production was not accessed for this change |
| Physical Android offline playback | NOT TESTED | No physical device verification |

## Limitations

- Mood is a single primary label. Matching metadata and text are hints, and ambiguous tracks can be reviewed manually.
- Older catalogue rows lack explicit edit history. Existing valid labels are protected in repair even if a different classification might now be suggested.
- A format with tags beyond the first 2 MiB, an inaccessible signed URL or a partial header the parser cannot read may limit repair to stored metadata. Most Played uses available online counts and falls back to title order if no counts are available.

## Files changed

- Ingestion and persistence under src/lib — audioMetadata.ts, songClassification.ts, organizeLibrary.ts, storageService.ts, database.ts and homeCollections.ts.
- State and types — src/context/LibraryContext.tsx and src/types/index.ts.
- Admin and shared UI under src/components — admin/AutoOrganizeLibrary.tsx, admin/SmartBulkImport.tsx, admin/BulkUploader.tsx, admin/UserAnalyticsSection.tsx and common/SongRow.tsx.
- Screens under src/pages — AdminDashboard.tsx, UploadSongsScreen.tsx, HomeDashboard.tsx, SearchScreen.tsx, AllSongsScreen.tsx, PlaylistsScreen.tsx and DownloadsScreen.tsx.
- Tests — scripts/test_smart_import.cjs and scripts/test_ui_redesign.cjs.

All changes are inside D:\Sadify. Production data, Edge Functions and D:\SADify_Backup were untouched. No deployment or GitHub push was performed.
