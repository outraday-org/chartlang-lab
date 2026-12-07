import { createHash } from "node:crypto";
import { mkdir, mkdtemp, open, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { constants } from "node:fs";
import { canonicalJson, DailyDataError, fail } from "../src/daily-data.ts";

export const digest = value => createHash("sha256").update(canonicalJson(value)).digest("hex");
export const textDigest = value => createHash("sha256").update(value).digest("hex");
const MAX_RECORD_BYTES = 192 * 1024 * 1024;

export async function boundedJson(path, limit, { optional = false, signal } = {}) {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
    .catch(error => optional && error.code === "ENOENT" ? null : Promise.reject(error));
  if (!file) return null;
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > limit) fail("input-size-or-type");
    const buffer = Buffer.alloc(stat.size + 1);
    let total = 0;
    while (total < buffer.length) {
      signal?.throwIfAborted();
      const { bytesRead } = await file.read(buffer, total, buffer.length - total, total);
      if (!bytesRead) break;
      total += bytesRead;
    }
    if (total !== stat.size) fail("input-changed-during-read");
    try { return JSON.parse(buffer.toString("utf8", 0, total)); }
    catch { fail("invalid-json"); }
  } finally { await file.close(); }
}

export async function readRecord(root, id) {
  if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id)) fail("invalid-record-id");
  const record = await boundedJson(join(root, id, "record.json"), MAX_RECORD_BYTES);
  if (!record || record.id !== id || digest(record.payload) !== id) fail("record-digest-mismatch");
  return record;
}

export async function storeRecord(root, payload, { beforeFinalize } = {}) {
  const id = digest(payload);
  const record = { id, payload };
  const serialized = canonicalJson(record);
  if (Buffer.byteLength(serialized) > MAX_RECORD_BYTES) fail("record-size-limit");
  await mkdir(root, { recursive: true, mode: 0o700 });
  const temp = await mkdtemp(join(root, ".staging-"));
  try {
    await writeFile(join(temp, "record.json"), serialized, { mode: 0o600, flag: "wx" });
    await beforeFinalize?.(id);
    try { await rename(temp, join(root, id)); }
    catch (error) {
      if (!["EEXIST", "ENOTEMPTY"].includes(error.code)) throw error;
      await readRecord(root, id);
    }
    return record;
  } finally { await rm(temp, { recursive: true, force: true }); }
}

export function publicError(error) {
  return error instanceof DailyDataError ? error.message : "local-operation-failed";
}
