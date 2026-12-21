import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
const scanner=resolve('tools/security/publication-scan.mjs');
test('protected scan rejects markers in history and built artifacts',()=>{
  const root=mkdtempSync(join(tmpdir(),'synthetic-scan-'));
  const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
  try {
    git('init','-q'); writeFileSync(join(root,'.git','info','exclude'),'dist/\n'); git('config','user.name','Synthetic Test'); git('config','user.email','synthetic@users.noreply.github.com');
    mkdirSync(join(root,'src')); writeFileSync(join(root,'src','index.js'),'export const example = 1;\n');
    git('add','.'); git('commit','-qm','Initial synthetic source');
    const marker='synthetic-protected-marker';
    const scan=()=>spawnSync(process.execPath,[scanner,root],{encoding:'utf8',env:{...process.env,
      SECURITY_CANDIDATE_SHA:git('rev-parse','HEAD'),SECURITY_PUBLIC_ALLOWLIST:'src',
      SECURITY_ARTIFACT_ROOTS:'dist',SECURITY_PRIVATE_MARKERS:JSON.stringify([marker])}});
    mkdirSync(join(root,'dist')); writeFileSync(join(root,'dist','bundle.js'),'export const x = 1;');
    const clean=scan(); assert.equal(clean.status,0,clean.stderr);
    writeFileSync(join(root,'dist','bundle.js'),marker); assert.notEqual(scan().status,0);
    writeFileSync(join(root,'dist','bundle.js'),'export const x = 1;');
    writeFileSync(join(root,'src','index.js'),marker); git('add','.'); git('commit','-qm','Synthetic historical marker');
    writeFileSync(join(root,'src','index.js'),'export const example = 2;'); git('add','.'); git('commit','-qm','Remove synthetic marker');
    assert.notEqual(scan().status,0);
  } finally { rmSync(root,{recursive:true,force:true}); }
});
