#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { extname, join, relative, resolve, sep } from 'node:path';

const root = resolve(process.argv[2] ?? process.cwd());
const candidate = process.env.SECURITY_CANDIDATE_SHA;
const allow = new Set((process.env.SECURITY_PUBLIC_ALLOWLIST ?? '').split(',').map(x => x.trim()).filter(Boolean));
const fail = message => { console.error(`FAIL: ${message}`); process.exitCode = 1; };
function parsePrivateMarkers(raw) {
  const input = raw ?? '';
  const normalizedInput = input.trim();
  if (normalizedInput.startsWith('[') || normalizedInput.startsWith('{')) {
    let parsed;
    try { parsed = JSON.parse(normalizedInput); }
    catch {
      fail('SECURITY_PRIVATE_MARKERS must be a JSON array of unique non-empty strings or a legacy comma-separated list.');
      return [];
    }
    if (!Array.isArray(parsed)) {
      fail('SECURITY_PRIVATE_MARKERS must be a JSON array of unique non-empty strings or a legacy comma-separated list.');
      return [];
    }
    const markers = parsed.map(value => typeof value === 'string' ? value.trim() : '');
    if (markers.length === 0 || markers.some((value, index) => typeof parsed[index] !== 'string' || value.length === 0) || new Set(markers).size !== markers.length) {
      fail('SECURITY_PRIVATE_MARKERS must be a JSON array of unique non-empty strings or a legacy comma-separated list.');
      return [];
    }
    return markers;
  }
  return input.split(',').map(value => value.trim()).filter(Boolean);
}
const privateMarkers = parsePrivateMarkers(process.env.SECURITY_PRIVATE_MARKERS);
const prohibited = [
  { id: 'secret-assignment', re: /(?:api[_-]?key|secret|password|token)\s*[:=]\s*["'](?=(?:[^"']*\d){4})[A-Za-z0-9_\-/+=]{24,}["']/i },
  { id: 'private-content-placeholder', re: new RegExp(['PRIVATE' + '-PARTNER-SECRET', 'SYNTHETIC' + '-PRIVATE-CODE', 'partner-source' + '\\.xlsx', 'internal' + '-only'].join('|'), 'i') },
  { id: 'unpublished-hsk-level', re: /\bHSK\s*[-_]?\s*[5-9]\b/i },
  { id: 'private-assessment-answer-field', re: /"(?:correct_choice_id|correctChoiceId|answer_key)"\s*:/i },
];
if (!candidate || !/^[0-9a-f]{40}$/.test(candidate)) fail('SECURITY_CANDIDATE_SHA must be an exact 40-character commit SHA.');
if (privateMarkers.length === 0) fail('SECURITY_PRIVATE_MARKERS must include owner-approved prohibited values; an empty list cannot establish the commercial-data boundary.');

function git(...args) { return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).trimEnd(); }
function inside(path) { const rel = relative(root, path); return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..'); }
async function filesBelow(dir) {
  const found = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...await filesBelow(path));
    else if (entry.isFile()) found.push(path);
    else if (entry.isSymbolicLink()) throw new Error(`symbolic link in generated artifact: ${relative(root, path)}`);
  }
  return found;
}

try {
  const head = git('rev-parse', 'HEAD');
  if (candidate) {
    try { git('cat-file', '-e', `${candidate}^{commit}`); }
    catch { fail(`candidate commit ${candidate} is unavailable.`); }
    if (head !== candidate) fail(`HEAD ${head} does not equal exact candidate ${candidate}.`);
  }
  if (git('status', '--porcelain').length) fail('working tree is dirty; exact-candidate scan requires a clean checkout.');
  const allowPaths = [...allow];
  if (allowPaths.length === 0) fail('SECURITY_PUBLIC_ALLOWLIST must name at least one approved public-data manifest/path.');
  for (const item of allowPaths) {
    const path = resolve(root, item);
    if (!inside(path)) fail(`allowlist path escapes repository: ${item}`);
    try {
      const info = await lstat(path);
      if (info.isSymbolicLink()) fail(`allowlist path is a symbolic link: ${item}`);
    } catch { fail(`allowlist path missing: ${item}`); }
  }
  const tracked = git('ls-tree', '-r', '--name-only', '-z', candidate).split('\0').filter(Boolean);
  if (!tracked.length) fail('candidate Git tree is empty or unreadable.');
  const trackedSet = new Set(tracked);
  for (const item of allowPaths) {
    const normalized = item.replace(/\\/g, '/').replace(/\/$/, '');
    if (!trackedSet.has(normalized) && !tracked.some(path => path.startsWith(`${normalized}/`))) fail(`allowlist entry is not present in exact candidate tree: ${item}`);
  }
  const history = git('rev-list', '--objects', candidate).split('\n').filter(Boolean);
  if (!history.length) fail('git history is empty or unreadable.');
  const historicalPaths = git('log', '--format=', '--name-only', '-z', candidate).split('\0').filter(Boolean);
  if (!historicalPaths.length) fail('candidate history has no readable changed-path inventory.');
  for (const path of historicalPaths) {
    for (let i = 0; i < privateMarkers.length; i++) if (path.includes(privateMarkers[i])) fail(`history path: private-marker-${i + 1}`);
  }
  const textExtensions = new Set([
    '.html', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.json', '.jsonl', '.ndjson', '.map', '.css', '.txt',
    '.xml', '.svg', '.webmanifest', '.md', '.yaml', '.yml', '.sql', '.csv', '.tsv', '.ini', '.toml',
    '.properties', '.conf', '.log', '.py', '.sh',
  ]);
  const textBasenames = new Set(['.env', '.gitignore', '.gitattributes', '.editorconfig', 'dockerfile', 'makefile', 'license', 'notice']);
  function isTextPath(path) {
    const name = path.split(/[\\/]/).at(-1)?.toLowerCase() ?? '';
    return textExtensions.has(extname(name).toLowerCase()) || textBasenames.has(name) || name.startsWith('.env.');
  }
  const historyBlobIds = new Map();
  for (const entry of history) {
    const split = entry.indexOf(' ');
    if (split < 0) continue;
    const oid = entry.slice(0, split);
    const path = entry.slice(split + 1);
    if (isTextPath(path)) historyBlobIds.set(oid, path);
  }
  if (!historyBlobIds.size) fail('candidate history has no readable text blobs.');
  let historyScanned = 0;
  const historyIds = [...historyBlobIds.keys()];
  for (let batchStart = 0; batchStart < historyIds.length; batchStart += 64) {
    const batchIds = historyIds.slice(batchStart, batchStart + 64);
    const batch = spawnSync('git', ['cat-file', '--batch'], {
      cwd: root,
      input: batchIds.join('\n') + '\n',
      encoding: null,
      maxBuffer: 256 * 1024 * 1024,
    });
    if (batch.status !== 0) fail(`history blob scan failed: ${String(batch.stderr ?? '').slice(0, 300)}`);
    let offset = 0;
    const historyBytes = batch.stdout ?? Buffer.alloc(0);
    while (offset < historyBytes.length) {
      const lineEnd = historyBytes.indexOf(10, offset);
      if (lineEnd < 0) { fail('truncated history blob header.'); break; }
      const header = historyBytes.subarray(offset, lineEnd).toString('utf8').split(' ');
      if (header.length !== 3 || header[1] !== 'blob' || !/^\d+$/.test(header[2])) { fail('invalid history blob header.'); break; }
      const size = Number(header[2]);
      const start = lineEnd + 1;
      const end = start + size;
      if (end >= historyBytes.length) { fail('truncated history blob content.'); break; }
      const oid = header[0];
      const path = historyBlobIds.get(oid) ?? '(unknown-history-path)';
      const content = historyBytes.subarray(start, end).toString('utf8');
      historyScanned++;
      const matches = [];
      for (const rule of prohibited) if (rule.re.test(content)) matches.push(rule.id);
      for (let i = 0; i < privateMarkers.length; i++) if (content.includes(privateMarkers[i])) matches.push(`private-marker-${i + 1}`);
      if (matches.length) fail(`history ${path}: ${[...new Set(matches)].join(', ')}`);
      offset = end + 1;
    }
  }
  if (!historyScanned) fail('no text blobs were scanned from candidate history.');
  const rootNames = (process.env.SECURITY_ARTIFACT_ROOTS ?? 'dist,build').split(',').map(x => x.trim()).filter(Boolean);
  if (!rootNames.length) throw new Error('artifact roots must be specified');
  const artifactRoots = [...new Set(rootNames.map(x => resolve(root, x)))];
  const paths = new Set(tracked.map(x => resolve(root, x)));
  let artifactFiles = 0;
  for (const dir of artifactRoots) {
    if (!inside(dir) || dir === root) throw new Error('artifact root escapes repository');
    let info;
    try { info = await lstat(dir); }
    catch (error) { if (error?.code === 'ENOENT') continue; throw error; }
    if (info.isSymbolicLink()) throw new Error('generated artifact root is a symbolic link');
    if (!info.isDirectory()) throw new Error('unsafe artifact root');
    for (let parent = dir; parent !== root; parent = resolve(parent, '..')) {
      if ((await lstat(parent)).isSymbolicLink()) throw new Error('symlink in artifact root');
    }
    if (tracked.some(p => resolve(root, p) === dir || resolve(root, p).startsWith(dir + sep)))
      throw new Error('artifact root contains tracked files');
    for (const f of await filesBelow(dir)) {
      if (!paths.has(f)) { paths.add(f); artifactFiles++; }
    }
  }
  let scanned = 0;
  const scopedPaths = [...paths].filter(path => {
    const rel = relative(root, path).split(sep).join('/');
    return allowPaths.some(prefix => rel === prefix || rel.startsWith(`${prefix.replace(/\/$/, '')}/`)) || artifactRoots.some(dir => path === dir || path.startsWith(`${dir}${sep}`));
  });
  if (scopedPaths.length === 0) fail('allowlist matched no tracked source or artifact files.');
  if (artifactFiles === 0) fail('no generated dist/ or build/ artifact was found; publication gate cannot pass without a build artifact.');
  for (const path of scopedPaths) {
    if (!inside(path)) { fail(`path escaped repository: ${path}`); continue; }
    try { if ((await lstat(path)).isSymbolicLink()) { fail(`symbolic link cannot be scanned safely: ${relative(root, path)}`); continue; } }
    catch { fail(`scoped path is missing: ${relative(root, path)}`); continue; }
    if (!isTextPath(path)) continue;
    const rel = relative(root, path).split(sep).join('/');
    let content;
    for (let i = 0; i < privateMarkers.length; i++) if (rel.includes(privateMarkers[i])) fail(`${rel}: private-marker-${i + 1} in path`);
    if (tracked.includes(rel)) {
      try { content = git('show', `${candidate}:${rel}`); } catch { fail(`could not read candidate blob: ${rel}`); continue; }
    } else {
      try { content = await readFile(path, 'utf8'); } catch { fail(`could not read text artifact: ${rel}`); continue; }
    }
    scanned++;
    const matches = [];
    for (const rule of prohibited) if (rule.re.test(content)) matches.push(rule.id);
    for (let i = 0; i < privateMarkers.length; i++) if (content.includes(privateMarkers[i])) matches.push(`private-marker-${i + 1}`);
    if (matches.length) fail(`${rel}: ${[...new Set(matches)].join(', ')}`);
  }
  if (scanned === 0) fail('no text files were scanned.');
  console.log(JSON.stringify({ candidate: candidate ?? null, currentHead: head, trackedPaths: tracked.length, historyObjects: history.length, historyTextBlobsScanned: historyScanned, artifactFiles, scannedTextFiles: scanned, allowlistEntries: allowPaths.length, privateMarkers: privateMarkers.length, result: process.exitCode ? 'FAIL' : 'PASS' }, null, 2));
} catch (error) {
  fail(`scan could not complete: ${error instanceof Error ? error.message : String(error)}`);
}
