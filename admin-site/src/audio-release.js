import { PRIVATE_PINS } from './release-private-data.js';
// The server independently checks the pinned batch, session, CSRF and object hashes.
export const BATCH_SHA = PRIVATE_PINS[27];
export const RECEIPT_SHA = PRIVATE_PINS[28];
const base = '/api/v1/admin/audio/manifests';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const digest = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), x => x.toString(16).padStart(2, '0')).join('');

export function findAudioFile(files, path) {
  if (typeof path !== 'string' || !/^audio\/[A-Za-z0-9_./-]+\.mp3$/.test(path) || path.includes('..')) return null;
  const matches = Array.from(files).filter(file => {
    const name = file.webkitRelativePath || file.name;
    return name === path || name.endsWith('/' + path);
  });
  return matches.length === 1 ? matches[0] : null;
}

export async function runPracticeRelease({ batchText, entries, files, request, progress, sleep = delay }) {
  const common = { batch_json: batchText, batch_sha256: BATCH_SHA, r2_upload_receipt_sha256: RECEIPT_SHA };
  const post = (path, body) => request(path, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
  async function limited(operation) {
    for (;;) {
      const response = await operation();
      if (response.status !== 429) return response;
      progress('Rate limit reached. Waiting 15 minutes before continuing. Keep this tab open.');
      await sleep(901000);
    }
  }
  async function checked(operation, label) {
    const response = await limited(operation);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(label + ' failed (' + response.status + ').');
    return data;
  }
  progress('Checking the pinned batch.');
  const check = await checked(() => post(base + '/practice-batches', { ...common, action: 'dry_run' }), 'Dry run');
  if (!check.ready_to_register) throw new Error('Dry run found a conflict. No registration performed.');
  await checked(() => post(base + '/practice-batches', { ...common, action: 'register', confirmation: 'REGISTER AUDIO MANIFEST ' + BATCH_SHA }), 'Registration');
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    progress('Verifying and repairing metadata ' + (i + 1) + ' of ' + entries.length + '.');
    await checked(() => request(base + '/' + BATCH_SHA + '/assets/' + entry.level + '/' + entry.word_id,
      { method: 'PUT', headers: { 'Content-Type': entry.media_type }, body: files[i] }), 'Metadata repair');
  }
  progress('Publishing the pinned practice batch.');
  await checked(() => post(base + '/practice-batches/' + BATCH_SHA + '/publish',
    { ...common, action: 'publish', confirmation: 'PUBLISH AUDIO MANIFEST ' + BATCH_SHA }), 'Publication');
  progress('Published 20 practice entries. Playback remains subject to the separate release gate.');
}

export function audioReleasePanel(session) {
  if (session?.role !== 'Founder' || !session.csrf_token) return null;
  const panel = document.createElement('section');
  panel.className = 'section-card';
  panel.innerHTML = '<h2>Practice audio release</h2><p>Select the pinned batch JSON and its consolidated audio folder. The operation may wait for the admin rate limit to reset.</p><form><label>Batch JSON <input name="batch" type="file" accept=".json,application/json" required></label><label>Consolidated audio folder <input name="audio" type="file" webkitdirectory multiple required></label><button class="button primary" type="submit">Register, verify and publish practice batch</button><p role="status" aria-live="polite"></p></form>';
  const form = panel.querySelector('form'), status = panel.querySelector('[role=status]'), button = form.querySelector('button');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    button.disabled = true;
    try {
      const batchFile = form.elements.batch.files[0], selected = form.elements.audio.files;
      if (!batchFile || batchFile.size > 1000000) throw new Error('Select the pinned batch JSON.');
      const bytes = await batchFile.arrayBuffer();
      if (await digest(bytes) !== BATCH_SHA) throw new Error('Batch digest does not match the authorized release.');
      const batchText = new TextDecoder('utf-8', { fatal: true }).decode(bytes), batch = JSON.parse(batchText);
      if (!Array.isArray(batch.entries) || batch.entries.length !== 20) throw new Error('Unexpected batch size.');
      const files = [];
      for (const entry of batch.entries) {
        const file = findAudioFile(selected, entry.source_audio_path);
        if (!file || file.size !== entry.byte_length || await digest(await file.arrayBuffer()) !== entry.media_sha256)
          throw new Error('A selected audio file is missing or does not match the pinned batch.');
        files.push(file);
      }
      const request = (path, options) => fetch(path, { ...options, credentials: 'include', cache: 'no-store',
        headers: { ...options.headers, 'X-CSRF-Token': session.csrf_token } });
      await runPracticeRelease({ batchText, entries: batch.entries, files, request, progress: message => { status.textContent = message; } });
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Release stopped.';
      button.disabled = false;
    }
  });
  return panel;
}
