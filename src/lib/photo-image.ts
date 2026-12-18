import sharp from "sharp";
import { PHOTO_SIZE } from "@/lib/photo";

/**
 * Whatever comes in is decoded and drawn again as a 320x320 WebP, so what is
 * stored and served is always a plain image of a known size, never the bytes
 * somebody uploaded. Null when the bytes are not a readable picture.
 */
export async function normalisePhoto(raw: Buffer): Promise<Buffer | null> {
  try {
    return await sharp(raw, { limitInputPixels: 40_000_000 })
      .rotate()
      .resize(PHOTO_SIZE, PHOTO_SIZE, { fit: "cover" })
      .webp({ quality: 85 })
      .toBuffer();
  } catch {
    return null;
  }
}

/** Headers for serving a stored photo. */
export const PHOTO_HEADERS = {
  "Content-Type": "image/webp",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "private, no-cache",
} as const;
