import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('../', import.meta.url)));
test('release security workflow requires a full-history secret scan and CodeQL without ignore files', () => {
  const workflow = readFileSync('.github/workflows/core-security.yml', 'utf8');
  assert.match(workflow, /fetch-depth: 0/);
  assert.match(workflow, /gitleaks" git --redact --no-banner --log-opts=--all/);
  assert.match(workflow, /sha256sum -c -/);
  assert.match(workflow, /github\/codeql-action\/analyze@/);
  assert.match(workflow, /verify-codeql-sarif/);
  assert.doesNotMatch(workflow, /continue-on-error:\s*true|GITLEAKS_CONFIG|GITLEAKS_ENABLE_IGNORE/);
  const files = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n');
  assert.equal(files.some(f => /(^|\/)\.gitleaksignore$/.test(f)), false);
  assert.equal(existsSync('.gitleaksignore'), false);
});
