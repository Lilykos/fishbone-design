// What bytes are, judged by the bytes themselves: the name or type a sender gives proves nothing. SVG (text, and able to carry
// script) is never an allowed type.
export type ImageType = "png" | "jpg" | "webp" | "gif";

/** What the first bytes say the file is. SVG (text) is never one of them. */
export function sniffImage(bytes: Uint8Array): ImageType | null {
  const at = (offset: number, ...expected: number[]): boolean => expected.every((value, index) => bytes[offset + index] === value);
  if (bytes.length >= 8 && at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "png";
  if (bytes.length >= 4 && at(0, 0xff, 0xd8, 0xff)) return "jpg";
  if (bytes.length >= 12 && at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "webp";
  if (bytes.length >= 6 && at(0, 0x47, 0x49, 0x46, 0x38) && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) return "gif";
  return null;
}

/** Decodes base64 that must be an image of an allowed type and at most `max` bytes; the error says why in plain words. */
export function checkImage(base64: string, max: number): { bytes: Buffer; type: ImageType } {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) throw new ImageProblem("That is not an image file.");
  const bytes = Buffer.from(base64, "base64");
  return checkImageBytes(bytes, max);
}

export function checkImageBytes(bytes: Buffer, max: number): { bytes: Buffer; type: ImageType } {
  if (bytes.length === 0) throw new ImageProblem("That image is empty.");
  if (bytes.length > max) throw new ImageProblem(`That image is over ${Math.round(max / 1024 / 1024)} MB.`);
  const type = sniffImage(bytes);
  if (!type) throw new ImageProblem("Only PNG, JPEG, WebP and GIF images can be used.");
  return { bytes, type };
}

export class ImageProblem extends Error {}
