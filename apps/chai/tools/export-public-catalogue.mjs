// Input must be the complete unauthenticated public catalogue response, never a private export.
import { readFile, writeFile } from "node:fs/promises";
import { decodePublicSnapshot } from "../src/features/universities/public-snapshot.mjs";
const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error("Usage: node tools/export-public-catalogue.mjs public-response.json output.json");
const catalog = decodePublicSnapshot({schema_version: 1, catalog: JSON.parse(await readFile(input, "utf8"))});
await writeFile(output, JSON.stringify({schema_version: 1, catalog}) + "\n", {flag:"wx"});
