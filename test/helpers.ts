import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseFloExport } from "../src/flo/parse.js";

export const fixture = (name: string) =>
  fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

export const loadFixture = (name: string) =>
  parseFloExport(JSON.parse(readFileSync(fixture(name), "utf8")));
