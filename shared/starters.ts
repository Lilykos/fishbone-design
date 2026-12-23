// What a new design can start from besides words: a template, a screenshot, a web address. The limits and checks live here
// so the panel, the canvas card and the worker agree on them; the worker repeats every check, since a frame's input is untrusted.
import { CHUNK } from "./protocol";
import type { StartKind } from "./kinds";

/** The largest screenshot the composer takes, and the worker stores. */
export const IMAGE_MAX_BYTES = 8 * 1024 * 1024;
/** What the composer offers to pick (the worker also knows GIF, for what comes later). */
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export const URL_MAX = 2000;

export type UrlProblem = "lines" | "long" | "invalid" | "scheme" | "credentials";

/** An http(s) address as one clean line: `url` is the normalised form the agent is given. */
export function checkUrl(text: string): { ok: true; url: string } | { ok: false; problem: UrlProblem } {
  const typed = text.trim();
  // Whitespace and control characters would start another line of the request.
  if (/[\s\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(typed)) return { ok: false, problem: "lines" };
  if (typed.length > URL_MAX) return { ok: false, problem: "long" };
  let parsed: URL;
  try {
    parsed = new URL(typed);
  } catch {
    return { ok: false, problem: "invalid" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return { ok: false, problem: "scheme" };
  if (parsed.username || parsed.password) return { ok: false, problem: "credentials" };
  if (!parsed.hostname) return { ok: false, problem: "invalid" };
  return { ok: true, url: parsed.href };
}

export const URL_PROBLEM_KEY: Record<UrlProblem, string> = {
  lines: "urlProblemLines",
  long: "urlProblemLong",
  invalid: "urlProblemInvalid",
  scheme: "urlProblemScheme",
  credentials: "urlProblemCredentials",
};

/** The built-in starting points: their words are en.ts's `template_<id>` (the name) and `templateText_<id>` (the brief). Text only. */
export const TEMPLATES: ReadonlyArray<{ id: string; kind: StartKind | null }> = [
  { id: "landing", kind: "prototype" },
  { id: "dashboard", kind: "prototype" },
  { id: "onboarding", kind: "prototype" },
  { id: "settings", kind: "wireframe" },
  { id: "pricing", kind: "prototype" },
  { id: "signin", kind: "wireframe" },
  { id: "slides", kind: null },
  { id: "email", kind: null },
];

/** Why a picked or dropped file is not taken, or null when it is. */
export function imageProblem(file: { type: string; size: number }): "type" | "size" | "empty" | null {
  if (!(IMAGE_TYPES as readonly string[]).includes(file.type)) return "type";
  if (file.size === 0) return "empty";
  if (file.size > IMAGE_MAX_BYTES) return "size";
  return null;
}

/** A file's bytes as base64, in pieces so a large one never spreads into one call. */
export async function bytesToBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}

/** Sends an image to the worker in parts (Orca refuses a message over 1 MiB) and returns the upload's id, for the request that uses it. */
export async function uploadParts(file: Blob, send: (name: string, input: Record<string, unknown>) => Promise<any>): Promise<string> {
  const base64 = await bytesToBase64(file);
  const { id } = await send("dc.image.begin", {});
  for (let at = 0; at < base64.length; at += CHUNK) await send("dc.image.part", { id, part: base64.slice(at, at + CHUNK) });
  return id as string;
}

/** Sends a picked image to the worker in parts and returns the stored image's name. */
export async function uploadImage(file: Blob, send: (name: string, input: Record<string, unknown>) => Promise<any>): Promise<string> {
  const id = await uploadParts(file, send);
  return (await send("dc.image.commit", { id })).image as string;
}
