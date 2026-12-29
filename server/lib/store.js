// One small JSON file in CONFIG_DIR: written in full to a side file and then
// swapped in, so a crash never leaves half a file. A file that cannot be read is
// set aside as .bad, not overwritten.
import fs from 'fs';
import path from 'path';
import { CONFIG_DIR } from '../config.js';

export function jsonStore(name, fill) {
  const file = path.join(CONFIG_DIR, name);
  let state = null;
  const data = () => {
    if (state) return state;
    try { state = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (e) {
      if (e.code !== 'ENOENT') { console.warn(`[store] could not read ${name}:`, e.message); try { fs.renameSync(file, file + '.bad'); } catch { /* keep going */ } }
      state = {};
    }
    if (!state || typeof state !== 'object' || Array.isArray(state)) state = {};
    fill(state);
    return state;
  };
  const save = () => {
    try {
      if (!fs.existsSync(CONFIG_DIR)) fs.mkdirSync(CONFIG_DIR, { recursive: true });
      fs.writeFileSync(file + '.tmp', JSON.stringify(state), { mode: 0o600 });
      fs.renameSync(file + '.tmp', file);
    } catch (e) { console.warn(`[store] could not save ${name}:`, e.message); throw new Error('Could not save it'); }
  };
  return { data, save, reset: () => { state = null; } };
}
export default jsonStore;
