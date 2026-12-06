package com.sadify.app.audio

import android.net.Uri
import android.os.SystemClock
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.ResolvingDataSource
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap

internal class CatalogueStreamHttpException(val status: Int) : IOException("Stream authorization failed.")

@OptIn(UnstableApi::class)
internal class CatalogueStreamResolver(client: OkHttpClient) : ResolvingDataSource.Resolver {
    private val signer = client.newBuilder().followRedirects(false).followSslRedirects(false).build()

    private data class Signed(val url: HttpUrl, val expiresAt: Long)
    private class Session(val endpoint: HttpUrl, val publicKey: String, val accessToken: String) {
        val signed = ConcurrentHashMap<String, Signed>()
    }

    companion object {
        private const val SCHEME = "sadify-catalogue"
        @Volatile private var session: Session? = null

        fun mediaUri(key: String): Uri = Uri.Builder().scheme(SCHEME).authority("audio").appendPath(key).build()

        @Synchronized fun configure(origin: String?, publicKey: String?, accessToken: String?) {
            val endpoint = origin?.toHttpUrlOrNull()?.takeIf { it.isHttps && it.username.isEmpty() && it.password.isEmpty() }
                ?.newBuilder()?.encodedPath("/functions/v1/get-stream-url")?.query(null)?.fragment(null)?.build()
            if (endpoint == null || publicKey.isNullOrBlank() || accessToken.isNullOrBlank()) {
                session = null
                return
            }
            val previous = session
            if (previous?.endpoint != endpoint || previous.publicKey != publicKey || previous.accessToken != accessToken) {
                session = Session(endpoint, publicKey, accessToken)
            }
        }
    }

    override fun resolveDataSpec(dataSpec: DataSpec): DataSpec {
        if (dataSpec.uri.scheme != SCHEME) return dataSpec
        val key = dataSpec.uri.pathSegments.singleOrNull()?.takeIf { it.isNotBlank() }
            ?: throw IOException("Invalid catalogue audio reference.")
        val current = session ?: throw IOException("Sign in again to stream this song.")
        val cached = current.signed[key]?.takeIf { SystemClock.elapsedRealtime() < it.expiresAt }
        val url = cached?.url ?: sign(current, key)
        if (current !== session) throw IOException("The playback session changed. Try playing the song again.")
        return dataSpec.withUri(Uri.parse(url.toString()))
    }

    private fun sign(current: Session, key: String): HttpUrl {
        val body = JSONObject().put("audioKey", key).toString().toRequestBody("application/json".toMediaType())
        val request = Request.Builder().url(current.endpoint)
            .header("apikey", current.publicKey)
            .header("Authorization", "Bearer " + current.accessToken)
            .post(body).build()
        val signed = signer.newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw CatalogueStreamHttpException(response.code)
            val raw = response.body?.string() ?: throw IOException("The stream service returned no audio URL.")
            val url = try { JSONObject(raw).optString("streamUrl").toHttpUrlOrNull() } catch (_: Exception) { null }
            url?.takeIf { it.isHttps && it.queryParameter("X-Amz-Signature") != null }
                ?: throw IOException("The stream service returned an invalid audio URL.")
        }
        val ttl = (signed.queryParameter("X-Amz-Expires")?.toLongOrNull() ?: 0L).coerceIn(0, 7200)
        current.signed[key] = Signed(signed, SystemClock.elapsedRealtime() + (ttl - 600L).coerceAtLeast(0L) * 1000L)
        return signed
    }
}
