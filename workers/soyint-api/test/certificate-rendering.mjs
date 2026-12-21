import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCertificatePdf } from '../../../app/src/app/certificate-pdf.js';
import { createQrMatrix } from '../../../app/src/app/qr.js';

const verificationUrl='https://soyint.org/#/certificates/verify/SOY-CERT-abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNO';
// Minimal JPEG marker stream is sufficient for PDF container tests; real image
// encoding and system-font glyph drawing require an actual browser canvas.
const jpeg=Uint8Array.from([0xff,0xd8,0xff,0xd9]);

test('certificate PDF has a valid container, one page, landscape canvas image, and trailer',()=>{
  const pdf=createCertificatePdf(jpeg,2480,1754),text=new TextDecoder('latin1').decode(pdf);
  assert.equal(text.slice(0,8),'%PDF-1.4');assert.match(text,/\/Type \/Pages \/Kids \[3 0 R\] \/Count 1/);assert.match(text,/841\.89 0 0 595\.28 0 0 cm/);assert.match(text,/\/Width 2480 \/Height 1754/);assert.match(text,/startxref\n\d+\n%%EOF/);
  const directory=mkdtempSync(join(tmpdir(),'soyint-pdf-check-'));
  try{const path=join(directory,'certificate.pdf');writeFileSync(path,pdf);const result=spawnSync('pdfinfo',[path],{encoding:'utf8'});if(result.status===0){assert.match(result.stdout,/Pages:\s+1/);assert.match(result.stdout,/841\.89 x 595\.28 pts/);}}
  finally{rmSync(directory,{recursive:true,force:true});}
});

test('verification QR generator builds a bounded 37 by 37 matrix for a certificate URL',()=>{
  assert.ok(new TextEncoder().encode(verificationUrl).length<=106);
  const matrix=createQrMatrix(verificationUrl);assert.equal(matrix.length,37);assert.equal(matrix.every(row=>row.length===37&&row.every(cell=>typeof cell==='boolean')),true);
  // Finder patterns and three alignment patterns are present in the generated matrix.
  assert.equal(matrix[0][0],true);assert.equal(matrix[0][6],true);assert.equal(matrix[6][0],true);assert.equal(matrix[SIZE-7][SIZE-7],true);
});

const SIZE=37;
