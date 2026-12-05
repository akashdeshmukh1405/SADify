package com.sadify.app.audio

import android.Manifest
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.StatFs
import android.provider.Settings
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.common.util.concurrent.ListenableFuture
import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.max

@CapacitorPlugin(name = "SadifyAudio")
class SadifyAudioPlugin : Plugin() {

    private var controllerFuture: ListenableFuture<MediaController>? = null
    private var mediaController: MediaController? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private var isTickerRunning = false
    private val downloadExecutor = Executors.newFixedThreadPool(2)
    private val downloadHttpClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(20_000, TimeUnit.MILLISECONDS)
            .readTimeout(45_000, TimeUnit.MILLISECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
            .build()
    }
    private val activeDownloadCalls = ConcurrentHashMap<String, Call>()
    private val cancelledDownloadFlags = ConcurrentHashMap<String, AtomicBoolean>()

    private val positionTicker = object : Runnable {
        override fun run() {
            val controller = mediaController
            if (controller != null && controller.isPlaying) {
                emitPositionChanged(controller)
                mainHandler.postDelayed(this, 500L)
            } else {
                isTickerRunning = false
            }
        }
    }

    private val playerListener = object : Player.Listener {
        override fun onIsPlayingChanged(isPlaying: Boolean) {
            val controller = mediaController ?: return
            emitPlaybackStateChanged(controller)
            if (isPlaying) {
                startPositionTicker()
            } else {
                stopPositionTicker()
                emitPositionChanged(controller)
            }
        }

        override fun onPlaybackStateChanged(playbackState: Int) {
            val controller = mediaController ?: return
            emitPlaybackStateChanged(controller)
            emitPositionChanged(controller)
        }

        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            val controller = mediaController ?: return
            val data = JSObject().apply {
                put("currentIndex", controller.currentMediaItemIndex)
                put("mediaId", mediaItem?.mediaId ?: JSONObject.NULL)
            }
            notifyListeners("trackChanged", data)
            emitPositionChanged(controller)
        }

        override fun onRepeatModeChanged(repeatMode: Int) {
            val controller = mediaController ?: return
            emitPlaybackStateChanged(controller)
        }

        override fun onShuffleModeEnabledChanged(shuffleModeEnabled: Boolean) {
            val controller = mediaController ?: return
            emitPlaybackStateChanged(controller)
        }

        override fun onPlayerError(error: PlaybackException) {
            val isNetworkError =
                error.errorCode == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED ||
                error.errorCode == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT ||
                error.errorCode == PlaybackException.ERROR_CODE_IO_UNSPECIFIED

            val friendlyMessage = if (isNetworkError) {
                "Offline or unstable connection — tap to retry"
            } else {
                error.localizedMessage ?: "Native playback error"
            }

            val data = JSObject().apply {
                put("message", friendlyMessage)
                put("errorCode", error.errorCodeName)
                put("isNetworkError", isNetworkError)
            }
            notifyListeners("playerError", data)
            mediaController?.let { emitPlaybackStateChanged(it) }
        }
    }

    override fun load() {
        super.load()
        ensureController(null)
    }

    override fun handleOnDestroy() {
        stopPositionTicker()
        activeDownloadCalls.values.forEach { it.cancel() }
        activeDownloadCalls.clear()
        downloadExecutor.shutdownNow()
        mediaController?.removeListener(playerListener)
        controllerFuture?.let { MediaController.releaseFuture(it) }
        mediaController = null
        controllerFuture = null
        super.handleOnDestroy()
    }

    private fun ensureController(onReady: ((MediaController) -> Unit)?) {
        val existing = mediaController
        if (existing != null) {
            if (onReady != null) {
                mainHandler.post { onReady(existing) }
            }
            return
        }

        if (controllerFuture == null) {
            val sessionToken = SessionToken(
                context,
                ComponentName(context, PlaybackService::class.java)
            )
            val future = MediaController.Builder(context, sessionToken).buildAsync()
            controllerFuture = future
            future.addListener(
                {
                    try {
                        val controller = future.get()
                        controller.addListener(playerListener)
                        mediaController = controller
                        onReady?.invoke(controller)
                    } catch (e: Exception) {
                        val err = JSObject().apply {
                            put("message", e.localizedMessage ?: "Failed to connect PlaybackService")
                            put("errorCode", "CONTROLLER_CONNECT_FAILED")
                        }
                        notifyListeners("playerError", err)
                    }
                },
                ContextCompat.getMainExecutor(context)
            )
        } else if (onReady != null) {
            controllerFuture?.addListener(
                {
                    mediaController?.let(onReady)
                },
                ContextCompat.getMainExecutor(context)
            )
        }
    }

    private fun withController(call: PluginCall, action: (MediaController) -> Unit) {
        ensureController { controller ->
            try {
                action(controller)
            } catch (e: Exception) {
                call.reject(e.localizedMessage ?: "MediaController operation failed", e)
            }
        }
    }

    private fun startPositionTicker() {
        if (!isTickerRunning) {
            isTickerRunning = true
            mainHandler.post(positionTicker)
        }
    }

    private fun stopPositionTicker() {
        isTickerRunning = false
        mainHandler.removeCallbacks(positionTicker)
    }

    private fun mapPlaybackStateLabel(controller: MediaController): String {
        return when (controller.playbackState) {
            Player.STATE_IDLE -> if (controller.playerError != null) "error" else "idle"
            Player.STATE_BUFFERING -> "loading"
            Player.STATE_READY -> if (controller.isPlaying || controller.playWhenReady) "playing" else "paused"
            Player.STATE_ENDED -> "paused"
            else -> "idle"
        }
    }

    private fun mapRepeatModeLabel(repeatMode: Int): String {
        return when (repeatMode) {
            Player.REPEAT_MODE_ONE -> "one"
            Player.REPEAT_MODE_ALL -> "all"
            else -> "off"
        }
    }

    private fun buildStatePayload(controller: MediaController): JSObject {
        val currentPositionSeconds = max(0L, controller.currentPosition / 1000L).toInt()
        val rawDuration = controller.duration
        val durationSeconds = if (rawDuration > 0L) (rawDuration / 1000L).toInt() else 0

        return JSObject().apply {
            put("isPlaying", controller.isPlaying)
            put("isBuffering", controller.playbackState == Player.STATE_BUFFERING)
            put("playbackState", mapPlaybackStateLabel(controller))
            put("currentIndex", controller.currentMediaItemIndex)
            put("mediaId", controller.currentMediaItem?.mediaId ?: JSONObject.NULL)
            put("currentTimeSeconds", currentPositionSeconds)
            put("durationSeconds", durationSeconds)
            put("shuffle", controller.shuffleModeEnabled)
            put("repeat", mapRepeatModeLabel(controller.repeatMode))
        }
    }

    private fun emitPlaybackStateChanged(controller: MediaController) {
        notifyListeners("playbackStateChanged", buildStatePayload(controller))
    }

    private fun emitPositionChanged(controller: MediaController) {
        val currentPositionSeconds = max(0L, controller.currentPosition / 1000L).toInt()
        val rawDuration = controller.duration
        val durationSeconds = if (rawDuration > 0L) (rawDuration / 1000L).toInt() else 0

        val data = JSObject().apply {
            put("currentTimeSeconds", currentPositionSeconds)
            put("durationSeconds", durationSeconds)
        }
        notifyListeners("positionChanged", data)
    }

    private fun jsonToMediaItem(obj: JSONObject): MediaItem {
        val id = obj.optString("id", "")
        val title = obj.optString("title", "Unknown Title")
        val artist = obj.optString("artist", "Unknown Artist")
        val album = obj.optString("album", "Single")
        val streamUrl = obj.optString("streamUrl", "")
        val coverUrl = obj.optString("coverUrl", "")

        val metadataBuilder = MediaMetadata.Builder()
            .setTitle(title)
            .setArtist(artist)
            .setAlbumTitle(album)

        if (coverUrl.isNotBlank()) {
            metadataBuilder.setArtworkUri(Uri.parse(coverUrl))
        }

        val itemBuilder = MediaItem.Builder()
            .setMediaId(id)
            .setMediaMetadata(metadataBuilder.build())

        if (streamUrl.isNotBlank()) {
            itemBuilder.setUri(Uri.parse(streamUrl))
        }

        return itemBuilder.build()
    }

    @PluginMethod
    fun loadAndPlay(call: PluginCall) {
        val tracksArray: JSArray = call.getArray("tracks") ?: run {
            call.reject("tracks array is required")
            return
        }
        val startIndex = call.getInt("startIndex") ?: 0
        val autoPlay = call.getBoolean("autoPlay") ?: true

        val items = mutableListOf<MediaItem>()
        for (i in 0 until tracksArray.length()) {
            val obj = tracksArray.optJSONObject(i) ?: continue
            items.add(jsonToMediaItem(obj))
        }

        withController(call) { controller ->
            if (items.isEmpty()) {
                controller.clearMediaItems()
                controller.stop()
                call.resolve(buildStatePayload(controller))
                return@withController
            }

            val safeIndex = startIndex.coerceIn(0, items.lastIndex)
            controller.setMediaItems(items, safeIndex, 0L)
            controller.prepare()
            controller.playWhenReady = autoPlay
            if (autoPlay) {
                controller.play()
            }
            call.resolve(buildStatePayload(controller))
        }
    }

    @PluginMethod
    fun updateTrackStreamUrl(call: PluginCall) {
        val index = call.getInt("index") ?: run {
            call.reject("index is required")
            return
        }
        val trackObj = call.getObject("track") ?: run {
            call.reject("track object is required")
            return
        }

        val updatedItem = jsonToMediaItem(trackObj)
        withController(call) { controller ->
            if (index in 0 until controller.mediaItemCount) {
                controller.replaceMediaItem(index, updatedItem)
            }
            call.resolve()
        }
    }

    @PluginMethod
    fun insertNext(call: PluginCall) {
        val trackObj = call.getObject("track") ?: run {
            call.reject("track object is required")
            return
        }
        val item = jsonToMediaItem(trackObj)

        withController(call) { controller ->
            val insertIndex = if (controller.mediaItemCount == 0 || controller.currentMediaItemIndex < 0) {
                0
            } else {
                controller.currentMediaItemIndex + 1
            }
            controller.addMediaItem(insertIndex, item)
            call.resolve()
        }
    }

    @PluginMethod
    fun addToQueue(call: PluginCall) {
        val trackObj = call.getObject("track") ?: run {
            call.reject("track object is required")
            return
        }
        val item = jsonToMediaItem(trackObj)

        withController(call) { controller ->
            controller.addMediaItem(item)
            call.resolve()
        }
    }

    @PluginMethod
    fun removeFromQueue(call: PluginCall) {
        val index = call.getInt("index") ?: run {
            call.reject("index is required")
            return
        }

        withController(call) { controller ->
            if (index in 0 until controller.mediaItemCount && index != controller.currentMediaItemIndex) {
                controller.removeMediaItem(index)
            }
            call.resolve()
        }
    }

    @PluginMethod
    fun reorderQueue(call: PluginCall) {
        val fromIndex = call.getInt("fromIndex") ?: -1
        val toIndex = call.getInt("toIndex") ?: -1

        withController(call) { controller ->
            if (
                fromIndex in 0 until controller.mediaItemCount &&
                toIndex in 0 until controller.mediaItemCount &&
                fromIndex != toIndex
            ) {
                controller.moveMediaItem(fromIndex, toIndex)
            }
            call.resolve()
        }
    }

    @PluginMethod
    fun play(call: PluginCall) {
        withController(call) { controller ->
            controller.playWhenReady = true
            controller.play()
            call.resolve(buildStatePayload(controller))
        }
    }

    @PluginMethod
    fun pause(call: PluginCall) {
        withController(call) { controller ->
            controller.pause()
            call.resolve(buildStatePayload(controller))
        }
    }

    @PluginMethod
    fun seekTo(call: PluginCall) {
        val positionSeconds = call.getDouble("positionSeconds") ?: 0.0
        val positionMs = max(0L, (positionSeconds * 1000.0).toLong())

        withController(call) { controller ->
            controller.seekTo(positionMs)
            emitPositionChanged(controller)
            call.resolve()
        }
    }

    @PluginMethod
    fun next(call: PluginCall) {
        withController(call) { controller ->
            if (controller.hasNextMediaItem()) {
                controller.seekToNextMediaItem()
                controller.play()
            } else if (controller.repeatMode == Player.REPEAT_MODE_ALL && controller.mediaItemCount > 0) {
                controller.seekTo(0, 0L)
                controller.play()
            } else {
                controller.pause()
                controller.seekTo(0L)
            }
            call.resolve()
        }
    }

    @PluginMethod
    fun previous(call: PluginCall) {
        withController(call) { controller ->
            if (controller.currentPosition > 3000L) {
                controller.seekTo(0L)
            } else if (controller.hasPreviousMediaItem()) {
                controller.seekToPreviousMediaItem()
                controller.play()
            } else {
                controller.seekTo(0L)
            }
            call.resolve()
        }
    }

    @PluginMethod
    fun setShuffle(call: PluginCall) {
        val enabled = call.getBoolean("enabled") ?: false
        withController(call) { controller ->
            controller.shuffleModeEnabled = enabled
            call.resolve()
        }
    }

    @PluginMethod
    fun setRepeat(call: PluginCall) {
        val mode = call.getString("mode", "off")?.uppercase() ?: "OFF"
        val repeatMode = when (mode) {
            "ONE" -> Player.REPEAT_MODE_ONE
            "ALL" -> Player.REPEAT_MODE_ALL
            else -> Player.REPEAT_MODE_OFF
        }
        withController(call) { controller ->
            controller.repeatMode = repeatMode
            call.resolve()
        }
    }

    @PluginMethod
    fun getCurrentState(call: PluginCall) {
        withController(call) { controller ->
            call.resolve(buildStatePayload(controller))
        }
    }

    @PluginMethod
    fun isIgnoringBatteryOptimizations(call: PluginCall) {
        val powerManager = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
        val isUnrestricted = powerManager?.isIgnoringBatteryOptimizations(context.packageName) ?: false
        val result = JSObject().apply {
            put("isUnrestricted", isUnrestricted)
        }
        call.resolve(result)
    }

    @PluginMethod
    fun openBatteryOptimizationSettings(call: PluginCall) {
        val powerManager = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
        val isUnrestricted = powerManager?.isIgnoringBatteryOptimizations(context.packageName) ?: false

        var opened = false
        try {
            val batteryIntent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            context.startActivity(batteryIntent)
            opened = true
        } catch (_: Exception) {
            try {
                val appDetailsIntent = Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:${context.packageName}")
                ).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
                context.startActivity(appDetailsIntent)
                opened = true
            } catch (e: Exception) {
                call.reject("Unable to open battery optimization settings", e)
                return
            }
        }

        val result = JSObject().apply {
            put("isUnrestricted", isUnrestricted)
            put("opened", opened)
        }
        call.resolve(result)
    }

    @PluginMethod
    fun getNotificationPermissionStatus(call: PluginCall) {
        val granted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }

        val result = JSObject().apply {
            put("granted", granted)
        }
        call.resolve(result)
    }

    @PluginMethod
    fun requestNotificationPermission(call: PluginCall) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            call.resolve(JSObject().apply { put("granted", true) })
            return
        }

        val alreadyGranted = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED

        if (alreadyGranted) {
            call.resolve(JSObject().apply { put("granted", true) })
            return
        }

        val act = activity
        if (act != null) {
            ActivityCompat.requestPermissions(
                act,
                arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                1001
            )
            call.resolve(JSObject().apply { put("granted", false); put("requested", true) })
            return
        }

        try {
            val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            context.startActivity(intent)
            call.resolve(JSObject().apply { put("granted", false); put("requested", true) })
        } catch (e: Exception) {
            call.reject("Unable to open notification settings", e)
        }
    }

    private fun sanitizeSegment(raw: String, fallback: String): String {
        val cleaned = raw.replace(Regex("[^a-zA-Z0-9_-]"), "_")
        return if (cleaned.isBlank()) fallback else cleaned
    }

    private fun getUserOfflineDir(userId: String): File {
        val safeUser = sanitizeSegment(userId, "default_user")
        val rootDir = File(context.filesDir, "offline_media")
        val userDir = File(rootDir, safeUser)
        if (!userDir.exists()) {
            userDir.mkdirs()
        }
        return userDir
    }

    private fun resolveSafeChildFile(userDir: File, filePathOrName: String): File? {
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

    @PluginMethod
    fun downloadToPrivateStorage(call: PluginCall) {
        val userId = call.getString("userId")?.trim().orEmpty()
        val songId = call.getString("songId")?.trim().orEmpty()
        val fileHash = call.getString("fileHash")?.trim().orEmpty()
        val audioUrl = call.getString("audioUrl")?.trim().orEmpty()
        val coverUrl = call.getString("coverUrl")?.trim().orEmpty()
        val ext = sanitizeSegment(call.getString("extension") ?: "mp3", "mp3").lowercase()

        if (userId.isBlank() || songId.isBlank() || audioUrl.isBlank()) {
            call.reject("userId, songId, and audioUrl are required")
            return
        }

        val taskKey = "${sanitizeSegment(userId, "u")}::${sanitizeSegment(songId, "s")}"
        val cancelFlag = AtomicBoolean(false)
        cancelledDownloadFlags[taskKey] = cancelFlag

        downloadExecutor.execute {
            val userDir = getUserOfflineDir(userId)
            val baseKey = sanitizeSegment(fileHash.ifBlank { songId }, songId)
            val audioFile = File(userDir, "audio_${baseKey}.$ext")
            val partFile = File(userDir, "audio_${baseKey}.$ext.part")
            val coverFile = if (coverUrl.isNotBlank()) File(userDir, "cover_${baseKey}.jpg") else null

            try {
                var audioBytes: Long
                if (audioFile.exists() && audioFile.length() > 0L) {
                    audioBytes = audioFile.length()
                    emitDownloadProgress(userId, songId, 100, audioBytes, audioBytes)
                } else {
                    if (partFile.exists()) {
                        partFile.delete()
                    }
                    val request = Request.Builder().url(audioUrl).get().build()
                    val okCall = downloadHttpClient.newCall(request)
                    activeDownloadCalls[taskKey] = okCall

                    okCall.execute().use { response ->
                        if (!response.isSuccessful) {
                            throw IllegalStateException("Download failed with HTTP ${response.code}")
                        }
                        val body = response.body ?: throw IllegalStateException("Empty audio response body")
                        val totalBytes = body.contentLength()
                        var downloaded = 0L
                        var lastPct = -1

                        body.byteStream().use { input ->
                            FileOutputStream(partFile).use { output ->
                                val buffer = ByteArray(16 * 1024)
                                while (true) {
                                    if (cancelFlag.get()) {
                                        throw InterruptedException("Download cancelled")
                                    }
                                    val read = input.read(buffer)
                                    if (read == -1) break
                                    output.write(buffer, 0, read)
                                    downloaded += read
                                    val pct = if (totalBytes > 0L) {
                                        ((downloaded * 100L) / totalBytes).toInt().coerceIn(0, 99)
                                    } else {
                                        0
                                    }
                                    if (pct != lastPct) {
                                        lastPct = pct
                                        emitDownloadProgress(userId, songId, pct, downloaded, totalBytes)
                                    }
                                }
                                output.flush()
                            }
                        }
                    }

                    if (cancelFlag.get()) {
                        throw InterruptedException("Download cancelled")
                    }

                    if (audioFile.exists()) {
                        audioFile.delete()
                    }
                    if (!partFile.renameTo(audioFile)) {
                        throw IllegalStateException("Failed to finalize downloaded audio file")
                    }
                    audioBytes = audioFile.length()
                }

                var coverSizeBytes = 0L
                var resolvedCoverPath: String? = null
                var resolvedCoverUri: String? = null

                if (coverFile != null) {
                    if (coverFile.exists() && coverFile.length() > 0L) {
                        coverSizeBytes = coverFile.length()
                        resolvedCoverPath = coverFile.absolutePath
                        resolvedCoverUri = Uri.fromFile(coverFile).toString()
                    } else if (!cancelFlag.get()) {
                        try {
                            val coverReq = Request.Builder().url(coverUrl).get().build()
                            downloadHttpClient.newCall(coverReq).execute().use { coverResp ->
                                if (coverResp.isSuccessful) {
                                    coverResp.body?.byteStream()?.use { cIn ->
                                        FileOutputStream(coverFile).use { cOut ->
                                            cIn.copyTo(cOut)
                                        }
                                    }
                                    if (coverFile.exists() && coverFile.length() > 0L) {
                                        coverSizeBytes = coverFile.length()
                                        resolvedCoverPath = coverFile.absolutePath
                                        resolvedCoverUri = Uri.fromFile(coverFile).toString()
                                    }
                                }
                            }
                        } catch (_: Exception) {
                            // Cover image download failure is non-fatal
                        }
                    }
                }

                emitDownloadProgress(userId, songId, 100, audioBytes, audioBytes)

                val result = JSObject().apply {
                    put("audioPath", audioFile.absolutePath)
                    put("audioUri", Uri.fromFile(audioFile).toString())
                    put("audioSizeBytes", audioBytes)
                    put("coverPath", resolvedCoverPath ?: JSONObject.NULL)
                    put("coverUri", resolvedCoverUri ?: JSONObject.NULL)
                    put("coverSizeBytes", coverSizeBytes)
                }
                mainHandler.post { call.resolve(result) }
            } catch (cancelled: InterruptedException) {
                if (partFile.exists()) partFile.delete()
                mainHandler.post { call.reject(cancelled.message ?: "Download cancelled", "CANCELLED") }
            } catch (e: Exception) {
                if (partFile.exists()) partFile.delete()
                val msg = if (cancelFlag.get()) "Download cancelled" else (e.localizedMessage ?: "Download failed")
                val code = if (cancelFlag.get()) "CANCELLED" else "DOWNLOAD_FAILED"
                mainHandler.post { call.reject(msg, code, e) }
            } finally {
                activeDownloadCalls.remove(taskKey)
                cancelledDownloadFlags.remove(taskKey)
            }
        }
    }

    private fun emitDownloadProgress(
        userId: String,
        songId: String,
        progressPct: Int,
        bytesDownloaded: Long,
        totalBytes: Long
    ) {
        val data = JSObject().apply {
            put("userId", userId)
            put("songId", songId)
            put("progressPct", progressPct)
            put("bytesDownloaded", bytesDownloaded)
            put("totalBytes", totalBytes)
        }
        mainHandler.post { notifyListeners("downloadProgress", data) }
    }

    @PluginMethod
    fun cancelPrivateDownload(call: PluginCall) {
        val userId = call.getString("userId")?.trim().orEmpty()
        val songId = call.getString("songId")?.trim().orEmpty()
        if (userId.isBlank() || songId.isBlank()) {
            call.resolve()
            return
        }
        val taskKey = "${sanitizeSegment(userId, "u")}::${sanitizeSegment(songId, "s")}"
        cancelledDownloadFlags[taskKey]?.set(true)
        activeDownloadCalls.remove(taskKey)?.cancel()
        call.resolve()
    }

    @PluginMethod
    fun deletePrivateTrack(call: PluginCall) {
        val userId = call.getString("userId")?.trim().orEmpty()
        val audioPath = call.getString("audioPath")?.trim().orEmpty()
        val coverPath = call.getString("coverPath")?.trim().orEmpty()
        if (userId.isBlank()) {
            call.reject("userId is required")
            return
        }

        val userDir = getUserOfflineDir(userId)
        resolveSafeChildFile(userDir, audioPath)?.let { if (it.exists()) it.delete() }
        resolveSafeChildFile(userDir, coverPath)?.let { if (it.exists()) it.delete() }
        call.resolve()
    }

    @PluginMethod
    fun checkPrivateFileExists(call: PluginCall) {
        val userId = call.getString("userId")?.trim().orEmpty()
        val audioPath = call.getString("audioPath")?.trim().orEmpty()
        val coverPath = call.getString("coverPath")?.trim().orEmpty()
        if (userId.isBlank() || audioPath.isBlank()) {
            call.resolve(JSObject().apply { put("exists", false) })
            return
        }

        val userDir = getUserOfflineDir(userId)
        val audioFile = resolveSafeChildFile(userDir, audioPath)
        val exists = audioFile != null && audioFile.exists() && audioFile.length() > 0L
        val coverFile = if (exists) resolveSafeChildFile(userDir, coverPath) else null
        val hasCover = coverFile != null && coverFile.exists() && coverFile.length() > 0L

        call.resolve(JSObject().apply {
            put("exists", exists)
            put("audioUri", if (exists) Uri.fromFile(audioFile!!).toString() else JSONObject.NULL)
            put("coverUri", if (hasCover) Uri.fromFile(coverFile!!).toString() else JSONObject.NULL)
            put("totalBytes", (audioFile?.length() ?: 0L) + (if (hasCover) coverFile!!.length() else 0L))
        })
    }

    @PluginMethod
    fun getPrivateStorageStats(call: PluginCall) {
        val userId = call.getString("userId")?.trim().orEmpty()
        if (userId.isBlank()) {
            call.reject("userId is required")
            return
        }

        val userDir = getUserOfflineDir(userId)
        var usedBytes = 0L
        userDir.listFiles()?.forEach { file ->
            if (file.isFile && !file.name.endsWith(".part")) {
                usedBytes += file.length()
            }
        }
        val availableBytes = try {
            StatFs(context.filesDir.absolutePath).availableBytes
        } catch (_: Exception) {
            0L
        }

        call.resolve(JSObject().apply {
            put("usedBytes", usedBytes)
            put("availableBytes", availableBytes)
        })
    }

    @PluginMethod
    fun setAnalyticsUser(call: PluginCall) {
        val userId = call.getString("userId")
        PlaybackService.setActiveUserId(context, userId)
        call.resolve()
    }

    @PluginMethod
    fun drainNativeListeningMetrics(call: PluginCall) {
        val userId = call.getString("userId")
        val buckets = PlaybackService.drainListeningMetricsForUser(context, userId)
        val result = JSObject().apply {
            put("buckets", buckets)
        }
        call.resolve(result)
    }

    @PluginMethod
    fun setSoundStudioConfig(call: PluginCall) {
        val masterEnabled = call.getBoolean("masterEnabled") ?: true
        val eqEnabled = call.getBoolean("eqEnabled") ?: true
        val bandsArr = call.getArray("bands")
        val bands = FloatArray(10)
        if (bandsArr != null) {
            for (i in 0 until minOf(10, bandsArr.length())) {
                bands[i] = bandsArr.optDouble(i, 0.0).toFloat().coerceIn(-12f, 12f)
            }
        }
        val bassBoostPct = (call.getInt("bassBoostPct") ?: 0).coerceIn(0, 100)
        val trebleBoostPct = (call.getInt("trebleBoostPct") ?: 0).coerceIn(0, 100)
        val virtualSurroundPct = (call.getInt("virtualSurroundPct") ?: 0).coerceIn(0, 100)
        val spatial8dPct = (call.getInt("spatial8dPct") ?: 0).coerceIn(0, 100)
        val vinylWarmthPct = (call.getInt("vinylWarmthPct") ?: 0).coerceIn(0, 100)
        val lofiWarmthFilterPct = (call.getInt("lofiWarmthFilterPct") ?: 0).coerceIn(0, 100)
        val loudnessEnabled = call.getBoolean("loudnessEnabled") ?: false
        val stereoBalance = (call.getDouble("stereoBalance") ?: 0.0).toFloat().coerceIn(-1f, 1f)
        val reverbPreset = call.getString("reverbPreset") ?: "off"
        val playbackSpeed = (call.getDouble("playbackSpeed") ?: 1.0).toFloat().coerceIn(0.5f, 2.0f)
        val pitchSemitones = (call.getDouble("pitchSemitones") ?: 0.0).toFloat().coerceIn(-6f, 6f)
        val crossfadeSeconds = (call.getInt("crossfadeSeconds") ?: 0).coerceIn(0, 12)
        val normalizationEnabled = call.getBoolean("normalizationEnabled") ?: false
        val agcEnabled = call.getBoolean("agcEnabled") ?: false
        val clippingProtectionEnabled = call.getBoolean("clippingProtectionEnabled") ?: true

        PlaybackService.updateSoundStudioConfig(
            config = SadifySoundStudioProcessor.Config(
                masterEnabled = masterEnabled,
                eqEnabled = eqEnabled,
                bands = bands,
                bassBoostPct = bassBoostPct,
                trebleBoostPct = trebleBoostPct,
                virtualSurroundPct = virtualSurroundPct,
                spatial8dPct = spatial8dPct,
                vinylWarmthPct = vinylWarmthPct,
                lofiWarmthFilterPct = lofiWarmthFilterPct,
                loudnessEnabled = loudnessEnabled,
                stereoBalance = stereoBalance,
                reverbPreset = reverbPreset,
                normalizationEnabled = normalizationEnabled,
                agcEnabled = agcEnabled,
                clippingProtectionEnabled = clippingProtectionEnabled
            ),
            playbackSpeed = playbackSpeed,
            pitchSemitones = pitchSemitones,
            crossfadeSeconds = crossfadeSeconds
        )
        call.resolve()
    }

    @PluginMethod
    fun getAudioCapabilities(call: PluginCall) {
        var hardwareEqBands = 0
        try {
            val probeEq = android.media.audiofx.Equalizer(0, 0)
            hardwareEqBands = probeEq.numberOfBands.toInt()
            probeEq.release()
        } catch (_: Exception) {
            hardwareEqBands = 5
        }

        call.resolve(JSObject().apply {
            put("platform", "android")
            put("supportsEq", true)
            put("supportsEffects", true)
            put("supportsIndependentPitch", true)
            put("supportsLinkedSpeedPitch", true)
            put("supports8dAudio", true)
            put("supportsVinylTexture", true)
            put("supportsStereoBalance", true)
            put("supportsReverb", true)
            put("supportsCrossfade", true)
            put("supportsVisualizer", true)
            put("supportsVolumeNormalization", true)
            put("deviceEqBands", maxOf(10, hardwareEqBands))
        })
    }

    @PluginMethod
    fun getVisualizerFrame(call: PluginCall) {
        val (bars, waveform) = PlaybackService.getVisualizerFrame()
        val barsArray = JSArray()
        for (v in bars) barsArray.put(v.toDouble())
        val waveArray = JSArray()
        for (v in waveform) waveArray.put(v.toDouble())

        call.resolve(JSObject().apply {
            put("bars", barsArray)
            put("waveform", waveArray)
        })
    }
}
