package com.sadify.app.audio

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.IBinder
import android.os.StatFs
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import com.sadify.app.MainActivity
import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.max

/**
 * Persistent Android Foreground Service handling background audio downloads to private
 * app storage (`filesDir/offline_media/<userId>/`) backed by `SadifyOfflineDatabase`.
 * Survives WebView sleep and screen lock; cleanly supports progress, cancellation,
 * Range resume, expired signed URL signals, storage checks, and byte-level integrity checks.
 */
class SadifyDownloadService : Service() {

    data class DownloadRequestPayload(
        val userId: String,
        val songId: String,
        val fileHash: String,
        val songTitle: String,
        val songJson: String,
        val audioUrl: String,
        val coverUrl: String,
        val extension: String,
        val expectedBytes: Long
    )

    interface EventListener {
        fun onProgress(userId: String, songId: String, progressPct: Int, bytesDownloaded: Long, totalBytes: Long)
        fun onCompleted(record: SadifyOfflineDatabase.OfflineTrackRecord)
        fun onFailed(userId: String, songId: String, errorMessage: String, needsUrlRefresh: Boolean, cancelled: Boolean)
    }

    companion object {
        private const val CHANNEL_ID = "sadify_offline_downloads"
        private const val NOTIFICATION_ID = 4107
        private const val MIN_SAFETY_FREE_BYTES = 25L * 1024L * 1024L
        private const val ACTION_ENQUEUE = "com.sadify.app.action.ENQUEUE_DOWNLOAD"

        private val queue = ConcurrentLinkedQueue<DownloadRequestPayload>()
        private val pendingKeys = ConcurrentHashMap.newKeySet<String>()
        private val cancelledFlags = ConcurrentHashMap<String, AtomicBoolean>()
        private val activeCalls = ConcurrentHashMap<String, Call>()

        @Volatile
        private var currentRunningKey: String? = null

        @Volatile
        private var eventListener: EventListener? = null

        fun setEventListener(listener: EventListener?) {
            eventListener = listener
        }

        fun getActiveOrQueuedKeys(): Set<String> {
            val out = HashSet<String>(pendingKeys)
            currentRunningKey?.let { out.add(it) }
            return out
        }

        fun enqueue(context: Context, payload: DownloadRequestPayload): Boolean {
            val taskKey = SadifyOfflineDatabase.makeCompositeKey(payload.userId, payload.songId)
            val db = SadifyOfflineDatabase.getInstance(context)

            val existing = db.findVerifiedDuplicate(payload.userId, payload.songId, payload.fileHash)
            if (existing != null) {
                eventListener?.onCompleted(existing)
                return false
            }

            if (pendingKeys.contains(taskKey) || currentRunningKey == taskKey) {
                return false
            }

            cancelledFlags.remove(taskKey)
            val userDir = getUserOfflineDir(context, payload.userId)
            val baseKey = sanitizeSegment(payload.fileHash.ifBlank { payload.songId }, payload.songId)
            val ext = sanitizeSegment(payload.extension.ifBlank { "mp3" }, "mp3").lowercase(Locale.US)
            val targetAudioFile = File(userDir, "audio_${baseKey}.$ext")

            db.upsertQueuedOrUpdating(
                userId = payload.userId,
                songId = payload.songId,
                fileHash = payload.fileHash,
                songJson = payload.songJson,
                audioPath = targetAudioFile.absolutePath,
                expectedBytes = payload.expectedBytes,
                status = SadifyOfflineDatabase.STATUS_QUEUED,
                progressPct = 0,
                bytesDownloaded = 0L,
                errorMessage = null,
                downloadedAt = nowUtcIso()
            )

            pendingKeys.add(taskKey)
            queue.add(payload)

            val intent = Intent(context.applicationContext, SadifyDownloadService::class.java).apply {
                action = ACTION_ENQUEUE
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.applicationContext.startForegroundService(intent)
            } else {
                context.applicationContext.startService(intent)
            }
            return true
        }

        fun cancel(context: Context, userId: String, songId: String) {
            val taskKey = SadifyOfflineDatabase.makeCompositeKey(userId, songId)
            cancelledFlags.getOrPut(taskKey) { AtomicBoolean(true) }.set(true)
            pendingKeys.remove(taskKey)
            queue.removeAll { SadifyOfflineDatabase.makeCompositeKey(it.userId, it.songId) == taskKey }
            activeCalls.remove(taskKey)?.cancel()

            val db = SadifyOfflineDatabase.getInstance(context)
            val existing = db.getRecord(userId, songId)
            if (existing != null && existing.status != SadifyOfflineDatabase.STATUS_COMPLETED) {
                if (existing.audioPath.isNotBlank()) {
                    val part = File("${existing.audioPath}.part")
                    if (part.exists()) part.delete()
                }
                db.deleteTrack(userId, songId)
            }
            eventListener?.onFailed(userId, songId, "Download cancelled", needsUrlRefresh = false, cancelled = true)
        }

        fun getUserOfflineDir(context: Context, userId: String): File {
            val safeUser = sanitizeSegment(userId, "default_user")
            val rootDir = File(context.filesDir, "offline_media")
            val userDir = File(rootDir, safeUser)
            if (!userDir.exists()) {
                userDir.mkdirs()
            }
            return userDir
        }

        fun resolveSafeChildFile(userDir: File, filePathOrName: String): File? {
            if (filePathOrName.isBlank()) return null
            val candidate = if (filePathOrName.contains(File.separator)) {
                File(filePathOrName)
            } else {
                File(userDir, filePathOrName)
            }
            return try {
                val baseCanon = userDir.canonicalPath + File.separator
                val candCanon = candidate.canonicalPath
                if (candCanon.startsWith(baseCanon)) candidate else null
            } catch (_: Exception) {
                null
            }
        }

        fun sanitizeSegment(raw: String, fallback: String): String {
            val cleaned = raw.replace(Regex("[^a-zA-Z0-9_-]"), "_")
            return if (cleaned.isBlank()) fallback else cleaned
        }

        private fun nowUtcIso(): String {
            val fmt = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
            fmt.timeZone = TimeZone.getTimeZone("UTC")
            return fmt.format(Date())
        }
    }

    private val workerExecutor = Executors.newSingleThreadExecutor()
    private val workerBusy = AtomicBoolean(false)

    private val httpClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(25_000, TimeUnit.MILLISECONDS)
            .readTimeout(60_000, TimeUnit.MILLISECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
            .build()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ensureNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        promoteForeground("Preparing offline download...", 0, true)
        scheduleDrain()
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        workerExecutor.shutdownNow()
        super.onDestroy()
    }

    private fun scheduleDrain() {
        if (!workerBusy.compareAndSet(false, true)) {
            return
        }
        workerExecutor.execute {
            try {
                while (true) {
                    val nextTask = queue.poll() ?: break
                    val taskKey = SadifyOfflineDatabase.makeCompositeKey(nextTask.userId, nextTask.songId)
                    pendingKeys.remove(taskKey)
                    if (cancelledFlags[taskKey]?.get() == true) {
                        cancelledFlags.remove(taskKey)
                        continue
                    }
                    currentRunningKey = taskKey
                    try {
                        processDownload(nextTask)
                    } finally {
                        currentRunningKey = null
                        activeCalls.remove(taskKey)
                        cancelledFlags.remove(taskKey)
                    }
                }
            } finally {
                workerBusy.set(false)
                if (queue.isNotEmpty()) {
                    scheduleDrain()
                } else {
                    stopForegroundSafely()
                    stopSelf()
                }
            }
        }
    }

    private fun processDownload(task: DownloadRequestPayload) {
        val db = SadifyOfflineDatabase.getInstance(this)
        val taskKey = SadifyOfflineDatabase.makeCompositeKey(task.userId, task.songId)
        val cancelFlag = cancelledFlags.getOrPut(taskKey) { AtomicBoolean(false) }

        val duplicate = db.findVerifiedDuplicate(task.userId, task.songId, task.fileHash)
        if (duplicate != null) {
            eventListener?.onCompleted(duplicate)
            return
        }

        val userDir = getUserOfflineDir(this, task.userId)
        val baseKey = sanitizeSegment(task.fileHash.ifBlank { task.songId }, task.songId)
        val ext = sanitizeSegment(task.extension.ifBlank { "mp3" }, "mp3").lowercase(Locale.US)
        val audioFile = File(userDir, "audio_${baseKey}.$ext")
        val partFile = File(userDir, "audio_${baseKey}.$ext.part")
        val coverFile = if (task.coverUrl.isNotBlank()) File(userDir, "cover_${baseKey}.jpg") else null

        val minRequiredBytes = max(task.expectedBytes, 5L * 1024L * 1024L) + MIN_SAFETY_FREE_BYTES
        val availableBytes = queryAvailableBytes()
        if (availableBytes in 1L until minRequiredBytes) {
            val msg = "Insufficient device storage. Free at least ${(minRequiredBytes / (1024 * 1024))} MB and retry."
            db.updateStatusAndProgress(
                task.userId,
                task.songId,
                SadifyOfflineDatabase.STATUS_FAILED,
                0,
                0L,
                errorMessage = msg
            )
            eventListener?.onFailed(task.userId, task.songId, msg, needsUrlRefresh = false, cancelled = false)
            return
        }

        promoteForeground("Downloading ${task.songTitle}", 0, false)
        db.updateStatusAndProgress(task.userId, task.songId, SadifyOfflineDatabase.STATUS_DOWNLOADING, 0, 0L)
        eventListener?.onProgress(task.userId, task.songId, 0, 0L, task.expectedBytes)

        try {
            val existingPartBytes = if (partFile.exists() && partFile.isFile) partFile.length() else 0L
            val reqBuilder = Request.Builder().url(task.audioUrl).get()
            if (existingPartBytes > 0L && (task.expectedBytes <= 0L || existingPartBytes < task.expectedBytes)) {
                reqBuilder.addHeader("Range", "bytes=$existingPartBytes-")
            } else if (existingPartBytes > 0L) {
                partFile.delete()
            }

            val call = httpClient.newCall(reqBuilder.build())
            activeCalls[taskKey] = call

            call.execute().use { response ->
                if (response.code == 401 || response.code == 403) {
                    throw ExpiredSignedUrlException("Authorized download URL expired (HTTP ${response.code})")
                }
                if (response.code == 416 && existingPartBytes > 0L) {
                    // Range mismatch: wipe stale partial file and fail for clean retry
                    partFile.delete()
                    throw IllegalStateException("Partial file range invalid — retry download")
                }
                if (!response.isSuccessful) {
                    throw IllegalStateException("Download failed with HTTP ${response.code}")
                }

                val body = response.body ?: throw IllegalStateException("Empty audio response from server")
                val isPartialResume = response.code == 206 && existingPartBytes > 0L
                val resumeOffset = if (isPartialResume) existingPartBytes else 0L
                val contentLength = body.contentLength()
                val totalExpectedBytes = when {
                    contentLength > 0L -> resumeOffset + contentLength
                    task.expectedBytes > 0L -> task.expectedBytes
                    else -> -1L
                }

                if (totalExpectedBytes > 0L) {
                    val freeNow = queryAvailableBytes()
                    if (freeNow in 1L until (totalExpectedBytes - resumeOffset + 10L * 1024L * 1024L)) {
                        throw IllegalStateException("Insufficient device storage to save complete audio file.")
                    }
                }

                var downloaded = resumeOffset
                var lastPct = -1

                body.byteStream().use { input ->
                    FileOutputStream(partFile, isPartialResume).use { output ->
                        val buffer = ByteArray(32 * 1024)
                        while (true) {
                            if (cancelFlag.get()) {
                                throw InterruptedException("Download cancelled")
                            }
                            val read = input.read(buffer)
                            if (read == -1) break
                            output.write(buffer, 0, read)
                            downloaded += read

                            val pct = if (totalExpectedBytes > 0L) {
                                ((downloaded * 100L) / totalExpectedBytes).toInt().coerceIn(0, 99)
                            } else {
                                0
                            }
                            if (pct != lastPct) {
                                lastPct = pct
                                promoteForeground("Downloading ${task.songTitle}", pct, false)
                                db.updateStatusAndProgress(
                                    task.userId,
                                    task.songId,
                                    SadifyOfflineDatabase.STATUS_DOWNLOADING,
                                    pct,
                                    downloaded,
                                    expectedBytes = if (totalExpectedBytes > 0L) totalExpectedBytes else null
                                )
                                eventListener?.onProgress(
                                    task.userId,
                                    task.songId,
                                    pct,
                                    downloaded,
                                    totalExpectedBytes
                                )
                            }
                        }
                        output.flush()
                    }
                }

                if (cancelFlag.get()) {
                    throw InterruptedException("Download cancelled")
                }

                val finalPartLength = partFile.length()
                if (finalPartLength < 512L) {
                    partFile.delete()
                    throw IllegalStateException("Downloaded audio file is empty or too small.")
                }
                if (totalExpectedBytes > 0L && finalPartLength != totalExpectedBytes) {
                    partFile.delete()
                    throw IllegalStateException(
                        "Incomplete download ($finalPartLength of $totalExpectedBytes bytes). Please retry."
                    )
                }
                if (task.expectedBytes > 0L && finalPartLength != task.expectedBytes) {
                    partFile.delete()
                    throw IllegalStateException(
                        "Integrity check failed: expected ${task.expectedBytes} bytes, received $finalPartLength bytes."
                    )
                }
                if (looksLikeErrorDocument(partFile)) {
                    partFile.delete()
                    throw IllegalStateException("Server returned an invalid audio response.")
                }
            }

            if (task.fileHash.matches(Regex("[0-9a-fA-F]{64}"))) {
                val digest = java.security.MessageDigest.getInstance("SHA-256")
                partFile.inputStream().buffered().use { input ->
                    val bytes = ByteArray(64 * 1024)
                    var read = input.read(bytes)
                    while (read != -1) {
                        digest.update(bytes, 0, read)
                        read = input.read(bytes)
                    }
                }
                val actual = digest.digest().joinToString("") { "%02x".format(it.toInt() and 0xff) }
                if (!actual.equals(task.fileHash, ignoreCase = true)) {
                    partFile.delete()
                    throw IllegalStateException("Integrity check failed: downloaded audio SHA-256 mismatch.")
                }
            }

            if (audioFile.exists()) {
                audioFile.delete()
            }
            if (!partFile.renameTo(audioFile)) {
                throw IllegalStateException("Unable to move downloaded track into private storage.")
            }
            val verifiedAudioBytes = audioFile.length()

            var coverSizeBytes = 0L
            var resolvedCoverPath: String? = null
            var resolvedCoverUri: String? = null
            if (coverFile != null) {
                if (coverFile.exists() && coverFile.length() > 0L) {
                    coverSizeBytes = coverFile.length()
                    resolvedCoverPath = coverFile.absolutePath
                    resolvedCoverUri = Uri.fromFile(coverFile).toString()
                } else {
                    try {
                        val coverReq = Request.Builder().url(task.coverUrl).get().build()
                        httpClient.newCall(coverReq).execute().use { cResp ->
                            if (cResp.isSuccessful) {
                                val coverPart = File("${coverFile.absolutePath}.part")
                                cResp.body?.byteStream()?.use { cIn ->
                                    FileOutputStream(coverPart).use { cOut ->
                                        cIn.copyTo(cOut)
                                    }
                                }
                                if (coverPart.exists() && coverPart.length() > 0L) {
                                    if (coverFile.exists()) coverFile.delete()
                                    coverPart.renameTo(coverFile)
                                } else if (coverPart.exists()) {
                                    coverPart.delete()
                                }
                                if (coverFile.exists() && coverFile.length() > 0L) {
                                    coverSizeBytes = coverFile.length()
                                    resolvedCoverPath = coverFile.absolutePath
                                    resolvedCoverUri = Uri.fromFile(coverFile).toString()
                                }
                            }
                        }
                    } catch (_: Exception) {
                        // Cover image download is non-fatal
                    }
                }
            }

            val completedAt = nowUtcIso()
            val audioUri = Uri.fromFile(audioFile).toString()
            db.markCompleted(
                userId = task.userId,
                songId = task.songId,
                fileHash = task.fileHash,
                songJson = task.songJson,
                audioPath = audioFile.absolutePath,
                audioUri = audioUri,
                audioSizeBytes = verifiedAudioBytes,
                coverPath = resolvedCoverPath,
                coverUri = resolvedCoverUri,
                coverSizeBytes = coverSizeBytes,
                expectedBytes = verifiedAudioBytes,
                downloadedAt = completedAt
            )

            eventListener?.onProgress(task.userId, task.songId, 100, verifiedAudioBytes, verifiedAudioBytes)
            db.getRecord(task.userId, task.songId)?.let { verifiedRec ->
                eventListener?.onCompleted(verifiedRec)
            }
        } catch (cancelled: InterruptedException) {
            if (partFile.exists()) partFile.delete()
            db.deleteTrack(task.userId, task.songId)
            eventListener?.onFailed(
                task.userId,
                task.songId,
                cancelled.message ?: "Download cancelled",
                needsUrlRefresh = false,
                cancelled = true
            )
        } catch (expired: ExpiredSignedUrlException) {
            val msg = expired.message ?: "Authorized URL expired"
            db.updateStatusAndProgress(
                task.userId,
                task.songId,
                SadifyOfflineDatabase.STATUS_FAILED,
                0,
                if (partFile.exists()) partFile.length() else 0L,
                errorMessage = msg
            )
            eventListener?.onFailed(
                task.userId,
                task.songId,
                msg,
                needsUrlRefresh = true,
                cancelled = false
            )
        } catch (err: Exception) {
            val wasCancelled = cancelFlag.get()
            if (wasCancelled && partFile.exists()) {
                partFile.delete()
                db.deleteTrack(task.userId, task.songId)
            } else {
                db.updateStatusAndProgress(
                    task.userId,
                    task.songId,
                    SadifyOfflineDatabase.STATUS_FAILED,
                    0,
                    if (partFile.exists()) partFile.length() else 0L,
                    errorMessage = err.localizedMessage ?: "Download failed"
                )
            }
            eventListener?.onFailed(
                task.userId,
                task.songId,
                if (wasCancelled) "Download cancelled" else (err.localizedMessage ?: "Download failed"),
                needsUrlRefresh = false,
                cancelled = wasCancelled
            )
        }
    }

    private fun looksLikeErrorDocument(file: File): Boolean {
        return try {
            val buf = ByteArray(128)
            val read = FileInputStream(file).use { it.read(buf) }
            if (read <= 0) return true
            val head = String(buf, 0, read, Charsets.UTF_8).trimStart().lowercase(Locale.US)
            head.startsWith("<!doctype html") || head.startsWith("<html") || head.startsWith("<error>")
        } catch (_: Exception) {
            false
        }
    }

    private fun queryAvailableBytes(): Long {
        return try {
            StatFs(filesDir.absolutePath).availableBytes
        } catch (_: Exception) {
            0L
        }
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            val channel = NotificationChannel(
                CHANNEL_ID,
                "SADify Offline Downloads",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Shows progress for background offline song downloads"
                setShowBadge(false)
            }
            nm.createNotificationChannel(channel)
        }
    }

    private fun promoteForeground(text: String, progressPct: Int, indeterminate: Boolean) {
        val launchIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pi = PendingIntent.getActivity(
            this,
            0,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle("SADify Offline Vault")
            .setContentText(text)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(pi)
            .setProgress(100, progressPct.coerceIn(0, 100), indeterminate)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ServiceCompat.startForeground(
                this,
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun stopForegroundSafely() {
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    }

    private class ExpiredSignedUrlException(message: String) : IllegalStateException(message)
}
