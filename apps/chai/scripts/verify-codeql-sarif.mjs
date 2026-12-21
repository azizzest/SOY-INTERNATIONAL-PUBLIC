import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const root = process.argv[2];
if (!root) throw new Error("Usage: node scripts/verify-codeql-sarif.mjs <sarif-directory>");

const files = (await readdir(root, { withFileTypes: true }))
  .filter((entry) => entry.isFile() && entry.name.endsWith(".sarif"))
  .map((entry) => join(root, entry.name));
if (files.length === 0) throw new Error(`No SARIF results found in ${root}`);

const failures = [];
for (const file of files) {
  const sarif = JSON.parse(await readFile(file, "utf8"));
  for (const run of sarif.runs ?? []) {
    const rules = new Map((run.tool?.driver?.rules ?? []).map((rule) => [rule.id, rule]));
    for (const result of run.results ?? []) {
      const rule = rules.get(result.ruleId);
      const severity = Number(result.properties?.["security-severity"] ?? rule?.properties?.["security-severity"] ?? 0);
      if (result.level === "error" || severity >= 7) {
        failures.push(`${result.ruleId ?? "unknown"}: ${result.message?.text ?? "security finding"} (level=${result.level ?? "unspecified"}, severity=${severity})`);
      }
    }
  }
}
if (failures.length) {
  console.error(failures.join("\n"));
  process.exitCode = 1;
} else {
  console.log(`CodeQL SARIF gate passed (${files.length} SARIF file(s); no error or high/critical security findings).`);
}
