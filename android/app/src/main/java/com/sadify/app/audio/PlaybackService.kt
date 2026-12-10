package com.sadify.app.audio

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import com.sadify.app.MainActivity
import okhttp3.OkHttpClient
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.TimeUnit
import kotlin.math.max
import kotlin.math.pow

@OptIn(UnstableApi::class)
class PlaybackService : MediaSessionService() {

    private var mediaSession: MediaSession? = null
    private var playingSinceElapsedMs: Long = 0L
    private var activeTrackId: String? = null
    private var activeTrackContinuousMs: Long = 0L
    private var activeTrackPlayCounted: Boolean = false
    private val mainHandler = Handler(Looper.getMainLooper())
    private var crossfadeTickRunning = false
    private var crossfadeTransitioning = false
    private var fadeInStartedAtMs = 0L

    private val crossfadeRunnable = object : Runnable {
        override fun run() {
            val player = mediaSession?.player
            val cfSecs = currentCrossfadeSeconds
            if (player == null || !currentMasterEnabled || cfSecs <= 0) {
                soundProcessor.setCrossfadeGain(1.0f)
                crossfadeTransitioning = false
                fadeInStartedAtMs = 0L
                crossfadeTickRunning = false
                return
            }

            if (fadeInStartedAtMs > 0L) {
                val elapsed = SystemClock.elapsedRealtime() - fadeInStartedAtMs
                val totalFadeMs = max(500L, cfSecs * 500L)
                val gain = (elapsed.toFloat() / totalFadeMs.toFloat()).coerceIn(0f, 1f)
                soundProcessor.setCrossfadeGain(gain)
                if (gain >= 0.999f) {
                    fadeInStartedAtMs = 0L
                    soundProcessor.setCrossfadeGain(1.0f)
                }
            } else if (player.isPlaying && player.duration > (cfSecs + 2) * 1000L && player.repeatMode != Player.REPEAT_MODE_ONE) {
                val remainingMs = player.duration - player.currentPosition
                val fadeWindowMs = cfSecs * 1000L
                if (remainingMs in 1L..fadeWindowMs && player.hasNextMediaItem()) {
                    val ratio = (remainingMs.toFloat() / fadeWindowMs.toFloat()).coerceIn(0.05f, 1f)
                    soundProcessor.setCrossfadeGain(ratio)
                    if (remainingMs <= 350L && !crossfadeTransitioning) {
                        crossfadeTransitioning = true
                        player.seekToNextMediaItem()
                        fadeInStartedAtMs = SystemClock.elapsedRealtime()
                        soundProcessor.setCrossfadeGain(0.05f)
                        crossfadeTransitioning = false
                    }
                } else {
                    soundProcessor.setCrossfadeGain(1.0f)
                }
            } else {
                soundProcessor.setCrossfadeGain(1.0f)
            }

            mainHandler.postDelayed(this, 120L)
        }
    }

    companion object {
        private const val PREFS_NAME = "sadify_native_analytics_v2"
        private const val KEY_ACTIVE_USER_ID = "active_user_id"
        private const val KEY_BUCKETS_JSON = "user_date_buckets_json"
        private val lock = Any()

        @Volatile
        private var activeInstance: PlaybackService? = null

        private val soundProcessor = SadifySoundStudioProcessor()

        @Volatile
        private var currentMasterEnabled: Boolean = true

        @Volatile
        private var currentPlaybackSpeed: Float = 1.0f

        @Volatile
        private var currentPitchSemitones: Float = 0.0f

        @Volatile
        private var currentCrossfadeSeconds: Int = 0

        fun updateSoundStudioConfig(
            config: SadifySoundStudioProcessor.Config,
            playbackSpeed: Float,
            pitchSemitones: Float,
            crossfadeSeconds: Int
        ) {
            soundProcessor.updateConfig(config)
            currentMasterEnabled = config.masterEnabled
            currentPlaybackSpeed = playbackSpeed.coerceIn(0.5f, 2.0f)
            currentPitchSemitones = pitchSemitones.coerceIn(-6f, 6f)
            currentCrossfadeSeconds = crossfadeSeconds.coerceIn(0, 12)
            activeInstance?.applyLivePlayerSoundParams()
        }

        fun getVisualizerFrame(): Pair<FloatArray, FloatArray> {
            return soundProcessor.snapshotVisualizerFrame()
        }

        private fun formatLocalDate(wallMs: Long): String {
            val fmt = SimpleDateFormat("yyyy-MM-dd", Locale.US)
            return fmt.format(Date(wallMs))
        }

        private fun formatUtcIso(wallMs: Long): String {
            val fmt = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
            fmt.timeZone = TimeZone.getTimeZone("UTC")
            return fmt.format(Date(wallMs))
        }

        fun hasValidatedInternet(context: Context): Boolean {
            val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                ?: return false
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val network = cm.activeNetwork ?: return false
                val caps = cm.getNetworkCapabilities(network) ?: return false
                caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                    caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
            } else {
                @Suppress("DEPRECATION")
                cm.activeNetworkInfo?.isConnected == true
            }
        }

        fun setActiveUserId(context: Context, userId: String?) {
            // Flush any previous user's active playback segment before switching users.
            activeInstance?.flushActiveListeningSegment(keepPlayingAnchor = true)
            val cleanId = userId?.trim().orEmpty()
            synchronized(lock) {
                context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putString(KEY_ACTIVE_USER_ID, cleanId)
                    .commit()
            }
        }

        fun drainListeningMetricsForUser(context: Context, targetUserId: String?): JSONArray {
            activeInstance?.flushActiveListeningSegment(keepPlayingAnchor = true)
            val cleanTargetId = targetUserId?.trim().orEmpty()
            val bucketsOut = JSONArray()
            if (cleanTargetId.isEmpty()) {
                return bucketsOut
            }

            synchronized(lock) {
                val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                val rawJson = prefs.getString(KEY_BUCKETS_JSON, "{}") ?: "{}"
                val allBuckets = try {
                    JSONObject(rawJson)
                } catch (_: Exception) {
                    JSONObject()
                }
                val remainingBuckets = JSONObject()

                val bucketKeys = allBuckets.keys()
                while (bucketKeys.hasNext()) {
                    val key = bucketKeys.next()
                    val bucket = allBuckets.optJSONObject(key) ?: continue
                    val bucketUserId = bucket.optString("userId", "")

                    // Keep other accounts' pending offline analytics completely isolated and untouched.
                    if (bucketUserId != cleanTargetId) {
                        remainingBuckets.put(key, bucket)
                        continue
                    }

                    val dateStr = bucket.optString("date", formatLocalDate(System.currentTimeMillis()))
                    val recordedAtMs = bucket.optLong("recordedAtMs", System.currentTimeMillis())
                    val onlineMs = bucket.optLong("onlineMs", 0L)
                    val offlineMs = bucket.optLong("offlineMs", 0L)

                    val onlineSecs = (onlineMs / 1000L).toInt().coerceAtLeast(0)
                    val offlineSecs = (offlineMs / 1000L).toInt().coerceAtLeast(0)
                    val remOnlineMs = onlineMs % 1000L
                    val remOfflineMs = offlineMs % 1000L

                    val songsObj = bucket.optJSONObject("songs") ?: JSONObject()
                    val songArray = JSONArray()
                    val remainingSongs = JSONObject()

                    val songKeys = songsObj.keys()
                    while (songKeys.hasNext()) {
                        val songId = songKeys.next()
                        val entry = songsObj.optJSONObject(songId) ?: continue
                        val songMs = entry.optLong("ms", 0L)
                        val plays = entry.optInt("plays", 0)
                        val songSecs = (songMs / 1000L).toInt().coerceAtLeast(0)
                        val remSongMs = songMs % 1000L

                        if (songSecs > 0 || plays > 0) {
                            songArray.put(
                                JSONObject().apply {
                                    put("songId", songId)
                                    put("listeningSeconds", songSecs)
                                    put("playCount", plays)
                                }
                            )
                        }
                        if (remSongMs > 0L) {
                            remainingSongs.put(songId, JSONObject().apply {
                                put("ms", remSongMs)
                                put("plays", 0)
                            })
                        }
                    }

                    if (onlineSecs > 0 || offlineSecs > 0 || songArray.length() > 0) {
                        bucketsOut.put(
                            JSONObject().apply {
                                put("date", dateStr)
                                put("recordedAtIso", formatUtcIso(recordedAtMs))
                                put("onlineListeningSeconds", onlineSecs)
                                put("offlineListeningSeconds", offlineSecs)
                                put("songStats", songArray)
                            }
                        )
                    }

                    if (remOnlineMs > 0L || remOfflineMs > 0L || remainingSongs.length() > 0) {
                        remainingBuckets.put(
                            key,
                            JSONObject().apply {
                                put("userId", bucketUserId)
                                put("date", dateStr)
                                put("recordedAtMs", recordedAtMs)
                                put("onlineMs", remOnlineMs)
                                put("offlineMs", remOfflineMs)
                                put("songs", remainingSongs)
                            }
                        )
                    }
                }

                prefs.edit()
                    .putString(KEY_BUCKETS_JSON, remainingBuckets.toString())
                    .commit()
            }
            return bucketsOut
        }
    }

    private val analyticsPlayerListener = object : Player.Listener {
        override fun onIsPlayingChanged(isPlaying: Boolean) {
            if (isPlaying) {
                val player = mediaSession?.player
                val currentId = player?.currentMediaItem?.mediaId
                if (currentId != null && currentId != activeTrackId) {
                    flushActiveListeningSegment(keepPlayingAnchor = false)
                    activeTrackId = currentId
                    activeTrackContinuousMs = 0L
                    activeTrackPlayCounted = false
                }
                if (playingSinceElapsedMs == 0L) {
                    playingSinceElapsedMs = SystemClock.elapsedRealtime()
                }
            } else {
                flushActiveListeningSegment(keepPlayingAnchor = false)
            }
        }

        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            flushActiveListeningSegment(keepPlayingAnchor = false)
            activeTrackId = mediaItem?.mediaId
            activeTrackContinuousMs = 0L
            activeTrackPlayCounted = false
            val player = mediaSession?.player
            if (player != null && player.isPlaying) {
                playingSinceElapsedMs = SystemClock.elapsedRealtime()
            }
        }
    }

    private fun flushActiveListeningSegment(keepPlayingAnchor: Boolean) {
        val now = SystemClock.elapsedRealtime()
        val started = playingSinceElapsedMs
        val deltaMs = if (started > 0L) max(0L, now - started) else 0L

        if (keepPlayingAnchor && mediaSession?.player?.isPlaying == true) {
            playingSinceElapsedMs = now
        } else {
            playingSinceElapsedMs = 0L
        }

        if (deltaMs <= 0L) return
        val cappedDeltaMs = deltaMs.coerceAtMost(2 * 60 * 60 * 1000L)
        val songId = activeTrackId

        var playIncrement = 0
        if (!songId.isNullOrBlank()) {
            activeTrackContinuousMs += cappedDeltaMs
            if (!activeTrackPlayCounted && activeTrackContinuousMs >= 10_000L) {
                activeTrackPlayCounted = true
                playIncrement = 1
            }
        }

        val isOnline = hasValidatedInternet(this)
        val nowWallMs = System.currentTimeMillis()
        val dateStr = formatLocalDate(nowWallMs)

        synchronized(lock) {
            val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val activeUserId = prefs.getString(KEY_ACTIVE_USER_ID, "")?.trim().orEmpty()
            // Strict per-account isolation: never attribute segments without an active authenticated userId.
            if (activeUserId.isEmpty()) return

            val bucketKey = "$activeUserId::$dateStr"
            val rawJson = prefs.getString(KEY_BUCKETS_JSON, "{}") ?: "{}"
            val allBuckets = try {
                JSONObject(rawJson)
            } catch (_: Exception) {
                JSONObject()
            }

            val bucket = allBuckets.optJSONObject(bucketKey) ?: JSONObject().apply {
                put("userId", activeUserId)
                put("date", dateStr)
                put("onlineMs", 0L)
                put("offlineMs", 0L)
                put("songs", JSONObject())
            }

            bucket.put("recordedAtMs", nowWallMs)
            if (isOnline) {
                bucket.put("onlineMs", bucket.optLong("onlineMs", 0L) + cappedDeltaMs)
            } else {
                bucket.put("offlineMs", bucket.optLong("offlineMs", 0L) + cappedDeltaMs)
            }

            if (!songId.isNullOrBlank()) {
                val songsObj = bucket.optJSONObject("songs") ?: JSONObject()
                val entry = songsObj.optJSONObject(songId) ?: JSONObject()
                entry.put("ms", entry.optLong("ms", 0L) + cappedDeltaMs)
                entry.put("plays", entry.optInt("plays", 0) + playIncrement)
                songsObj.put(songId, entry)
                bucket.put("songs", songsObj)
            }

            allBuckets.put(bucketKey, bucket)

            prefs.edit()
                .putString(KEY_BUCKETS_JSON, allBuckets.toString())
                .apply()
        }
    }

    private fun applyLivePlayerSoundParams() {
        mainHandler.post {
            val player = mediaSession?.player
            if (player != null) {
                val speed = if (currentMasterEnabled) currentPlaybackSpeed else 1.0f
                val pitch = if (currentMasterEnabled) 2.0f.pow(currentPitchSemitones / 12.0f) else 1.0f
                val target = PlaybackParameters(speed, pitch)
                if (player.playbackParameters != target) {
                    player.playbackParameters = target
                }
            }
            if (currentMasterEnabled && currentCrossfadeSeconds > 0 && !crossfadeTickRunning) {
                crossfadeTickRunning = true
                mainHandler.post(crossfadeRunnable)
            } else if ((!currentMasterEnabled || currentCrossfadeSeconds <= 0) && crossfadeTickRunning) {
                crossfadeTickRunning = false
                mainHandler.removeCallbacks(crossfadeRunnable)
                soundProcessor.setCrossfadeGain(1.0f)
                crossfadeTransitioning = false
                fadeInStartedAtMs = 0L
            }
        }
    }

    @OptIn(UnstableApi::class)
    override fun onCreate() {
        super.onCreate()
        activeInstance = this

        val okHttpClient = OkHttpClient.Builder()
            .connectTimeout(15_000, TimeUnit.MILLISECONDS)
            .readTimeout(15_000, TimeUnit.MILLISECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
            .build()

        // OkHttpDataSource handles signed R2 HTTPS URLs (with HTTP Range 206 seeking),
        // while DefaultDataSource delegates local file:// URIs in app private storage seamlessly.
        val okHttpDataSourceFactory = OkHttpDataSource.Factory(okHttpClient)
        val dataSourceFactory = ResolvingDataSource.Factory(
            DefaultDataSource.Factory(this, okHttpDataSourceFactory),
            CatalogueStreamResolver(okHttpClient)
        )

        val audioAttributes = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build()

        val renderersFactory = object : DefaultRenderersFactory(this) {
            override fun buildAudioSink(
                context: Context,
                enableFloatOutput: Boolean,
                enableAudioOutputPlaybackParams: Boolean
            ): AudioSink {
                return DefaultAudioSink.Builder(context)
                    .setEnableFloatOutput(enableFloatOutput)
                    .setEnableAudioOutputPlaybackParameters(enableAudioOutputPlaybackParams)
                    .setAudioProcessors(arrayOf(soundProcessor as AudioProcessor))
                    .build()
            }
        }

        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(30_000, 60_000, 2_500, 5_000)
            .build()

        val player = ExoPlayer.Builder(this, renderersFactory)
            .setLoadControl(loadControl)
            .setMediaSourceFactory(
                DefaultMediaSourceFactory(dataSourceFactory)
                    .setLoadErrorHandlingPolicy(DefaultLoadErrorHandlingPolicy(3))
            )
            .setAudioAttributes(audioAttributes, true) // handleAudioFocus = true
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build()

        player.addListener(analyticsPlayerListener)

        val launchIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }

        val sessionActivityPendingIntent = PendingIntent.getActivity(
            this,
            0,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        mediaSession = MediaSession.Builder(this, player)
            .setSessionActivity(sessionActivityPendingIntent)
            .build()

        applyLivePlayerSoundParams()
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? {
        return mediaSession
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        flushActiveListeningSegment(keepPlayingAnchor = false)
        val player = mediaSession?.player
        if (player == null || !player.playWhenReady || player.mediaItemCount == 0) {
            stopSelf()
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        crossfadeTickRunning = false
        mainHandler.removeCallbacks(crossfadeRunnable)
        flushActiveListeningSegment(keepPlayingAnchor = false)
        if (activeInstance === this) {
            activeInstance = null
        }
        mediaSession?.run {
            player.removeListener(analyticsPlayerListener)
            player.release()
            release()
            mediaSession = null
        }
        super.onDestroy()
    }
}
