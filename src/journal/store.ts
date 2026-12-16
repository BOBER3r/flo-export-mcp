import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { emptyJournal, type Journal, JournalError, parseJournal } from "./journal.js";

/** Where journals live unless configured: a private folder in the home directory. */
export const defaultJournalPath = (file = "journal.json") =>
  join(homedir(), ".flo-export-mcp", file);

/**
 * Reads and writes a journal file. Writes go through a temporary file and a
 * rename, one at a time, so a crash can't leave half a journal. With no path
 * the journal lives in memory only (demo mode).
 */
export class JournalStore {
  private memory: Journal | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(readonly path: string | null) {}

  async read(): Promise<Journal> {
    if (this.path === null) return structuredClone(this.memory ?? emptyJournal());
    let text: string;
    try {
      text = await readFile(this.path, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyJournal();
      throw new JournalError(`Can't read the journal at ${this.path}: ${(error as Error).message}`);
    }
    try {
      return parseJournal(JSON.parse(text));
    } catch (error) {
      throw new JournalError(
        `The journal at ${this.path} is damaged (${(error as Error).message}). ` +
          "Move it aside to start a new one; nothing else is affected.",
      );
    }
  }

  /** Runs `change` on the current journal and saves the result, one change at a time. */
  update<T>(change: (journal: Journal) => T): Promise<T> {
    const run = async () => {
      const journal = await this.read();
      const result = change(journal);
      await this.write(journal);
      return result;
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async write(journal: Journal) {
    if (this.path === null) {
      this.memory = structuredClone(journal);
      return;
    }
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
    const tmp = `${this.path}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify(journal, null, 2)}\n`, { mode: 0o600 });
    await rename(tmp, this.path);
  }
}
