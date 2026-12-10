package com.sadify.app.audio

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
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.math.tanh

/**
 * Click-free native PCM DSP AudioProcessor for SADify Sound Studio inside Jetpack Media3.
 * - True bit-transparent bypass in Original / neutral mode (zero tanh waveshaping or truncation)
 * - Twin-bank 15 ms crossfaded Biquad EQ/shelves to eliminate clicks/pops when switching presets
 * - Proper gain staging & C1-continuous soft-knee limiter above -0.54 dBFS
 * - Sample-rate-scaled damped Schroeder reverb & per-sample smoothed envelopes
 * - Zero heap allocations on the audio render thread
 */
@OptIn(UnstableApi::class)
class SadifySoundStudioProcessor : BaseAudioProcessor() {

    companion object {
        private val EQ_FREQS = floatArrayOf(
            31f, 62f, 125f, 250f, 500f, 1000f, 2000f, 4000f, 8000f, 16000f
        )
        private val BASE_COMB_LENS = intArrayOf(1557, 1617)
        private const val BASE_SURROUND_BUF = 4096
        private const val BASE_COMB_BUF = 8192
        private const val BASE_ALLPASS_BUF = 4096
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
    ) {
        fun hasActiveProcessing(): Boolean {
            if (!masterEnabled) return false
            if (eqEnabled) {
                for (b in bands) {
                    if (abs(b) >= 0.05f) return true
                }
            }
            return bassBoostPct > 0 ||
                trebleBoostPct > 0 ||
                virtualSurroundPct > 0 ||
                spatial8dPct > 0 ||
                vinylWarmthPct > 0 ||
                lofiWarmthFilterPct > 0 ||
                loudnessEnabled ||
                abs(stereoBalance) >= 0.01f ||
                (reverbPreset.isNotEmpty() && reverbPreset != "off") ||
                normalizationEnabled ||
                agcEnabled
        }
    }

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

        fun copyFrom(other: Biquad) {
            b0 = other.b0; b1 = other.b1; b2 = other.b2
            a1 = other.a1; a2 = other.a2
            z1L = other.z1L; z2L = other.z2L
            z1R = other.z1R; z2R = other.z2R
            bypass = other.bypass
        }

        fun setPeaking(freq: Float, sampleRate: Int, q: Float, gainDb: Float) {
            if (abs(gainDb) < 0.05f || freq >= sampleRate * 0.48f) {
                bypass = true
                b0 = 1f; b1 = 0f; b2 = 0f; a1 = 0f; a2 = 0f
                resetState()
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
                b0 = 1f; b1 = 0f; b2 = 0f; a1 = 0f; a2 = 0f
                resetState()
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
                b0 = 1f; b1 = 0f; b2 = 0f; a1 = 0f; a2 = 0f
                resetState()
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
                resetState()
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
            // Denormal guard for long quiet tails on mobile CPUs
            if (abs(z1L) < 1e-18f) z1L = 0f
            if (abs(z2L) < 1e-18f) z2L = 0f
            return y
        }

        fun processRight(x: Float): Float {
            if (bypass) return x
            val y = b0 * x + z1R
            z1R = b1 * x - a1 * y + z2R
            z2R = b2 * x - a2 * y
            if (abs(z1R) < 1e-18f) z1R = 0f
            if (abs(z2R) < 1e-18f) z2R = 0f
            return y
        }
    }

    private class FilterBank {
        val bassShelf = Biquad()
        val trebleShelf = Biquad()
        val eqFilters = Array(10) { Biquad() }
        val lofiLowPass = Biquad()
        val loudnessLow = Biquad()
        val loudnessHigh = Biquad()

        fun resetState() {
            bassShelf.resetState()
            trebleShelf.resetState()
            for (f in eqFilters) f.resetState()
            lofiLowPass.resetState()
            loudnessLow.resetState()
            loudnessHigh.resetState()
        }

        fun copyFrom(other: FilterBank) {
            bassShelf.copyFrom(other.bassShelf)
            trebleShelf.copyFrom(other.trebleShelf)
            for (i in eqFilters.indices) eqFilters[i].copyFrom(other.eqFilters[i])
            lofiLowPass.copyFrom(other.lofiLowPass)
            loudnessLow.copyFrom(other.loudnessLow)
            loudnessHigh.copyFrom(other.loudnessHigh)
        }

        fun configure(cfg: Config, sr: Int) {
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

        fun processSample(inL: Float, inR: Float): Pair<Float, Float> {
            var l = bassShelf.processLeft(inL)
            var r = bassShelf.processRight(inR)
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
            return Pair(l, r)
        }

        // Zero-allocation variants used inside sample loop
        fun processLeft(x: Float): Float {
            var l = bassShelf.processLeft(x)
            l = trebleShelf.processLeft(l)
            for (band in eqFilters) {
                if (!band.bypass) l = band.processLeft(l)
            }
            if (!lofiLowPass.bypass) l = lofiLowPass.processLeft(l)
            l = loudnessLow.processLeft(l)
            return loudnessHigh.processLeft(l)
        }

        fun processRight(x: Float): Float {
            var r = bassShelf.processRight(x)
            r = trebleShelf.processRight(r)
            for (band in eqFilters) {
                if (!band.bypass) r = band.processRight(r)
            }
            if (!lofiLowPass.bypass) r = lofiLowPass.processRight(r)
            r = loudnessLow.processRight(r)
            return loudnessHigh.processRight(r)
        }
    }

    @Volatile
    private var configSnapshot = Config()

    @Volatile
    private var configVersion = 0
    private var appliedVersion = -1
    private var activeConfig = Config()

    @Volatile
    private var crossfadeTargetGain: Float = 1.0f
    private var currentCrossfadeGain: Float = 1.0f

    @Volatile
    private var lastVisualizerPollMs: Long = 0L

    private var currentSampleRate = 44100
    private var currentChannels = 2

    private val activeBank = FilterBank()
    private val previousBank = FilterBank()
    private var bankBlendSamplesRemaining = 0
    private var bankBlendTotalSamples = 660

    // Per-sample smoothed scalar gains (eliminates click/step artifacts across transitions)
    private var currentHeadroom = 1.0f
    private var currentEffectMix = 0.0f
    private var currentSurroundAmt = 0.0f
    private var currentReverbWet = 0.0f
    private var currentReverbFeedback = 0.0f
    private var currentPanL = 1.0f
    private var currentPanR = 1.0f
    private var currentVinylGain = 0.0f

    // Surround Haas circular delay line (sized for up to 192 kHz)
    private var surroundDelayL = FloatArray(BASE_SURROUND_BUF)
    private var surroundDelayR = FloatArray(BASE_SURROUND_BUF)
    private var surroundWriteIdx = 0
    private var surroundDelaySamples = 520

    // Sample-rate-scaled damped Schroeder reverb comb + allpass delay buffers
    private var combBufL = Array(2) { FloatArray(BASE_COMB_BUF) }
    private var combBufR = Array(2) { FloatArray(BASE_COMB_BUF) }
    private val combLensL = intArrayOf(1557, 1617)
    private val combLensR = intArrayOf(1580, 1640)
    private val combIdx = IntArray(2)
    private val combLpL = FloatArray(2)
    private val combLpR = FloatArray(2)
    private var allpassBufL = FloatArray(BASE_ALLPASS_BUF)
    private var allpassBufR = FloatArray(BASE_ALLPASS_BUF)
    private var allpassLenL = 556
    private var allpassLenR = 579
    private var allpassIdx = 0

    // Normalization / AGC envelope
    private var agcEnvelope = 0.35f
    private var currentDynGain = 1.0f

    // 8D Audio LFO phase & soft Lo-Fi vinyl warmth noise state
    private var lfo8dPhase = 0.0
    private var vinylRngState = 0x13572468
    private var vinylWarmLp1 = 0f
    private var vinylWarmLp2 = 0f

    // Pre-allocated visualizer accumulators (zero allocations in queueInput)
    private val visLock = Any()
    private val latestWaveform = FloatArray(48)
    private val latestBars = FloatArray(24)
    private val visEnergyAcc = FloatArray(4)

    fun updateConfig(next: Config) {
        val cloned = next.copy(bands = next.bands.copyOf())
        configSnapshot = cloned
        configVersion++
    }

    fun setCrossfadeGain(gain: Float) {
        crossfadeTargetGain = max(0f, min(1f, gain))
    }

    fun snapshotVisualizerFrame(): Pair<FloatArray, FloatArray> {
        lastVisualizerPollMs = System.nanoTime() / 1_000_000L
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

        val srScale = currentSampleRate / 44100.0
        surroundDelaySamples = min(BASE_SURROUND_BUF - 8, max(16, (currentSampleRate * 0.012f).toInt()))
        bankBlendTotalSamples = max(128, (currentSampleRate * 0.015f).toInt())

        for (c in 0 until 2) {
            combLensL[c] = min(BASE_COMB_BUF - 32, max(64, (BASE_COMB_LENS[c] * srScale).roundToInt()))
            combLensR[c] = min(BASE_COMB_BUF - 32, combLensL[c] + max(8, (23.0 * srScale).roundToInt()))
        }
        allpassLenL = min(BASE_ALLPASS_BUF - 32, max(64, (556.0 * srScale).roundToInt()))
        allpassLenR = min(BASE_ALLPASS_BUF - 32, max(64, (579.0 * srScale).roundToInt()))

        appliedVersion = -1
        return inputAudioFormat
    }

    @Deprecated("Overrides BaseAudioProcessor.onFlush")
    override fun onFlush() {
        activeBank.resetState()
        previousBank.resetState()
        bankBlendSamplesRemaining = 0
        surroundDelayL.fill(0f)
        surroundDelayR.fill(0f)
        combBufL.forEach { it.fill(0f) }
        combBufR.forEach { it.fill(0f) }
        combLpL.fill(0f)
        combLpR.fill(0f)
        allpassBufL.fill(0f)
        allpassBufR.fill(0f)
        surroundWriteIdx = 0
        combIdx.fill(0)
        allpassIdx = 0
        agcEnvelope = 0.35f
        currentDynGain = 1.0f
        currentCrossfadeGain = crossfadeTargetGain
    }

    private fun refreshConfigIfNeeded() {
        val targetVersion = configVersion
        if (targetVersion == appliedVersion) return

        val next = configSnapshot
        val hadPrev = appliedVersion >= 0
        appliedVersion = targetVersion
        activeConfig = next

        if (hadPrev) {
            previousBank.copyFrom(activeBank)
            bankBlendSamplesRemaining = bankBlendTotalSamples
        } else {
            bankBlendSamplesRemaining = 0
            currentEffectMix = if (next.hasActiveProcessing()) 1.0f else 0.0f
        }

        activeBank.resetState()
        activeBank.configure(next, currentSampleRate)
    }

    private fun softLimitSample(x: Float): Float {
        // Strictly unity-linear below -0.72 dBFS (0.92f), smoothly compressing peaks into [0.92..0.975]
        val thresh = 0.92f
        val ax = abs(x)
        if (ax <= thresh) return x
        val headroom = 0.055f
        val compressed = thresh + headroom * tanh((ax - thresh) / headroom)
        return if (x >= 0f) compressed else -compressed
    }

    override fun queueInput(inputBuffer: ByteBuffer) {
        val remaining = inputBuffer.remaining()
        if (remaining <= 0) return

        refreshConfigIfNeeded()

        val cfg = activeConfig
        val hasEffects = cfg.hasActiveProcessing()
        val cfTarget = crossfadeTargetGain
        val captureVisualizer = ((System.nanoTime() / 1_000_000L) - lastVisualizerPollMs) < 1500L

        val outBuf = replaceOutputBuffer(remaining)
        outBuf.order(ByteOrder.LITTLE_ENDIAN)
        inputBuffer.order(ByteOrder.LITTLE_ENDIAN)

        val sr = currentSampleRate
        val chCount = currentChannels
        val frameBytes = 2 * chCount
        val totalFrames = remaining / frameBytes
        val trailingBytes = remaining % frameBytes

        // Bit-transparent fast bypass when Original / neutral & smooth crossfade settled
        if (!hasEffects &&
            currentEffectMix < 0.0005f &&
            abs(cfTarget - 1.0f) < 0.0005f &&
            abs(currentCrossfadeGain - 1.0f) < 0.0005f
        ) {
            currentEffectMix = 0f
            currentCrossfadeGain = 1.0f
            val dup = inputBuffer.duplicate().order(ByteOrder.LITTLE_ENDIAN)
            outBuf.put(inputBuffer)
            if (captureVisualizer && totalFrames > 0) {
                sampleVisualizerRaw(dup, totalFrames, chCount, cfg)
            }
            outBuf.flip()
            return
        }

        val smoothAlpha = (1.0 - exp(-1.0 / max(1.0, sr * 0.012))).toFloat()
        val targetMix = if (hasEffects) 1.0f else 0.0f

        var maxPosEq = 0f
        if (hasEffects && cfg.eqEnabled) {
            for (g in cfg.bands) if (g > maxPosEq) maxPosEq = g
        }
        val bassDb = if (hasEffects) (cfg.bassBoostPct / 100f) * 9.5f else 0f
        val trebleDb = if (hasEffects) (cfg.trebleBoostPct / 100f) * 9.5f else 0f
        val loudDb = if (hasEffects && cfg.loudnessEnabled) 3.5f else 0f
        val totalPositiveDb = maxPosEq + bassDb * 0.65f + trebleDb * 0.30f + loudDb

        val targetHeadroom = if (hasEffects && totalPositiveDb > 1.5f) {
            10.0.pow(-min(12.0, (totalPositiveDb - 1.5) * 0.56) / 20.0).toFloat()
        } else {
            1.0f
        }

        val targetSurround = if (hasEffects) cfg.virtualSurroundPct / 100f else 0f
        var targetRevFeedback = 0f
        var targetRevWet = 0f
        if (hasEffects) {
            when (cfg.reverbPreset) {
                "room" -> { targetRevFeedback = 0.54f; targetRevWet = 0.18f }
                "hall" -> { targetRevFeedback = 0.72f; targetRevWet = 0.28f }
                "concert" -> { targetRevFeedback = 0.78f; targetRevWet = 0.34f }
                "club" -> { targetRevFeedback = 0.64f; targetRevWet = 0.22f }
            }
        }

        val pan = if (hasEffects) cfg.stereoBalance.coerceIn(-1f, 1f) else 0f
        val targetPanL = if (pan > 0f) 1f - pan else 1f
        val targetPanR = if (pan < 0f) 1f + pan else 1f

        val pct8d = if (hasEffects && chCount >= 2) cfg.spatial8dPct.coerceIn(0, 100) else 0
        val lfo8dStep = if (pct8d > 0) (2.0 * PI * (0.10 + (pct8d / 100.0) * 0.14)) / sr else 0.0
        val lfo8dDepth = if (pct8d > 0) ((pct8d / 100f) * 0.85f).coerceIn(0f, 0.9f) else 0f

        val targetVinyl = if (hasEffects && cfg.vinylWarmthPct > 0) (cfg.vinylWarmthPct.coerceIn(0, 100) / 100f) else 0f
        val normOrAgc = hasEffects && (cfg.normalizationEnabled || cfg.agcEnabled)
        val agcTarget = if (cfg.agcEnabled) 0.36f else 0.32f
        val agcMaxBoost = if (cfg.agcEnabled) 1.45f else 1.25f
        val clipProtect = !hasEffects || cfg.clippingProtectionEnabled

        val visWaveStep = max(1, totalFrames / 48)
        var visSampleCursor = 0
        visEnergyAcc.fill(0f)

        for (frame in 0 until totalFrames) {
            val sL = inputBuffer.short
            val sR = if (chCount >= 2) inputBuffer.short else sL
            val dryL = sL / 32768f
            val dryR = sR / 32768f

            // Smooth scalar transitions per sample to prevent zipper / step clicks
            currentEffectMix += (targetMix - currentEffectMix) * smoothAlpha
            currentHeadroom += (targetHeadroom - currentHeadroom) * smoothAlpha
            currentSurroundAmt += (targetSurround - currentSurroundAmt) * smoothAlpha
            currentReverbWet += (targetRevWet - currentReverbWet) * smoothAlpha
            currentReverbFeedback += (targetRevFeedback - currentReverbFeedback) * smoothAlpha
            currentPanL += (targetPanL - currentPanL) * smoothAlpha
            currentPanR += (targetPanR - currentPanR) * smoothAlpha
            currentVinylGain += (targetVinyl - currentVinylGain) * smoothAlpha
            currentCrossfadeGain += (cfTarget - currentCrossfadeGain) * smoothAlpha

            var l = dryL * currentHeadroom
            var r = dryR * currentHeadroom

            // Twin-bank Biquad EQ/Shelves with 15 ms crossfade on preset changes (zero pop/click)
            if (bankBlendSamplesRemaining > 0) {
                val blendOut = bankBlendSamplesRemaining.toFloat() / bankBlendTotalSamples.toFloat()
                val blendIn = 1.0f - blendOut
                val prevL = previousBank.processLeft(l)
                val prevR = previousBank.processRight(r)
                val nextL = activeBank.processLeft(l)
                val nextR = activeBank.processRight(r)
                l = prevL * blendOut + nextL * blendIn
                r = prevR * blendOut + nextR * blendIn
                bankBlendSamplesRemaining--
            } else if (currentEffectMix > 0.0005f) {
                l = activeBank.processLeft(l)
                r = activeBank.processRight(r)
            }

            // Normalization / AGC AFTER EQ shelves so bass boosts don't trigger flutter clipping
            val targetDyn = if (normOrAgc) {
                val peak = max(abs(l), abs(r))
                val alpha = if (peak > agcEnvelope) 0.0012f else 0.00012f
                agcEnvelope = agcEnvelope * (1f - alpha) + peak * alpha
                (agcTarget / max(0.08f, agcEnvelope)).coerceIn(0.60f, agcMaxBoost)
            } else {
                1.0f
            }
            currentDynGain += (targetDyn - currentDynGain) * smoothAlpha
            l *= currentDynGain
            r *= currentDynGain

            // Virtual Surround Haas stereo widener
            if (currentSurroundAmt > 0.005f && chCount >= 2) {
                val surroundDirect = 1f + currentSurroundAmt * 0.16f
                val surroundCross = -currentSurroundAmt * 0.30f
                val readIdx = (surroundWriteIdx - surroundDelaySamples + surroundDelayL.size) % surroundDelayL.size
                val delayedL = surroundDelayL[readIdx]
                val delayedR = surroundDelayR[readIdx]
                surroundDelayL[surroundWriteIdx] = l
                surroundDelayR[surroundWriteIdx] = r
                surroundWriteIdx = (surroundWriteIdx + 1) % surroundDelayL.size

                l = l * surroundDirect + delayedR * surroundCross
                r = r * surroundDirect + delayedL * surroundCross
            } else if (chCount >= 2 && surroundWriteIdx != 0) {
                surroundDelayL[surroundWriteIdx] = 0f
                surroundDelayR[surroundWriteIdx] = 0f
                surroundWriteIdx = (surroundWriteIdx + 1) % surroundDelayL.size
            }

            // Sample-rate-scaled damped Schroeder Reverb
            if (currentReverbWet > 0.003f) {
                val monoIn = 0.5f * (l + r) * 0.34f
                var wetL = 0f
                var wetR = 0f
                for (c in 0 until 2) {
                    val idxL = combIdx[c] % combLensL[c]
                    val idxR = combIdx[c] % combLensR[c]
                    val outL = combBufL[c][idxL]
                    val outR = combBufR[c][idxR]
                    // High-frequency damping inside comb loop removes metallic buzz
                    combLpL[c] = outL * 0.72f + combLpL[c] * 0.28f
                    combLpR[c] = outR * 0.72f + combLpR[c] * 0.28f
                    combBufL[c][idxL] = monoIn + combLpL[c] * currentReverbFeedback
                    combBufR[c][idxR] = monoIn + combLpR[c] * currentReverbFeedback
                    combIdx[c] = combIdx[c] + 1
                    wetL += outL
                    wetR += outR
                }
                wetL *= 0.5f
                wetR *= 0.5f

                val apIdxL = allpassIdx % allpassLenL
                val apIdxR = allpassIdx % allpassLenR
                val bufOutL = allpassBufL[apIdxL]
                val bufOutR = allpassBufR[apIdxR]
                allpassBufL[apIdxL] = wetL + bufOutL * 0.5f
                allpassBufR[apIdxR] = wetR + bufOutR * 0.5f
                val apOutL = bufOutL - 0.5f * wetL
                val apOutR = bufOutR - 0.5f * wetR
                allpassIdx++

                val reverbDry = 1f - currentReverbWet * 0.28f
                l = l * reverbDry + apOutL * currentReverbWet
                r = r * reverbDry + apOutR * currentReverbWet
            }

            // Stereo Balance & 8D Auto-Pan LFO
            l *= currentPanL
            r *= currentPanR

            if (lfo8dDepth > 0.001f) {
                lfo8dPhase += lfo8dStep
                if (lfo8dPhase >= 2.0 * PI) lfo8dPhase -= 2.0 * PI
                val pan8d = (sin(lfo8dPhase).toFloat() * lfo8dDepth).coerceIn(-0.9f, 0.9f)
                val gL8d = if (pan8d > 0f) 1f - pan8d else 1f
                val gR8d = if (pan8d < 0f) 1f + pan8d else 1f
                l *= gL8d
                r *= gR8d
            }

            // Smooth analog tape warmth ONLY when vinylWarmthPct > 0 (no harsh impulse click spikes!)
            if (currentVinylGain > 0.003f) {
                var x = vinylRngState
                x = x xor (x shl 13)
                x = x xor (x ushr 17)
                x = x xor (x shl 5)
                vinylRngState = x
                val white = (x and 0xFFFF) / 32768f - 1f
                vinylWarmLp1 = vinylWarmLp1 * 0.975f + white * 0.025f
                vinylWarmLp2 = vinylWarmLp2 * 0.96f + vinylWarmLp1 * 0.04f
                val vinylSample = vinylWarmLp2 * 0.008f * currentVinylGain
                l += vinylSample
                r += vinylSample * 0.94f
            }

            // Smooth dry <-> processed blend
            var finalL = dryL * (1.0f - currentEffectMix) + l * currentEffectMix
            var finalR = dryR * (1.0f - currentEffectMix) + r * currentEffectMix

            // Per-sample smoothed crossfade gain envelope
            finalL *= currentCrossfadeGain
            finalR *= currentCrossfadeGain

            if (clipProtect) {
                finalL = softLimitSample(finalL)
                finalR = softLimitSample(finalR)
            }

            if (captureVisualizer) {
                val mono = 0.5f * (finalL + finalR)
                if (frame % visWaveStep == 0 && visSampleCursor < 48) {
                    latestWaveform[visSampleCursor++] = mono.coerceIn(-1f, 1f)
                }
                val a = abs(mono)
                visEnergyAcc[min(3, frame * 4 / max(1, totalFrames))] += a
            }

            val outL = (finalL * 32767f).roundToInt().coerceIn(-32768, 32767).toShort()
            val outR = (finalR * 32767f).roundToInt().coerceIn(-32768, 32767).toShort()
            outBuf.putShort(outL)
            if (chCount >= 2) outBuf.putShort(outR)
            for (extra in 2 until chCount) {
                val rawExtra = inputBuffer.short
                val scaledExtra = ((rawExtra / 32768f) * currentCrossfadeGain * 32767f)
                    .roundToInt().coerceIn(-32768, 32767).toShort()
                outBuf.putShort(scaledExtra)
            }
        }

        for (b in 0 until trailingBytes) {
            outBuf.put(inputBuffer.get())
        }

        if (captureVisualizer && totalFrames > 0) {
            commitVisualizerFrame(totalFrames, sr, cfg, hasEffects)
        }

        outBuf.flip()
    }

    private fun sampleVisualizerRaw(dup: ByteBuffer, totalFrames: Int, chCount: Int, cfg: Config) {
        val visWaveStep = max(1, totalFrames / 48)
        var visSampleCursor = 0
        visEnergyAcc.fill(0f)
        for (frame in 0 until totalFrames) {
            val l = dup.short / 32768f
            val r = if (chCount >= 2) dup.short / 32768f else l
            for (extra in 2 until chCount) dup.short
            val mono = 0.5f * (l + r)
            if (frame % visWaveStep == 0 && visSampleCursor < 48) {
                latestWaveform[visSampleCursor++] = mono
            }
            visEnergyAcc[min(3, frame * 4 / max(1, totalFrames))] += abs(mono)
        }
        commitVisualizerFrame(totalFrames, currentSampleRate, cfg, false)
    }

    private fun commitVisualizerFrame(totalFrames: Int, sr: Int, cfg: Config, hasEffects: Boolean) {
        synchronized(visLock) {
            val chunkNorm = max(1f, totalFrames / 4f)
            for (b in 0 until 24) {
                val bandBucket = (b * 4) / 24
                val baseEnergy = (visEnergyAcc[bandBucket] / chunkNorm) * 2.4f
                val eqBoostScale = 1f + (if (hasEffects && cfg.eqEnabled) cfg.bands[min(9, b * 10 / 24)] * 0.04f else 0f)
                val target = min(1f, max(0f, baseEnergy * eqBoostScale * (0.75f + 0.25f * sin(b * 0.7f + sr.toFloat()))))
                latestBars[b] = latestBars[b] * 0.45f + target * 0.55f
            }
        }
    }
}
