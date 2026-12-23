// Pictures people give a new design (a screenshot to start from; later, images on comments). They are stored under
// <canvas>/.briefs/ with a name this module chooses, after the bytes have proved to be an image, so nothing the frame
// sends decides where a file goes or what it is called.
import { randomBytes } from "node:crypto";
import { readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { BRIEFS_DIR } from "../shared/design";
import { IMAGE_MAX_BYTES } from "../shared/starters";
import { UploadBuffer } from "./chunks";
import { assertInsideDesign, designRoot, PathError } from "./paths";
import * as store from "./store";

export type ImageType = "png" | "jpg" | "webp" | "gif";

/** Base64 of the largest image, with room for the padding. */
const BASE64_CAP = Math.ceil((IMAGE_MAX_BYTES * 4) / 3) + 8;
/** An upload nobody used is removed after this long. */
export const UNUSED_MS = 24 * 60 * 60_000;
const PENDING = ".pending";
/** <time in ms>-<12 hex>.<type>: the only names this module reads or writes. */
const NAME = /^(\d{13})-([0-9a-f]{12})\.(png|jpg|webp|gif)$/;

export class ImageError extends Error {}

async function exists(file: string): Promise<boolean> {
  return stat(file).then(
    () => true,
    () => false,
  );
}

/** What the first bytes say the file is. SVG (text) is never one of them. */
export function sniffImage(bytes: Uint8Array): ImageType | null {
  const at = (offset: number, ...expected: number[]): boolean => expected.every((value, index) => bytes[offset + index] === value);
  if (bytes.length >= 8 && at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "png";
  if (bytes.length >= 4 && at(0, 0xff, 0xd8, 0xff)) return "jpg";
  if (bytes.length >= 12 && at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "webp";
  if (bytes.length >= 6 && at(0, 0x47, 0x49, 0x46, 0x38) && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) return "gif";
  return null;
}

/** Parts of an image on their way in (the same way a zip import arrives). */
export function createImageUploads(): UploadBuffer {
  return new UploadBuffer(BASE64_CAP);
}

export function isImageName(name: string): boolean {
  return NAME.test(name);
}

async function briefsFolder(root: string): Promise<string> {
  const folder = path.join(designRoot(root), BRIEFS_DIR);
  await assertInsideDesign(root, folder);
  return folder;
}

async function imageFile(root: string, name: string): Promise<string> {
  if (!isImageName(name)) throw new PathError(`${name} is not a stored image`);
  const file = path.join(await briefsFolder(root), name);
  await assertInsideDesign(root, file);
  return file;
}

/**
 * Stores the bytes as an image. The size cap and the type are checked here, on the bytes themselves. Until it is
 * claimed (it went out in a request) the image carries a marker, so an upload that was never used can be swept.
 */
export async function storeImage(root: string, base64: string, now: number): Promise<{ image: string; bytes: number }> {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) throw new ImageError("That is not an image file.");
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length === 0) throw new ImageError("That image is empty.");
  if (bytes.length > IMAGE_MAX_BYTES) throw new ImageError("That image is over 8 MB.");
  const type = sniffImage(bytes);
  if (!type) throw new ImageError("Only PNG, JPEG, WebP and GIF images can be used.");
  const image = `${String(now).padStart(13, "0").slice(-13)}-${randomBytes(6).toString("hex")}.${type}`;
  const folder = await briefsFolder(root);
  await store.mkdirInside(root, folder);
  // Pictures are the person's, not the project's: they are not committed by default (an edited .gitignore stays).
  await writeFile(path.join(folder, ".gitignore"), "*\n", { flag: "wx" }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "EEXIST") throw error;
  });
  const file = await imageFile(root, image);
  // The marker first: a crash between the two leaves a marker for nothing, never a picture nobody can sweep.
  await writeFile(`${file}${PENDING}`, "", { flag: "wx" });
  await writeFile(file, bytes, { flag: "wx" });
  await sweepImages(root, now).catch(() => {});
  return { image, bytes: bytes.length };
}

/** Whether the stored image is there, for a request that is about to name it. */
export async function requireImage(root: string, name: string): Promise<void> {
  const file = await imageFile(root, name);
  if (!(await exists(file))) throw new ImageError("That image is no longer there. Add it again.");
}

/** The image went out in a request: it is kept, and is no longer a candidate for sweeping. */
export async function claimImage(root: string, name: string): Promise<void> {
  await rm(`${await imageFile(root, name)}${PENDING}`, { force: true });
}

/** Removes a stored image that was not used (a failed or cancelled start). A claimed one is left alone. */
export async function discardImage(root: string, name: string): Promise<void> {
  const file = await imageFile(root, name);
  if (!(await exists(`${file}${PENDING}`))) return;
  await rm(file, { force: true });
  await rm(`${file}${PENDING}`, { force: true });
}

/** Removes the images that were uploaded more than a day ago and never used. */
export async function sweepImages(root: string, now: number): Promise<number> {
  let names: string[];
  try {
    names = await readdir(await briefsFolder(root));
  } catch {
    return 0;
  }
  let removed = 0;
  for (const marker of names) {
    if (!marker.endsWith(PENDING)) continue;
    const name = marker.slice(0, -PENDING.length);
    const found = NAME.exec(name);
    if (!found || now - Number(found[1]) < UNUSED_MS) continue;
    await discardImage(root, name).catch(() => {});
    removed++;
  }
  return removed;
}
