// Throwaway folders for the tests, removed when the test ends (also when it
// fails). They go in the system temp folder, unless NICKSEER_TEST_TMP or the
// git-ignored file test/.tmp-path names another one.
import fs from 'fs';
import os from 'os';
import path from 'path';

function base() {
  let dir = process.env.NICKSEER_TEST_TMP || '';
  if (!dir) { try { dir = fs.readFileSync(path.join(import.meta.dirname, '.tmp-path'), 'utf8').trim(); } catch { /* not set */ } }
  if (!dir) return os.tmpdir();
  try { fs.mkdirSync(dir, { recursive: true }); return dir; } catch { return os.tmpdir(); }
}

export function makeTmp(prefix) {
  const root = base();
  // A sandbox that was killed outright could not tidy up: sweep its folder
  // once it is two days old.
  for (const n of fs.readdirSync(root).filter((x) => x.startsWith(prefix))) {
    const old = path.join(root, n);
    try { if (Date.now() - fs.statSync(old).mtimeMs > 2 * 86400000) fs.rmSync(old, { recursive: true, force: true }); } catch { /* in use */ }
  }
  const dir = fs.mkdtempSync(path.join(root, prefix));
  process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* in use */ } });
  return dir;
}
