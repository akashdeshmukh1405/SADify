package com.sadify.app.audio

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.net.Uri
import java.io.File

/**
 * Persistent native SQLite database for SADify offline downloads on Android.
 * Survives app updates, WebView cache clears, force stops, and device restarts.
 */
class SadifyOfflineDatabase private constructor(context: Context) :
    SQLiteOpenHelper(context.applicationContext, DB_NAME, null, DB_VERSION) {

    data class OfflineTrackRecord(
        val compositeKey: String,
        val userId: String,
        val songId: String,
        val fileHash: String,
        val songJson: String,
        val audioPath: String,
        val audioUri: String,
        val coverPath: String?,
        val coverUri: String?,
        val expectedBytes: Long,
        val audioSizeBytes: Long,
        val coverSizeBytes: Long,
        val totalBytes: Long,
        val status: String,
        val progressPct: Int,
        val bytesDownloaded: Long,
        val errorMessage: String?,
        val downloadedAt: String
    )

    companion object {
        private const val DB_NAME = "sadify_offline_store.db"
        private const val DB_VERSION = 1
        private const val TABLE_TRACKS = "offline_tracks"

        const val STATUS_QUEUED = "queued"
        const val STATUS_DOWNLOADING = "downloading"
        const val STATUS_COMPLETED = "completed"
        const val STATUS_FAILED = "failed"

        @Volatile
        private var instance: SadifyOfflineDatabase? = null

        fun getInstance(context: Context): SadifyOfflineDatabase {
            return instance ?: synchronized(this) {
                instance ?: SadifyOfflineDatabase(context.applicationContext).also { instance = it }
            }
        }

        fun makeCompositeKey(userId: String, songId: String): String {
            return "${userId.trim()}::${songId.trim()}"
        }
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS $TABLE_TRACKS (
                composite_key TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                song_id TEXT NOT NULL,
                file_hash TEXT NOT NULL,
                song_json TEXT NOT NULL,
                audio_path TEXT NOT NULL DEFAULT '',
                audio_uri TEXT NOT NULL DEFAULT '',
                cover_path TEXT,
                cover_uri TEXT,
                expected_bytes INTEGER NOT NULL DEFAULT 0,
                audio_size_bytes INTEGER NOT NULL DEFAULT 0,
                cover_size_bytes INTEGER NOT NULL DEFAULT 0,
                total_bytes INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL,
                progress_pct INTEGER NOT NULL DEFAULT 0,
                bytes_downloaded INTEGER NOT NULL DEFAULT 0,
                error_message TEXT,
                downloaded_at TEXT NOT NULL
            )
            """.trimIndent()
        )
        db.execSQL(
            "CREATE INDEX IF NOT EXISTS idx_offline_tracks_user ON $TABLE_TRACKS (user_id, downloaded_at DESC)"
        )
        db.execSQL(
            "CREATE INDEX IF NOT EXISTS idx_offline_tracks_hash ON $TABLE_TRACKS (user_id, file_hash)"
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        onCreate(db)
    }

    fun upsertQueuedOrUpdating(
        userId: String,
        songId: String,
        fileHash: String,
        songJson: String,
        audioPath: String,
        expectedBytes: Long,
        status: String,
        progressPct: Int,
        bytesDownloaded: Long,
        errorMessage: String?,
        downloadedAt: String
    ) {
        val key = makeCompositeKey(userId, songId)
        val cv = ContentValues().apply {
            put("composite_key", key)
            put("user_id", userId)
            put("song_id", songId)
            put("file_hash", fileHash)
            put("song_json", songJson)
            put("audio_path", audioPath)
            put("audio_uri", Uri.fromFile(File(audioPath)).toString())
            put("expected_bytes", expectedBytes)
            put("status", status)
            put("progress_pct", progressPct.coerceIn(0, 100))
            put("bytes_downloaded", bytesDownloaded.coerceAtLeast(0L))
            if (errorMessage != null) put("error_message", errorMessage) else putNull("error_message")
            put("downloaded_at", downloadedAt)
        }
        writableDatabase.insertWithOnConflict(TABLE_TRACKS, null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun updateStatusAndProgress(
        userId: String,
        songId: String,
        status: String,
        progressPct: Int,
        bytesDownloaded: Long,
        expectedBytes: Long? = null,
        errorMessage: String? = null
    ) {
        val key = makeCompositeKey(userId, songId)
        val cv = ContentValues().apply {
            put("status", status)
            put("progress_pct", progressPct.coerceIn(0, 100))
            put("bytes_downloaded", bytesDownloaded.coerceAtLeast(0L))
            if (expectedBytes != null && expectedBytes > 0L) {
                put("expected_bytes", expectedBytes)
            }
            if (errorMessage != null) put("error_message", errorMessage) else putNull("error_message")
        }
        writableDatabase.update(TABLE_TRACKS, cv, "composite_key = ?", arrayOf(key))
    }

    fun markCompleted(
        userId: String,
        songId: String,
        fileHash: String,
        songJson: String,
        audioPath: String,
        audioUri: String,
        audioSizeBytes: Long,
        coverPath: String?,
        coverUri: String?,
        coverSizeBytes: Long,
        expectedBytes: Long,
        downloadedAt: String
    ) {
        val key = makeCompositeKey(userId, songId)
        val total = audioSizeBytes + coverSizeBytes
        val cv = ContentValues().apply {
            put("composite_key", key)
            put("user_id", userId)
            put("song_id", songId)
            put("file_hash", fileHash)
            put("song_json", songJson)
            put("audio_path", audioPath)
            put("audio_uri", audioUri)
            if (!coverPath.isNullOrBlank()) put("cover_path", coverPath) else putNull("cover_path")
            if (!coverUri.isNullOrBlank()) put("cover_uri", coverUri) else putNull("cover_uri")
            put("expected_bytes", if (expectedBytes > 0L) expectedBytes else audioSizeBytes)
            put("audio_size_bytes", audioSizeBytes)
            put("cover_size_bytes", coverSizeBytes)
            put("total_bytes", total)
            put("status", STATUS_COMPLETED)
            put("progress_pct", 100)
            put("bytes_downloaded", audioSizeBytes)
            putNull("error_message")
            put("downloaded_at", downloadedAt)
        }
        writableDatabase.insertWithOnConflict(TABLE_TRACKS, null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun getRecord(userId: String, songId: String): OfflineTrackRecord? {
        val key = makeCompositeKey(userId, songId)
        readableDatabase.rawQuery(
            "SELECT * FROM $TABLE_TRACKS WHERE composite_key = ? LIMIT 1",
            arrayOf(key)
        ).use { cursor ->
            if (!cursor.moveToFirst()) return null
            return readCursorRow(cursor)
        }
    }

    fun findVerifiedDuplicate(userId: String, songId: String, fileHash: String): OfflineTrackRecord? {
        readableDatabase.rawQuery(
            """
            SELECT * FROM $TABLE_TRACKS
            WHERE user_id = ?
              AND status = ?
              AND (song_id = ? OR (? != '' AND file_hash = ?))
            LIMIT 1
            """.trimIndent(),
            arrayOf(userId, STATUS_COMPLETED, songId, fileHash, fileHash)
        ).use { cursor ->
            if (!cursor.moveToFirst()) return null
            val rec = readCursorRow(cursor)
            return if (isFileIntact(rec)) rec else null
        }
    }

    fun getCompletedTracksForUser(userId: String): List<OfflineTrackRecord> {
        val verified = mutableListOf<OfflineTrackRecord>()
        val staleKeys = mutableListOf<String>()

        readableDatabase.rawQuery(
            "SELECT * FROM $TABLE_TRACKS WHERE user_id = ? AND status = ? ORDER BY downloaded_at DESC",
            arrayOf(userId, STATUS_COMPLETED)
        ).use { cursor ->
            while (cursor.moveToNext()) {
                val rec = readCursorRow(cursor)
                if (isFileIntact(rec)) {
                    verified.add(rec)
                } else {
                    staleKeys.add(rec.compositeKey)
                }
            }
        }

        if (staleKeys.isNotEmpty()) {
            val db = writableDatabase
            for (k in staleKeys) {
                db.delete(TABLE_TRACKS, "composite_key = ?", arrayOf(k))
            }
        }
        return verified
    }

    fun getAllTracksForUser(userId: String): List<OfflineTrackRecord> {
        val list = mutableListOf<OfflineTrackRecord>()
        readableDatabase.rawQuery(
            "SELECT * FROM $TABLE_TRACKS WHERE user_id = ? ORDER BY downloaded_at DESC",
            arrayOf(userId)
        ).use { cursor ->
            while (cursor.moveToNext()) {
                val rec = readCursorRow(cursor)
                if (rec.status == STATUS_COMPLETED && !isFileIntact(rec)) {
                    writableDatabase.delete(TABLE_TRACKS, "composite_key = ?", arrayOf(rec.compositeKey))
                } else {
                    list.add(rec)
                }
            }
        }
        return list
    }

    fun recoverInterruptedDownloads(activeCompositeKeys: Set<String>) {
        val candidates = mutableListOf<OfflineTrackRecord>()
        readableDatabase.rawQuery(
            "SELECT * FROM $TABLE_TRACKS WHERE status IN (?, ?)",
            arrayOf(STATUS_QUEUED, STATUS_DOWNLOADING)
        ).use { cursor ->
            while (cursor.moveToNext()) {
                candidates.add(readCursorRow(cursor))
            }
        }
        if (candidates.isEmpty()) return

        val db = writableDatabase
        for (rec in candidates) {
            if (!activeCompositeKeys.contains(rec.compositeKey)) {
                val cv = ContentValues().apply {
                    put("status", STATUS_FAILED)
                    put("error_message", "Download interrupted — tap to retry")
                }
                db.update(TABLE_TRACKS, cv, "composite_key = ?", arrayOf(rec.compositeKey))
            }
        }
    }

    fun deleteTrack(userId: String, songId: String) {
        val key = makeCompositeKey(userId, songId)
        writableDatabase.delete(TABLE_TRACKS, "composite_key = ?", arrayOf(key))
    }

    fun getUsedBytesForUser(userId: String): Long {
        return getCompletedTracksForUser(userId).sumOf { it.totalBytes }
    }

    private fun isFileIntact(rec: OfflineTrackRecord): Boolean {
        if (rec.audioPath.isBlank()) return false
        val file = File(rec.audioPath)
        if (!file.exists() || !file.isFile) return false
        val len = file.length()
        if (len <= 0L) return false
        if (rec.audioSizeBytes > 0L && len != rec.audioSizeBytes) return false
        if (rec.expectedBytes > 0L && len != rec.expectedBytes) return false
        return true
    }

    private fun readCursorRow(cursor: android.database.Cursor): OfflineTrackRecord {
        val coverIdx = cursor.getColumnIndexOrThrow("cover_path")
        val coverUriIdx = cursor.getColumnIndexOrThrow("cover_uri")
        val errIdx = cursor.getColumnIndexOrThrow("error_message")
        return OfflineTrackRecord(
            compositeKey = cursor.getString(cursor.getColumnIndexOrThrow("composite_key")),
            userId = cursor.getString(cursor.getColumnIndexOrThrow("user_id")),
            songId = cursor.getString(cursor.getColumnIndexOrThrow("song_id")),
            fileHash = cursor.getString(cursor.getColumnIndexOrThrow("file_hash")),
            songJson = cursor.getString(cursor.getColumnIndexOrThrow("song_json")),
            audioPath = cursor.getString(cursor.getColumnIndexOrThrow("audio_path")),
            audioUri = cursor.getString(cursor.getColumnIndexOrThrow("audio_uri")),
            coverPath = if (cursor.isNull(coverIdx)) null else cursor.getString(coverIdx),
            coverUri = if (cursor.isNull(coverUriIdx)) null else cursor.getString(coverUriIdx),
            expectedBytes = cursor.getLong(cursor.getColumnIndexOrThrow("expected_bytes")),
            audioSizeBytes = cursor.getLong(cursor.getColumnIndexOrThrow("audio_size_bytes")),
            coverSizeBytes = cursor.getLong(cursor.getColumnIndexOrThrow("cover_size_bytes")),
            totalBytes = cursor.getLong(cursor.getColumnIndexOrThrow("total_bytes")),
            status = cursor.getString(cursor.getColumnIndexOrThrow("status")),
            progressPct = cursor.getInt(cursor.getColumnIndexOrThrow("progress_pct")),
            bytesDownloaded = cursor.getLong(cursor.getColumnIndexOrThrow("bytes_downloaded")),
            errorMessage = if (cursor.isNull(errIdx)) null else cursor.getString(errIdx),
            downloadedAt = cursor.getString(cursor.getColumnIndexOrThrow("downloaded_at"))
        )
    }
}
