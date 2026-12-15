/**
 * Reads the password-protected archive Flo emails, so nobody has to unzip it
 * by hand. Works in Node and in the browser (no workers, no network): the
 * archive is decrypted in memory and nothing is written to disk.
 */

import {
  configure,
  type Entry,
  ERR_INVALID_PASSWORD,
  type FileEntry,
  TextWriter,
  Uint8ArrayReader,
  ZipReader,
} from "@zip.js/zip.js";

configure({ useWebWorkers: false });

/** Real exports are a few MB; anything this large is not one. */
export const MAX_EXPORT_BYTES = 200 * 1024 * 1024;
const MAX_ENTRIES = 500;

export class ArchiveError extends Error {
  override name = "ArchiveError";
}

/** The archive is encrypted and the password is missing or wrong. */
export class ArchivePasswordError extends ArchiveError {
  override name = "ArchivePasswordError";
  constructor(readonly reason: "needed" | "wrong") {
    super(
      reason === "needed"
        ? "This archive is password-protected. The password is in a separate email from Flo."
        : "That password didn't open the archive. Copy it again from Flo's second email.",
    );
  }
}

/** True when the bytes start like a ZIP file. */
export function looksLikeZip(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 3 || bytes[2] === 5);
}

const isCandidate = (e: Entry): e is FileEntry =>
  !e.directory && /\.(json|txt)$/i.test(e.filename) && !/(^|\/)(__MACOSX|\._)/.test(e.filename);

export interface ArchiveFile {
  /** Name of the file inside the archive. */
  name: string;
  text: string;
}

/**
 * Finds the export in the archive and returns its text. With several
 * candidates it takes the one that looks like a Flo export, else the largest.
 */
export async function readExportFromZip(
  bytes: Uint8Array,
  password?: string,
): Promise<ArchiveFile> {
  const reader = new ZipReader(new Uint8ArrayReader(bytes));
  try {
    let entries: Entry[];
    try {
      entries = await reader.getEntries();
    } catch {
      throw new ArchiveError(
        "That file isn't a ZIP archive Flo could have sent, or it is damaged.",
      );
    }
    if (entries.length > MAX_ENTRIES) {
      throw new ArchiveError("That archive has far more files than a Flo export.");
    }
    const candidates = entries
      .filter(isCandidate)
      .sort(
        (a, b) =>
          Number(/\.json$/i.test(b.filename)) - Number(/\.json$/i.test(a.filename)) ||
          b.uncompressedSize - a.uncompressedSize,
      );
    if (candidates.length === 0) {
      throw new ArchiveError("No .json file in that archive. Is it the one Flo emailed?");
    }
    const pw = password?.trim() || undefined;

    let fallback: ArchiveFile | null = null;
    for (const entry of candidates) {
      if (entry.uncompressedSize > MAX_EXPORT_BYTES) continue;
      if (entry.encrypted && !pw) throw new ArchivePasswordError("needed");
      let text: string;
      try {
        text = await entry.getData(new TextWriter(), { password: pw, checkSignature: true });
      } catch (error) {
        if (error instanceof Error && error.message === ERR_INVALID_PASSWORD) {
          throw new ArchivePasswordError("wrong");
        }
        throw new ArchiveError("The archive opened, but a file inside it is damaged.");
      }
      const file = { name: entry.filename, text };
      const head = text.slice(0, 4096);
      if (head.includes("operationalData") || head.includes("point_events_manual_v2")) return file;
      fallback ??= file;
    }
    if (fallback) return fallback;
    throw new ArchiveError("The files in that archive are larger than any Flo export.");
  } finally {
    await reader.close();
  }
}
