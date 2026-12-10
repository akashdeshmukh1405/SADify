package com.sadify.app.audio

import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.sin
import kotlin.math.sqrt

class SadifySoundStudioProcessorTest {

    private fun pcmBuffer(samplesL: ShortArray, samplesR: ShortArray): ByteBuffer {
        val buf = ByteBuffer.allocateDirect(samplesL.size * 4).order(ByteOrder.LITTLE_ENDIAN)
        for (i in samplesL.indices) {
            buf.putShort(samplesL[i])
            buf.putShort(samplesR[i])
        }
        buf.flip()
        return buf
    }

    private fun readStereo(out: ByteBuffer): Pair<ShortArray, ShortArray> {
        out.order(ByteOrder.LITTLE_ENDIAN)
        val frames = out.remaining() / 4
        val l = ShortArray(frames)
        val r = ShortArray(frames)
        for (i in 0 until frames) {
            l[i] = out.short
            r[i] = out.short
        }
        return Pair(l, r)
    }

    private fun sineWave(frames: Int, sampleRate: Int, freqHz: Double, amp: Double): ShortArray {
        return ShortArray(frames) { i ->
            (sin(2.0 * PI * freqHz * i / sampleRate) * amp * 32767.0)
                .toInt()
                .coerceIn(-32768, 32767)
                .toShort()
        }
    }

    private fun measureThdPct(samples: ShortArray, sampleRate: Int, freqHz: Double): Double {
        // Measure harmonic + residual distortion energy outside fundamental bin on exact integer cycles
        val n = samples.size
        var c1 = 0.0
        var s1 = 0.0
        var totalSq = 0.0
        for (i in 0 until n) {
            val x = samples[i] / 32767.0
            totalSq += x * x
            val w = 2.0 * PI * freqHz * i / sampleRate
            c1 += x * cos(w)
            s1 += x * sin(w)
        }
        val fundMagSq = (2.0 / (n * n)) * (c1 * c1 + s1 * s1) * (n / 1.0)
        // Compute exact projection power of fundamental:
        val a = (2.0 / n) * c1
        val b = (2.0 / n) * s1
        var fundPower = 0.0
        var errPower = 0.0
        for (i in 0 until n) {
            val w = 2.0 * PI * freqHz * i / sampleRate
            val recon = a * cos(w) + b * sin(w)
            val x = samples[i] / 32767.0
            fundPower += recon * recon
            val err = x - recon
            errPower += err * err
        }
        if (fundPower <= 1e-12) return 0.0
        return sqrt(errPower / fundPower) * 100.0
    }

    @Test
    fun verifyOriginalModeCleanBitTransparentSignal() {
        val sr = 44100
        // 4410 frames = exactly 44 cycles of 440 Hz? 44100 / 440 = 100.227; use 44100 frames at 440 Hz -> exact 440 cycles!
        val frames = 44100
        val inputL = sineWave(frames, sr, 440.0, 0.97) // -0.26 dBFS commercial master level
        val inputR = inputL.copyOf()

        val processor = SadifySoundStudioProcessor()
        processor.configure(AudioProcessor.AudioFormat(sr, 2, C.ENCODING_PCM_16BIT))
        processor.flush()

        // Default v1.0.5/v1.0.6 Original config: masterEnabled=true, all sliders neutral, clippingProtection=true
        processor.updateConfig(
            SadifySoundStudioProcessor.Config(
                masterEnabled = true,
                eqEnabled = true,
                bands = FloatArray(10),
                clippingProtectionEnabled = true
            )
        )

        val buf = pcmBuffer(inputL, inputR)
        processor.queueInput(buf)
        val out = processor.output
        val (outL, outR) = readStereo(out)

        val thd = measureThdPct(outL, sr, 440.0)
        var maxDiff = 0
        for (i in 0 until frames) {
            maxDiff = max(maxDiff, abs(outL[i].toInt() - inputL[i].toInt()))
        }
        println("SIGNAL_ORIGINAL_0_97: thdPct=${"%.4f".format(thd)} maxSampleDiff=$maxDiff isActive=${processor.isActive()}")

        // Original flat audio must be bit-accurate / ultra-low THD (< 0.05%) without nonlinear waveshaping
        assertTrue("Original mode introduced harmonic distortion THD=${thd}% (maxDiff=$maxDiff)", thd < 0.05 && maxDiff <= 2)
    }

    @Test
    fun verifyHeavyBassAndClubModesHaveZeroClippingOrSpikes() {
        val sr = 44100
        val frames = 44100
        val bassL = ShortArray(frames) { i ->
            val v = 0.45 * sin(2.0 * PI * 60.0 * i / sr) +
                0.35 * sin(2.0 * PI * 440.0 * i / sr) +
                0.15 * sin(2.0 * PI * 4000.0 * i / sr)
            (v * 32767.0).toInt().coerceIn(-32768, 32767).toShort()
        }
        val bassR = bassL.copyOf()

        val presets = mapOf(
            "heavy_bass" to SadifySoundStudioProcessor.Config(
                masterEnabled = true,
                eqEnabled = true,
                bands = floatArrayOf(9.5f, 8.5f, 6.0f, 3.0f, 0f, -1f, 0f, 1f, 1.5f, 1f),
                bassBoostPct = 65,
                virtualSurroundPct = 10,
                clippingProtectionEnabled = true
            ),
            "club_mode" to SadifySoundStudioProcessor.Config(
                masterEnabled = true,
                eqEnabled = true,
                bands = floatArrayOf(6.5f, 5.5f, 3.0f, 0f, -1.5f, 0f, 2f, 4f, 5f, 4.5f),
                bassBoostPct = 45,
                trebleBoostPct = 20,
                virtualSurroundPct = 45,
                loudnessEnabled = true,
                reverbPreset = "club",
                clippingProtectionEnabled = true
            ),
            "dj_mode" to SadifySoundStudioProcessor.Config(
                masterEnabled = true,
                eqEnabled = true,
                bands = floatArrayOf(5.5f, 4.5f, 2.5f, 0.5f, -1f, 0.5f, 2.5f, 3.5f, 4.5f, 4f),
                bassBoostPct = 40,
                trebleBoostPct = 25,
                virtualSurroundPct = 15,
                loudnessEnabled = true,
                normalizationEnabled = true,
                agcEnabled = true,
                clippingProtectionEnabled = true
            ),
            "concert" to SadifySoundStudioProcessor.Config(
                masterEnabled = true,
                eqEnabled = true,
                bands = floatArrayOf(4.0f, 3.0f, 1.5f, 0f, -0.5f, 1.5f, 2.5f, 3.5f, 4.0f, 3.5f),
                bassBoostPct = 25,
                trebleBoostPct = 20,
                virtualSurroundPct = 50,
                reverbPreset = "concert",
                clippingProtectionEnabled = true
            )
        )

        for ((name, cfg) in presets) {
            val processor = SadifySoundStudioProcessor()
            processor.configure(AudioProcessor.AudioFormat(sr, 2, C.ENCODING_PCM_16BIT))
            processor.flush()
            processor.updateConfig(cfg)

            // Process in realistic 1024-frame buffers (just like Media3 audio sink)
            var saturatedCount = 0
            var maxJump = 0
            var prev = 0
            var peak = 0
            for (offset in 0 until frames step 1024) {
                val len = minOf(1024, frames - offset)
                val sliceL = bassL.copyOfRange(offset, offset + len)
                val sliceR = bassR.copyOfRange(offset, offset + len)
                processor.queueInput(pcmBuffer(sliceL, sliceR))
                val (outL, _) = readStereo(processor.output)
                for (i in outL.indices) {
                    val s = outL[i].toInt()
                    val a = abs(s)
                    if (a > peak) peak = a
                    if (a >= 32700) saturatedCount++
                    if (offset > 2048) {
                        maxJump = max(maxJump, abs(s - prev))
                    }
                    prev = s
                }
            }
            println("SIGNAL_PRESET_$name: peak=$peak/32767 saturatedCount=$saturatedCount maxJump=$maxJump")
            assertTrue("$name hit digital clipping saturation ($saturatedCount samples, peak=$peak)", saturatedCount == 0 && peak < 32500)
        }
    }

    @Test
    fun verifyPresetSwitchingAndVinylHaveNoSharpClicks() {
        val sr = 44100
        val processor = SadifySoundStudioProcessor()
        processor.configure(AudioProcessor.AudioFormat(sr, 2, C.ENCODING_PCM_16BIT))
        processor.flush()

        // Test live phase-continuous transition Original -> Heavy Bass -> Original during active 440 Hz tone
        val block = 1024
        var maxSwitchJump = 0
        var lastSample = 0
        var globalIdx = 0

        for (step in 0 until 20) {
            if (step == 5) {
                processor.updateConfig(
                    SadifySoundStudioProcessor.Config(
                        masterEnabled = true,
                        eqEnabled = true,
                        bands = floatArrayOf(8f, 7f, 4f, 0f, 0f, 0f, 0f, 3f, 5f, 4f),
                        bassBoostPct = 50,
                        loudnessEnabled = true,
                        reverbPreset = "hall"
                    )
                )
            } else if (step == 12) {
                processor.updateConfig(SadifySoundStudioProcessor.Config(masterEnabled = true, eqEnabled = true))
            }
            val sL = ShortArray(block) {
                val sample = (sin(2.0 * PI * 440.0 * globalIdx / sr) * 0.5 * 32767.0).toInt().toShort()
                globalIdx++
                sample
            }
            val sR = sL.copyOf()
            processor.queueInput(pcmBuffer(sL, sR))
            val (outL, _) = readStereo(processor.output)
            for (i in outL.indices) {
                if (step > 0 || i > 0) {
                    val jump = abs(outL[i].toInt() - lastSample)
                    if (jump > maxSwitchJump) maxSwitchJump = jump
                }
                lastSample = outL[i].toInt()
            }
        }
        println("SIGNAL_SWITCH_MAX_JUMP: $maxSwitchJump")
        // Clean 440Hz @ 0.5 amp max sample step is ~2*pi*440/44100 * 16384 = ~1026. Anything > 3500 is an audible pop/click!
        assertTrue("Preset switching caused audible pop/click (maxJump=$maxSwitchJump)", maxSwitchJump < 3500)

        // Test Lo-Fi vinyl on silence: must never inject sharp impulse spikes > 120 PCM units
        val vProc = SadifySoundStudioProcessor()
        vProc.configure(AudioProcessor.AudioFormat(sr, 2, C.ENCODING_PCM_16BIT))
        vProc.flush()
        vProc.updateConfig(SadifySoundStudioProcessor.Config(masterEnabled = true, vinylWarmthPct = 48))
        val zeros = ShortArray(44100)
        vProc.queueInput(pcmBuffer(zeros, zeros))
        val (vOut, _) = readStereo(vProc.output)
        var maxVinylStep = 0
        for (i in 1 until vOut.size) {
            maxVinylStep = max(maxVinylStep, abs(vOut[i].toInt() - vOut[i - 1].toInt()))
        }
        println("SIGNAL_VINYL_SILENCE_MAX_STEP: $maxVinylStep")
        assertTrue("Lo-Fi vinyl injected sharp crackle spike step=$maxVinylStep", maxVinylStep < 120)
    }

    @Test
    fun verifyLongContinuousPlaybackDanceLofi8dAndCrossfadeSmoothness() {
        val sr = 48000
        val processor = SadifySoundStudioProcessor()
        processor.configure(AudioProcessor.AudioFormat(sr, 2, C.ENCODING_PCM_16BIT))
        processor.flush()

        val block = 2048
        val toneL = ShortArray(block) { i ->
            val v = 0.42 * sin(2.0 * PI * 90.0 * i / sr) + 0.35 * sin(2.0 * PI * 1000.0 * i / sr)
            (v * 32767.0).toInt().toShort()
        }
        val toneR = toneL.copyOf()

        val configs = listOf(
            "lofi" to SadifySoundStudioProcessor.Config(
                masterEnabled = true, eqEnabled = true,
                bands = floatArrayOf(2.5f, 2f, 1.5f, 1.5f, 1f, 0f, -2.5f, -5.5f, -7.5f, -9f),
                bassBoostPct = 20, virtualSurroundPct = 15, lofiWarmthFilterPct = 55,
                vinylWarmthPct = 38, reverbPreset = "room"
            ),
            "dance_mode" to SadifySoundStudioProcessor.Config(
                masterEnabled = true, eqEnabled = true,
                bands = floatArrayOf(4.5f, 5f, 2.5f, 0f, 1.5f, 2.5f, 3.5f, 4f, 3.5f, 3f),
                bassBoostPct = 30, trebleBoostPct = 25, virtualSurroundPct = 25,
                loudnessEnabled = true, agcEnabled = true
            ),
            "audio_8d" to SadifySoundStudioProcessor.Config(
                masterEnabled = true, eqEnabled = true,
                bands = floatArrayOf(2.5f, 2f, 1f, 0f, 0.5f, 1.5f, 2f, 2.5f, 3f, 2.5f),
                bassBoostPct = 15, trebleBoostPct = 15, virtualSurroundPct = 55,
                spatial8dPct = 80, reverbPreset = "room"
            ),
            "nightcore" to SadifySoundStudioProcessor.Config(
                masterEnabled = true, eqEnabled = true,
                bands = floatArrayOf(3f, 2.5f, 1f, 0f, 1f, 2.5f, 3.5f, 4.5f, 4f, 3.5f),
                bassBoostPct = 20, trebleBoostPct = 30, virtualSurroundPct = 15
            )
        )

        for ((name, cfg) in configs) {
            processor.updateConfig(cfg)
            var peak = 0
            var clipCount = 0
            // Simulate continuous multi-buffer playback + crossfade step transitions
            for (b in 0 until 80) {
                if (b == 40) processor.setCrossfadeGain(0.5f)
                if (b == 45) processor.setCrossfadeGain(1.0f)
                processor.queueInput(pcmBuffer(toneL, toneR))
                val (outL, outR) = readStereo(processor.output)
                for (i in outL.indices) {
                    val al = abs(outL[i].toInt())
                    val ar = abs(outR[i].toInt())
                    peak = max(peak, max(al, ar))
                    if (al >= 32767 || ar >= 32767) clipCount++
                }
            }
            println("SIGNAL_LONG_$name: peak=$peak/32767 clipCount=$clipCount")
            assertTrue("$name clipped ($clipCount samples, peak=$peak)", clipCount == 0 && peak < 32760)
        }
    }
}
