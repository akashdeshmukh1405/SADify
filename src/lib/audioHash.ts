/**
 * Computes the lowercase hexadecimal SHA-256 hash of a File using the Web Crypto API.
 * Used for deduplicating audio uploads before requesting presigned R2 upload URLs.
 */
export async function computeFileSHA256(file: File): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Web Crypto API (crypto.subtle) is not available in this environment.');
  }

  const buffer = await file.arrayBuffer();
  const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', buffer);
  const hashBytes = new Uint8Array(hashBuffer);

  return Array.from(hashBytes)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}
