import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

// Increment when changes to the renderer can alter pixels, contours or metadata.
export function rasterDigest(key: string) {
  return bytesToHex(sha256(new TextEncoder().encode('rssi-render-v1\n' + key)));
}
