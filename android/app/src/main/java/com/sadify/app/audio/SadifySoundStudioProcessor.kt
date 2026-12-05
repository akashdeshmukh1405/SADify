package com.sadify.app.audio

import android.os.SystemClock
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.math.tanh

/**
 * Lightweight native PCM DSP AudioProcessor for SADify Sound Studio inside Jetpack Media3.
 * Performs real-time 10-band EQ, Bass/Treble shelves, Loudness contour, Virtual Surround,
 * algorithmic Schroeder reverb, Stereo Balance, Volume Normalization / AGC,
 * Brickwall Clipping Protection, Crossfade envelope gain, and on-demand Visualizer frames.
 */
@OptIn(UnstableApi::class)
class SadifySoundStudioProcessor : BaseAudioProcessor() {

    companion object {
        private val EQ_FREQS = floatArrayOf(
            31f, 62f, 125f, 250f, 500f, 1000f, 2000f, 4000f, 8000f, 16000f
        )
    }

    data class Config(
        val masterEnabled: Boolean = true,
        val eqEnabled: Boolean = true,
        val bands: FloatArray = FloatArray(10),
        val bassBoostPct: Int = 0,
        val trebleBoostPct: Int = 0,
        val virtualSurroundPct: Int = 0,
        val spatial8dPct: Int = 0,
        val vinylWarmthPct: Int = 0,
        val lofiWarmthFilterPct: Int = 0,
        val loudnessEnabled: Boolean = false,
        val stereoBalance: Float = 0f,
        val reverbPreset: String = "off",
        val normalizationEnabled: Boolean = false,
        val agcEnabled: Boolean = false,
        val clippingProtectionEnabled: Boolean = true
    )

    private class Biquad {
        var b0 = 1.0f
        var b1 = 0.0f
        var b2 = 0.0f
        var a1 = 0.0f
        var a2 = 0.0f
        var z1L = 0.0f
        var z2L = 0.0f
        var z1R = 0.0f
        var z2R = 0.0f
        var bypass = true

        fun resetState() {
            z1L = 0f; z2L = 0f; z1R = 0f; z2R = 0f
        }

        fun setPeaking(freq: Float, sampleRate: Int, q: Float, gainDb: Float) {
            if (abs(gainDb) < 0.05f || freq >= sampleRate * 0.48f) {
                bypass = true
                b0 = 1f; b1 = 0f; b2 = 0f; a1 = 0f; a2 = 0f
                return
            }
            bypass = false
            val a = 10.0.pow(gainDb / 40.0)
            val w0 = 2.0 * PI * freq / sampleRate
            val cosW = cos(w0)
            val alpha = sin(w0) / (2.0 * q)

            val b0d = 1.0 + alpha * a
            val b1d = -2.0 * cosW
            val b2d = 1.0 - alpha * a
            val a0d = 1.0 + alpha / a
            val a1d = -2.0 * cosW
            val a2d = 1.0 - alpha / a

            b0 = (b0d / a0d).toFloat()
            b1 = (b1d / a0d).toFloat()
            b2 = (b2d / a0d).toFloat()
            a1 = (a1d / a0d).toFloat()
            a2 = (a2d / a0d).toFloat()
        }

        fun setLowShelf(freq: Float, sampleRate: Int, gainDb: Float) {
            if (abs(gainDb) < 0.05f) {
                bypass = true
                return
            }
            bypass = false
            val a = 10.0.pow(gainDb / 40.0)
            val w0 = 2.0 * PI * freq / sampleRate
            val cosW = cos(w0)
            val sinW = sin(w0)
            val beta = sqrt(2.0 * a) * sinW

            val b0d = a * ((a + 1.0) - (a - 1.0) * cosW + beta)
            val b1d = 2.0 * a * ((a - 1.0) - (a + 1.0) * cosW)
            val b2d = a * ((a + 1.0) - (a - 1.0) * cosW - beta)
            val a0d = (a + 1.0) + (a - 1.0) * cosW + beta
            val a1d = -2.0 * ((a - 1.0) + (a + 1.0) * cosW)
            val a2d = (a + 1.0) + (a - 1.0) * cosW - beta

            b0 = (b0d / a0d).toFloat()
            b1 = (b1d / a0d).toFloat()
            b2 = (b2d / a0d).toFloat()
            a1 = (a1d / a0d).toFloat()
            a2 = (a2d / a0d).toFloat()
        }

        fun setHighShelf(freq: Float, sampleRate: Int, gainDb: Float) {
            if (abs(gainDb) < 0.05f || freq >= sampleRate * 0.48f) {
                bypass = true
                return
            }
            bypass = false
            val a = 10.0.pow(gainDb / 40.0)
            val w0 = 2.0 * PI * freq / sampleRate
            val cosW = cos(w0)
            val sinW = sin(w0)
            val beta = sqrt(2.0 * a) * sinW

            val b0d = a * ((a + 1.0) + (a - 1.0) * cosW + beta)
            val b1d = -2.0 * a * ((a - 1.0) + (a + 1.0) * cosW)
            val b2d = a * ((a + 1.0) + (a - 1.0) * cosW - beta)
            val a0d = (a + 1.0) - (a - 1.0) * cosW + beta
            val a1d = 2.0 * ((a - 1.0) - (a + 1.0) * cosW)
            val a2d = (a + 1.0) - (a - 1.0) * cosW - beta

            b0 = (b0d / a0d).toFloat()
            b1 = (b1d / a0d).toFloat()
            b2 = (b2d / a0d).toFloat()
            a1 = (a1d / a0d).toFloat()
            a2 = (a2d / a0d).toFloat()
        }

        fun setLowPass(freq: Float, sampleRate: Int, q: Float = 0.707f) {
            if (freq >= sampleRate * 0.44f || freq >= 17500f) {
                bypass = true
                b0 = 1f; b1 = 0f; b2 = 0f; a1 = 0f; a2 = 0f
                return
            }
            bypass = false
            val w0 = 2.0 * PI * freq / sampleRate
            val cosW = cos(w0)
            val alpha = sin(w0) / (2.0 * q)

            val b0d = (1.0 - cosW) / 2.0
            val b1d = 1.0 - cosW
            val b2d = (1.0 - cosW) / 2.0
            val a0d = 1.0 + alpha
            val a1d = -2.0 * cosW
            val a2d = 1.0 - alpha

            b0 = (b0d / a0d).toFloat()
            b1 = (b1d / a0d).toFloat()
            b2 = (b2d / a0d).toFloat()
            a1 = (a1d / a0d).toFloat()
            a2 = (a2d / a0d).toFloat()
        }

        fun processLeft(x: Float): Float {
            if (bypass) return x
            val y = b0 * x + z1L
            z1L = b1 * x - a1 * y + z2L
            z2L = b2 * x - a2 * y
            return y
        }

        fun processRight(x: Float): Float {
            if (bypass) return x
            val y = b0 * x + z1R
            z1R = b1 * x - a1 * y + z2R
            z2R = b2 * x - a2 * y
            return y
        }
    }

    @Volatile
    private var config = Config()

    @Volatile
    private var crossfadeGain: Float = 1.0f

    @Volatile
    private var coeffsDirty = true

    @Volatile
    private var lastVisualizerPollMs: Long = 0L

    private var currentSampleRate = 44100
    private var currentChannels = 2

    private val bassShelf = Biquad()
    private val trebleShelf = Biquad()
    private val eqFilters = Array(10) { Biquad() }
    private val lofiLowPass = Biquad()
    private val loudnessLow = Biquad()
    private val loudnessHigh = Biquad()

    // Surround Haas circular delay line (~15ms max)
    private var surroundDelayL = FloatArray(1024)
    private var surroundDelayR = FloatArray(1024)
    private var surroundWriteIdx = 0
    private var surroundDelaySamples = 520

    // Lightweight Schroeder stereo reverb comb + allpass delay buffers
    private var combBufL = Array(2) { FloatArray(2048) }
    private var combBufR = Array(2) { FloatArray(2048) }
    private val combLens = intArrayOf(1557, 1617)
    private val combIdx = IntArray(2)
    private var allpassBufL = FloatArray(556)
    private var allpassBufR = FloatArray(579)
    private var allpassIdx = 0

    // Normalization / AGC envelope
    private var agcEnvelope = 0.25f

    // 8D Audio LFO phase & Lo-Fi Vinyl noise state (lock-free, zero allocations)
    private var lfo8dPhase = 0.0
    private var vinylRngState = 0x13572468
    private var vinylWarmLp = 0f

    // Pre-allocated visualizer snapshot state (zero per-frame GC)
    private val visLock = Any()
    private val latestWaveform = FloatArray(48)
    private val latestBars = FloatArray(24)

    fun updateConfig(next: Config) {
        config = next
        coeffsDirty = true
    }

    fun setCrossfadeGain(gain: Float) {
        crossfadeGain = max(0f, min(1f, gain))
    }

    fun snapshotVisualizerFrame(): Pair<FloatArray, FloatArray> {
        lastVisualizerPollMs = SystemClock.elapsedRealtime()
        synchronized(visLock) {
            return Pair(latestBars.copyOf(), latestWaveform.copyOf())
        }
    }

    override fun onConfigure(inputAudioFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
        if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT) {
            return AudioProcessor.AudioFormat.NOT_SET
        }
        currentSampleRate = max(8000, inputAudioFormat.sampleRate)
        currentChannels = max(1, inputAudioFormat.channelCount)
        surroundDelaySamples = min(900, (currentSampleRate * 0.012f).toInt())
        coeffsDirty = true
        return inputAudioFormat
    }

    override fun onFlush() {
        bassShelf.resetState()
        trebleShelf.resetState()
        eqFilters.forEach { it.resetState() }
        lofiLowPass.resetState()
        loudnessLow.resetState()
        loudnessHigh.resetState()
        surroundDelayL.fill(0f)
        surroundDelayR.fill(0f)
        combBufL.forEach { it.fill(0f) }
        combBufR.forEach { it.fill(0f) }
        allpassBufL.fill(0f)
        allpassBufR.fill(0f)
        surroundWriteIdx = 0
        combIdx.fill(0)
        allpassIdx = 0
        agcEnvelope = 0.25f
    }

    private fun refreshCoefficientsIfNeeded() {
        if (!coeffsDirty) return
        coeffsDirty = false
        val cfg = config
        val sr = currentSampleRate

        val master = cfg.masterEnabled
        val bassDb = if (master) (cfg.bassBoostPct / 100f) * 9.5f else 0f
        val trebleDb = if (master) (cfg.trebleBoostPct / 100f) * 9.5f else 0f
        bassShelf.setLowShelf(85f, sr, bassDb)
        trebleShelf.setHighShelf(6500f, sr, trebleDb)

        for (i in 0 until 10) {
            val gainDb = if (master && cfg.eqEnabled && i < cfg.bands.size) cfg.bands[i] else 0f
            when (i) {
                0 -> eqFilters[i].setLowShelf(EQ_FREQS[i], sr, gainDb)
                9 -> eqFilters[i].setHighShelf(EQ_FREQS[i], sr, gainDb)
                else -> eqFilters[i].setPeaking(EQ_FREQS[i], sr, 1.41f, gainDb)
            }
        }

        loudnessLow.setLowShelf(70f, sr, if (master && cfg.loudnessEnabled) 3.5f else 0f)
        loudnessHigh.setHighShelf(9500f, sr, if (master && cfg.loudnessEnabled) 2.5f else 0f)

        val lofiPct = if (master) cfg.lofiWarmthFilterPct.coerceIn(0, 100) else 0
        val lofiCutoffHz = if (lofiPct > 0) {
            (16000.0 * (2600.0 / 16000.0).pow(lofiPct / 100.0)).toFloat()
        } else {
            18000f
        }
        lofiLowPass.setLowPass(lofiCutoffHz, sr, 0.707f)
    }

    override fun queueInput(inputBuffer: ByteBuffer) {
        val remaining = inputBuffer.remaining()
        if (remaining <= 0) return

        refreshCoefficientsIfNeeded()

        val outBuf = replaceOutputBuffer(remaining)
        outBuf.order(ByteOrder.LITTLE_ENDIAN)
        inputBuffer.order(ByteOrder.LITTLE_ENDIAN)

        val cfg = config
        val master = cfg.masterEnabled
        val sr = currentSampleRate
        val chCount = currentChannels
        val cfGain = crossfadeGain

        val captureVisualizer =
            (SystemClock.elapsedRealtime() - lastVisualizerPollMs) < 1500L

        // Pre-compute DSP scalar gains outside sample loop
        var maxPosEq = 0f
        if (master && cfg.eqEnabled) {
            for (g in cfg.bands) if (g > maxPosEq) maxPosEq = g
        }
        val bassDb = if (master) (cfg.bassBoostPct / 100f) * 9.5f else 0f
        val headroomScale = if (master && (maxPosEq > 4f || bassDb > 4f)) {
            10.0.pow(-min(6.0, (maxPosEq + bassDb * 0.45) * 0.28) / 20.0).toFloat()
        } else {
            1.0f
        }

        val surroundAmt = if (master) cfg.virtualSurroundPct / 100f else 0f
        val surroundDirect = 1f + surroundAmt * 0.2f
        val surroundCross = -surroundAmt * 0.38f

        val (reverbFeedback, reverbWet) = if (master) {
            when (cfg.reverbPreset) {
                "room" -> Pair(0.62f, 0.20f)
                "hall" -> Pair(0.84f, 0.34f)
                "concert" -> Pair(0.89f, 0.40f)
                "club" -> Pair(0.75f, 0.26f)
                else -> Pair(0f, 0f)
            }
        } else {
            Pair(0f, 0f)
        }
        val reverbDry = 1f - reverbWet * 0.35f

        val pan = if (master) cfg.stereoBalance.coerceIn(-1f, 1f) else 0f
        val panLeftGain = if (pan > 0f) 1f - pan else 1f
        val panRightGain = if (pan < 0f) 1f + pan else 1f

        val pct8d = if (master && chCount >= 2) cfg.spatial8dPct.coerceIn(0, 100) else 0
        val lfo8dStep = if (pct8d > 0) (2.0 * PI * (0.10 + (pct8d / 100.0) * 0.14)) / sr else 0.0
        val lfo8dDepth = if (pct8d > 0) ((pct8d / 100f) * 0.85f).coerceIn(0f, 0.9f) else 0f

        val vinylGain = if (master && cfg.vinylWarmthPct > 0) (cfg.vinylWarmthPct.coerceIn(0, 100) / 100f) else 0f

        val normOrAgc = master && (cfg.normalizationEnabled || cfg.agcEnabled)
        val agcTarget = if (cfg.agcEnabled) 0.42f else 0.34f
        val clipProtect = master && cfg.clippingProtectionEnabled

        val totalFrames = remaining / (2 * chCount)
        var visWaveStep = max(1, totalFrames / 48)
        var visSampleCursor = 0
        var visEnergyAcc = FloatArray(4)

        for (frame in 0 until totalFrames) {
            val rawL = inputBuffer.short / 32768f
            val rawR = if (chCount >= 2) inputBuffer.short / 32768f else rawL
            for (extra in 2 until chCount) {
                inputBuffer.short // drain unused extra channels
            }

            if (!master && cfGain >= 0.999f) {
                val sL = (rawL * 32767f).toInt().coerceIn(-32768, 32767).toShort()
                val sR = (rawR * 32767f).toInt().coerceIn(-32768, 32767).toShort()
                outBuf.putShort(sL)
                if (chCount >= 2) outBuf.putShort(sR)
                if (captureVisualizer) {
                    val mono = 0.5f * (rawL + rawR)
                    if (frame % visWaveStep == 0 && visSampleCursor < 48) {
                        latestWaveform[visSampleCursor++] = mono
                    }
                    val a = abs(mono)
                    visEnergyAcc[min(3, frame * 4 / max(1, totalFrames))] += a
                }
                continue
            }

            var l = rawL * headroomScale
            var r = rawR * headroomScale

            // Normalization / AGC envelope follower
            if (normOrAgc) {
                val peak = max(abs(l), abs(r))
                val alpha = if (peak > agcEnvelope) 0.005f else 0.00025f
                agcEnvelope = agcEnvelope * (1f - alpha) + peak * alpha
                val dynGain = (agcTarget / max(0.05f, agcEnvelope)).coerceIn(0.65f, if (cfg.agcEnabled) 2.2f else 1.7f)
                l *= dynGain
                r *= dynGain
            }

            // Bass & Treble Shelves + 10-Band EQ + Loudness
            l = bassShelf.processLeft(l)
            r = bassShelf.processRight(r)
            l = trebleShelf.processLeft(l)
            r = trebleShelf.processRight(r)

            for (band in eqFilters) {
                if (!band.bypass) {
                    l = band.processLeft(l)
                    r = band.processRight(r)
                }
            }

            if (!lofiLowPass.bypass) {
                l = lofiLowPass.processLeft(l)
                r = lofiLowPass.processRight(r)
            }

            l = loudnessLow.processLeft(l)
            r = loudnessLow.processRight(r)
            l = loudnessHigh.processLeft(l)
            r = loudnessHigh.processRight(r)

            // Virtual Surround Haas stereo widener
            if (surroundAmt > 0.01f && chCount >= 2) {
                val readIdx = (surroundWriteIdx - surroundDelaySamples + surroundDelayL.size) % surroundDelayL.size
                val delayedL = surroundDelayL[readIdx]
                val delayedR = surroundDelayR[readIdx]
                surroundDelayL[surroundWriteIdx] = l
                surroundDelayR[surroundWriteIdx] = r
                surroundWriteIdx = (surroundWriteIdx + 1) % surroundDelayL.size

                l = l * surroundDirect + delayedR * surroundCross
                r = r * surroundDirect + delayedL * surroundCross
            }

            // Algorithmic Reverb (2 parallel comb + 1 allpass per channel)
            if (reverbWet > 0.005f) {
                val monoIn = 0.5f * (l + r)
                var wetL = 0f
                var wetR = 0f
                for (c in 0 until 2) {
                    val cLenL = combLens[c]
                    val cLenR = combLens[c] + 23
                    val idxL = combIdx[c] % cLenL
                    val idxR = combIdx[c] % cLenR
                    val outL = combBufL[c][idxL]
                    val outR = combBufR[c][idxR]
                    combBufL[c][idxL] = monoIn + outL * reverbFeedback
                    combBufR[c][idxR] = monoIn + outR * reverbFeedback
                    combIdx[c] = combIdx[c] + 1
                    wetL += outL
                    wetR += outR
                }
                wetL *= 0.5f
                wetR *= 0.5f

                val apIdxL = allpassIdx % allpassBufL.size
                val apIdxR = allpassIdx % allpassBufR.size
                val apOutL = allpassBufL[apIdxL] - 0.5f * wetL
                val apOutR = allpassBufR[apIdxR] - 0.5f * wetR
                allpassBufL[apIdxL] = wetL + apOutL * 0.5f
                allpassBufR[apIdxR] = wetR + apOutR * 0.5f
                allpassIdx++

                l = l * reverbDry + apOutL * reverbWet
                r = r * reverbDry + apOutR * reverbWet
            }

            // Stereo Balance & 8D Auto-Pan LFO
            l *= panLeftGain
            r *= panRightGain

            if (lfo8dDepth > 0.001f) {
                lfo8dPhase += lfo8dStep
                if (lfo8dPhase >= 2.0 * PI) lfo8dPhase -= 2.0 * PI
                val pan8d = (sin(lfo8dPhase).toFloat() * lfo8dDepth).coerceIn(-0.9f, 0.9f)
                val gL8d = if (pan8d > 0f) 1f - pan8d else 1f
                val gR8d = if (pan8d < 0f) 1f + pan8d else 1f
                l *= gL8d
                r *= gR8d
            }

            // Subtle Lo-Fi vinyl warmth + sparse micro-pops (only when playing active vibe)
            if (vinylGain > 0.005f) {
                var x = vinylRngState
                x = x xor (x shl 13)
                x = x xor (x ushr 17)
                x = x xor (x shl 5)
                vinylRngState = x
                val white = (x and 0xFFFF) / 32768f - 1f
                vinylWarmLp = vinylWarmLp * 0.96f + white * 0.04f
                val microPop = if ((x and 0x7FF) == 0) (((x ushr 16) and 0xFF) / 128f - 1f) * 0.016f else 0f
                val vinylSample = (vinylWarmLp * 0.011f + microPop) * vinylGain
                l += vinylSample
                r += vinylSample * 0.95f
            }

            // Crossfade Gain Envelope
            l *= cfGain
            r *= cfGain

            // Soft-knee Brickwall Clipping Protection
            if (clipProtect) {
                if (abs(l) > 0.85f) l = 0.85f * tanh(l / 0.85f)
                if (abs(r) > 0.85f) r = 0.85f * tanh(r / 0.85f)
            }

            if (captureVisualizer) {
                val mono = 0.5f * (l + r)
                if (frame % visWaveStep == 0 && visSampleCursor < 48) {
                    latestWaveform[visSampleCursor++] = mono.coerceIn(-1f, 1f)
                }
                val a = abs(mono)
                visEnergyAcc[min(3, frame * 4 / max(1, totalFrames))] += a
            }

            val outL = (l * 32767f).toInt().coerceIn(-32768, 32767).toShort()
            val outR = (r * 32767f).toInt().coerceIn(-32768, 32767).toShort()
            outBuf.putShort(outL)
            if (chCount >= 2) outBuf.putShort(outR)
        }

        if (captureVisualizer && totalFrames > 0) {
            synchronized(visLock) {
                val chunkNorm = max(1f, totalFrames / 4f)
                for (b in 0 until 24) {
                    val bandBucket = (b * 4) / 24
                    val baseEnergy = (visEnergyAcc[bandBucket] / chunkNorm) * 2.4f
                    val eqBoostScale = 1f + (if (cfg.masterEnabled && cfg.eqEnabled) cfg.bands[min(9, b * 10 / 24)] * 0.04f else 0f)
                    val target = min(1f, max(0f, baseEnergy * eqBoostScale * (0.75f + 0.25f * sin(b * 0.7f + sr.toFloat()))))
                    latestBars[b] = latestBars[b] * 0.45f + target * 0.55f
                }
            }
        }

        outBuf.flip()
    }
}
