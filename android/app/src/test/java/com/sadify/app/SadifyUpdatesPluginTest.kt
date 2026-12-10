package com.sadify.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SadifyUpdatesPluginTest {

    @Test
    fun verifyProductionV106MetadataIsAcceptedWhenParsedFromJsonIntegers() {
        val prodApkSizeInt: Any = Integer.valueOf(3359710)
        val prodVersionCodeInt: Any = Integer.valueOf(7)
        val prodVersionName = "1.0.6"
        val prodSha256 = "89b84f2bb44373948ea3e71e16beeb48bd7c5b1f29d5de8f93322da7ab04c50f"
        val prodUrl =
            "https://sadify-media.0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com/releases/5c61780e-6976-4b2b-9290-83aebebc138a.apk?X-Amz-Signature=deadbeef"

        val parsedSize = SadifyUpdatesPlugin.readPositiveWholeLong(prodApkSizeInt)
        val parsedCode = SadifyUpdatesPlugin.readPositiveWholeLong(prodVersionCodeInt)
        val normalizedHash = SadifyUpdatesPlugin.normalizeSha256(prodSha256.uppercase())

        assertEquals(3359710L, parsedSize)
        assertEquals(7L, parsedCode)
        assertTrue(SadifyUpdatesPlugin.isValidReleaseMetadata(parsedSize, parsedCode, prodVersionName, normalizedHash))
        assertTrue(SadifyUpdatesPlugin.isValidAuthorizedUrl(prodUrl))
    }

    @Test
    fun rejectInvalidOrTamperedMetadataStrictly() {
        assertNull(SadifyUpdatesPlugin.readPositiveWholeLong(null))
        assertNull(SadifyUpdatesPlugin.readPositiveWholeLong("3359710"))
        assertNull(SadifyUpdatesPlugin.readPositiveWholeLong(0))
        assertNull(SadifyUpdatesPlugin.readPositiveWholeLong(-5))
        assertNull(SadifyUpdatesPlugin.readPositiveWholeLong(7.5))

        val validSha = "89b84f2bb44373948ea3e71e16beeb48bd7c5b1f29d5de8f93322da7ab04c50f"
        assertFalse(SadifyUpdatesPlugin.isValidReleaseMetadata(0L, 7L, "1.0.6", validSha))
        assertFalse(SadifyUpdatesPlugin.isValidReleaseMetadata(17L * 1024 * 1024, 7L, "1.0.6", validSha))
        assertFalse(SadifyUpdatesPlugin.isValidReleaseMetadata(3359710L, 7L, "1.0", validSha))
        assertFalse(SadifyUpdatesPlugin.isValidReleaseMetadata(3359710L, 7L, "1.0.6", "short"))
        assertFalse(SadifyUpdatesPlugin.isValidAuthorizedUrl("https://evil.example.com/releases/5c61780e-6976-4b2b-9290-83aebebc138a.apk"))
    }
}
