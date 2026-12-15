import { type Day, localToday } from "./analysis/dates.js";
import { generateDemoExport } from "./demo/generate.js";
import { ExportStore } from "./flo/load.js";
import { parseFloExport } from "./flo/parse.js";
import type { FloData } from "./flo/types.js";

export interface Loaded {
  data: FloData;
  kind: "export" | "demo";
  file: string | null;
  sizeBytes: number | null;
  modified: string | null;
}

/** Where cycle data comes from: the person's export file, or synthetic demo data. */
export interface DataSource {
  load(): Promise<Loaded>;
  /** "Today" for this source; overridable so tests and demos are reproducible. */
  today(): Day;
}

export class ExportSource implements DataSource {
  private readonly store: ExportStore;

  constructor(
    path: string,
    private readonly fixedToday?: Day,
    password?: string,
  ) {
    this.store = new ExportStore(path, password);
  }

  async load(): Promise<Loaded> {
    const loaded = await this.store.load();
    return {
      data: loaded.data,
      kind: "export",
      file: loaded.file,
      sizeBytes: loaded.bytes,
      modified: loaded.modified,
    };
  }

  today(): Day {
    return this.fixedToday ?? localToday();
  }
}

export class DemoSource implements DataSource {
  private cached: { day: Day; data: FloData } | null = null;

  constructor(private readonly fixedToday?: Day) {}

  async load(): Promise<Loaded> {
    const day = this.today();
    if (this.cached?.day !== day) {
      this.cached = { day, data: parseFloExport(generateDemoExport(day)) };
    }
    return { data: this.cached.data, kind: "demo", file: null, sizeBytes: null, modified: null };
  }

  today(): Day {
    return this.fixedToday ?? localToday();
  }
}
