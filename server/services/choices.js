// What each person allows, kept in <CONFIG_DIR>/choices.json:
//   together: others may pick me in "Watch together". Off until they say yes.
//   episodes: tell me about new episodes of what I watch. On, for people who
//             turned notifications on; they can switch it off.
import { jsonStore } from '../lib/store.js';

const DEFAULTS = { together: false, episodes: true };
const store = jsonStore('choices.json', (s) => { s.people = Object.assign(Object.create(null), s.people); });
const keyOf = (who) => String(who || '').trim().toLowerCase();

export const get = (who) => ({ ...DEFAULTS, ...(keyOf(who) ? store.data().people[keyOf(who)] : null) });
export function set(who, name, on) {
  if (!keyOf(who)) throw new Error('Sign in first');
  if (!(name in DEFAULTS)) throw new Error('unknown choice');
  const people = store.data().people;
  people[keyOf(who)] = { ...people[keyOf(who)], [name]: !!on };
  store.save();
  return get(who);
}
// A new account with the same name starts from nothing.
export function forget(who) { const p = store.data().people; if (p[keyOf(who)]) { delete p[keyOf(who)]; store.save(); } }
export default { get, set, forget };
