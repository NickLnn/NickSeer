// topics.js — what a question is ABOUT ("World War 2", "chefs", "Christmas"),
// read from the person's own words. An AI may drop a subject or turn "vampire
// movies" into plain horror; this does not. A subject is a must: finder.js shows
// only titles TMDB itself files under it, or whose title or story names it.
import tmdb from '../services/tmdb.js';
import { cached, TTL_DAY } from '../lib/cache.js';

export const flat = (t) => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// People and TMDB use different words for these. [label, words they use, TMDB's
// names, other TMDB subjects that show it is really about this, genres it can have]
const ALIAS = [
  ['World War II', 'world war (?:2|ii|two)|ww ?(?:2|ii)|(?:second|2nd) world war|δευτερο[υς]? παγκοσμιο[υς]?(?: πολεμο[υς]?)?|β[\'΄’]? παγκοσμιο[υς]?(?: πολεμο[υς]?)?', ['world war ii'], 'nazi|holocaust|hitler|gestapo|normandy|d-day|third reich|pearl harbor|auschwitz|u-boat'],
  ['World War I', 'world war (?:1|i|one)|ww ?(?:1|i)|(?:first|1st) world war|πρωτο[υς]? παγκοσμιο[υς]?(?: πολεμο[υς]?)?', ['world war i'], 'trench|western front'],
  ['Christmas', 'christmas(?:sy|time)?|x-?mas|χριστουγενν\\p{L}*', ['christmas'], 'santa|grinch|scrooge|reindeer|north pole|elves|\\belf\\b'],
  ['Halloween', 'halloween', ['halloween']],
  ['New York', 'new york(?: city)?|nyc', ['new york city']],
  ['True story', '(?:based on )?(?:a |an )?(?:true|real)(?: life)? (?:story|stories|events?)|αληθιν\\p{L}* ιστορι\\p{L}*', ['based on true story']],
  ['Artificial intelligence', 'artificial intelligence|\\ba\\.?i\\.?', ['artificial intelligence (a.i.)']],
  ['Football', 'football|soccer', ['football (soccer)', 'american football']],
  ['Space', '(?:outer )?space|διαστημα\\p{L}*', ['space', 'outer space']],
  ['Marvel', 'marvel|mcu', ['marvel cinematic universe (mcu)']],
  ['Superhero', 'super ?hero(?:es)?', ['superhero']],
  ['Chef', 'chefs?|cooks?|cooking', ['chef', 'cooking']],
  ['Heist', 'heists?|robber(?:y|ies)', ['heist', 'bank robbery']],
  ['Spy', 'sp(?:y|ies)|secret agents?|espionage', ['spy', 'secret agent', 'espionage']],
  ['Desert island', '(?:desert|deserted) island', ['deserted island']],
  ['Middle Ages', 'middle ages|medieval', ['medieval', 'middle ages (476-1453)']],
  ['Time loop', 'time loops?', ['time loop']],
  ['Time travel', 'time travel(?:l?ing|l?ers?)?|travel(?:l?ing)? (?:through|in|back in) time', ['time travel']],
  ['Black and white', 'black[ -]and[ -]white', ['black and white']],
  ['Small town', 'small towns?', ['small town']],
  ['Coming of age', 'coming[ -]of[ -]age', ['coming of age']],
  ['Wild West', '(?:wild|old) west', ['wild west', 'old west']],
  // Nobody files films under "sad"; these are what makes them so.
  ['Sad', 'sad(?:dest)?|tear ?-?jerkers?|heart-?breaking|(?:that |to )?(?:will )?makes? (?:you|me|us) cry|to cry', ['tearjerker', 'grief', 'terminal illness', 'tragic love'], 'terminal|cancer|grief|tragic|dying|loss of', (g) => (g.includes(18) || g.includes(10749)) && ![28, 27, 878, 10759, 10765].some((x) => g.includes(x))],
  ['Prison escape', '(?:escap\\p{L}*|break\\p{L}*) (?:from|out of) (?:a |the )?(?:prison|jail)|prison (?:escape|break)s?', ['prison escape', 'prison break']]
].map(([label, said, names, near, fits]) => ({ label, names, fits, near: near && new RegExp(near), re: new RegExp(`(?<![\\p{L}\\p{N}])(?:${said})(?![\\p{L}\\p{N}])`, 'u') }));

const single = (w) => (/(?:ss|us|is)$/.test(w) ? w : w.replace(/ies$/, 'y').replace(/(ch|sh|x|z|ss)es$/, '$1').replace(/(?<=\p{L}{2})s$/u, ''));
const forms = (w) => [...new Set([w, single(w), ...(w.endsWith('ies') ? [w.replace(/s$/, '')] : []), `${single(w)}s`])];
const escape = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const textRe = (w) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${forms(w).map(escape).join('|')})(?![\\p{L}\\p{N}])`, 'u');

// TMDB's own subjects with exactly this name. Never "the first result": for
// "world war 2" that was "world war two in britain".
const named = (name) => cached(`topic:kw:${name}`, 30 * TTL_DAY, async () => {
  const same = (x) => { const n = flat(x.name); return n === name || n.startsWith(name + ' (') || n.startsWith(name + ', '); };
  return ((await tmdb.search(name, 'keyword')).results || []).filter(same).map((x) => x.id);
});
async function idsOf(names) {
  const l = await Promise.all(names.map((n) => named(n).catch((e) => { console.warn('[topics]', String(e.message).slice(0, 100)); return []; })));
  return [...new Set(l.flat())];
}

// An actor or director with exactly this name, known for something.
export const personOf = (name) => cached(`topic:who:${name}`, 7 * TTL_DAY, async () => ((await tmdb.search(name, 'person')).results || []).find((x) => flat(x.name) === name && (x.popularity ?? 1) >= 0.5 && (x.known_for?.length ?? 1))?.name || '').catch(() => '');

// One subject: { label, ids, re }. "chef or cooking" is met by either.
export async function topicOf(word) {
  const parts = flat(word).split(/\s+or\s+/).map((p) => p.trim()).filter(Boolean);
  const l = await Promise.all(parts.map(async (p) => {
    const a = ALIAS.find((x) => x.re.exec(p)?.[0].length === p.length);
    return a ? { ids: await idsOf(a.names), re: a.re, near: a.near, fits: a.fits } : { ids: await idsOf(forms(p)), re: textRe(p) };
  }));
  return { label: labelOf(word), fits: (g) => l.some((x) => !x.fits || x.fits(g)), ids: [...new Set(l.flatMap((x) => x.ids))], re: { test: (t) => l.some((x) => x.re.test(t)) }, near: { test: (t) => l.some((x) => x.re.test(t) || x.near?.test(t)) } };
}
export const labelOf = (word) => { const w = flat(word).trim(), a = ALIAS.find((x) => x.re.exec(w)?.[0].length === w.length); return a ? a.label : String(word).charAt(0).toUpperCase() + String(word).slice(1); };
// Is this title about it? keys: TMDB's subjects of the title, when known.
export const isAbout = (t, x) => t.fits(x.genre_ids || []) && ((x.keywords || []).some((id) => t.ids.includes(id)) || t.re.test(flat(`${x.title || x.name || ''} . ${x.overview || ''}`)));
// Cast Away has a Christmas in it; it is no Christmas film. The subject is the point
// when the title or story names it, or when TMDB files it under more of the same.
export const isCentral = (t, x) => (t.re.test(flat(`${x.title || x.name || ''} . ${x.tagline || ''} . ${x.overview || ''}`)) ? 1
  : /\bwar\b/i.test(t.label) && (x.genre_ids || []).includes(10752) ? 1
  : (x.keywords || []).some((id, i) => !t.ids.includes(id) && t.near.test(flat(x.subjects?.[i] || ''))) ? 0.7 : 0);

// ---------------------------------------------------------------------------
// Reading the question
// ---------------------------------------------------------------------------
// Words that are never a subject: small talk, moods, the wish itself.
const TALK = new Set(`a an the and to of that which who whom whose what why how enjoy enjoys prefer spend friends friend is are was were be been being am do does did done can could would should will i me my mine we us our you your he she it its they them his her their this these those there here
some something anything any all every one ones thing things stuff kind type sort like similar want wants wanted need needs looking find show me give tell suggest recommend watch watching watched see seen please thanks hello hi feel feeling mood
good great best better nice cool amazing awesome excellent brilliant perfect decent bad worst new newer newest latest recent recently old older oldest classic modern top rated highest popular famous underrated hidden gem gems favorite favourite
funny scary sad happy silly cozy cosy moody gloomy dark light lighter lighthearted smart clever beautiful epic weird strange relaxing easy emotional exciting intense slow fast deep serious heavy fun entertaining interesting inspiring touching heartwarming feel-good uplifting bored boring gripping cute wild crazy big small little real really very too so much many more most less least lot lots few just only also even maybe perhaps
short long quick length hour hours minute minutes min mins hr hrs under over up time tonight today tomorrow now later evening night day weekend sunday saturday friday already have has had having haven hasn dont don didn not no never ever yet before again own library plex netflix hbo disney amazon apple
people person man men woman women guy guys boy girl someone somebody somewhere actor actress director role plays play playing played starring stars star character characters story stories plot make makes made making cry cries laugh laughs think get gets getting go goes going take takes happens happen life about where when while then than from at by as if but because each other set based during between around title name called other else different same kids kid children family everyone alone together whatever surprise random english language subtitles original`.split(/\s+/));
const LEAD = new Set('about involving featuring set during based in on with where around'.split(' '));
const NOUN = /^(?:movies?|films?|series|shows?|flicks?|tv|sitcoms?|miniseries)$/;

// The subjects someone typed. genres: name -> pattern (ask.js). skip: names of
// people and titles, already understood.
// sure: they plainly asked for it ("shark movies", "about sharks").
// people: actors and directors. left: words nobody understood.
export async function read(q, { genres = {}, known = [], skip = [] } = {}) {
  const used = [];
  let t = ` ${flat(q)} `;
  for (const n of skip) for (const w of flat(n).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1)) t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escape(w)}(?![\\p{L}\\p{N}])`, 'gu'), ' , ');
  const people = [];
  for (const [m] of t.matchAll(/\bwill [a-z]{3,}/g)) { const who = await personOf(m); if (who) { people.push(who); used.push({ said: m }); t = t.replace(m, ' , '); } }   // Will Smith
  // Not wanted: not a subject.
  t = t.replace(/\b(?:no|not|without|except|nothing|avoid)\s+(?:(?:a|an|any|too|about|with|the)\s+)*[\p{L}\p{N}-]+/gu, ' , ');
  for (const a of ALIAS) t = t.replace(new RegExp(a.re.source, 'gu'), (m) => { used.push({ label: a.label, said: m.trim() }); return ` §${used.length - 1} `; });
  t = t.replace(/\b(?:under|less than|shorter than|max|up to|over|longer than|more than|at least)\s+[\w.,]+\s*(?:hours?|hrs?|h|minutes?|mins?|m)\b/g, ' , ').replace(/\b(?:19|20)?\d0'?s\b|\b(?:19|20)\d\d\b/g, ' , ')
    .replace(/\bwith (?:my|our|the) (?!same|best)[\p{L}]+/gu, ' , ')          // company, not a subject
    .replace(/\b(?:looking|searching|search|hoping|mood|wish|ask|asking) for\b/g, ' ')
    // "for a rainy night", "for grandma": when or who, not what.
    .replace(/\bfor\b(?:(?!§|\b(?:about|with|that|under|set|from|where|in|on)\b|[,.!?;]).)*/g, ' , ');
  const words = t.match(/§\d+|[\p{L}\p{N}][\p{L}\p{N}'’-]*|[,.!?;:]/gu) || [];
  const runs = []; let run = null, lead = false, or = false;
  const end = () => { if (run) runs.push(run); run = null; };
  for (const w of words) {
    if (NOUN.test(w)) { if (run) run.sure = true; end(); lead = or = false; continue; }
    if (/^[,.!?;:]$/.test(w)) { end(); lead = or = false; continue; }
    if (w === 'or') { end(); or = runs.length > 0; continue; }
    if (LEAD.has(w)) { end(); lead = true; or = false; continue; }
    if (TALK.has(w) || (w.length < 3 && w[0] !== '§')) { end(); if (w !== 'a' && w !== 'the') or = false; continue; }
    run ||= { words: [], sure: lead, or }; or = false; run.words.push(w);
  }
  end();
  const all = runs.reduce((n, r) => n + r.words.length, 0);
  if (runs.length === 1 && all <= 3) runs[0].sure = true;          // "dinosaurs"

  const genre = (w) => known.includes(w) || Object.values(genres).some((r) => new RegExp(`^(?:${r})$`).test(w));
  // The longest piece TMDB knows, then what is left on both sides of it.
  const split = async (l) => {
    if (!l.length) return [];
    for (let n = Math.min(3, l.length); n; n--) for (let i = 0; i + n <= l.length; i++) {
      const p = l.slice(i, i + n), text = p.join(' ');
      let hit = null;
      if (n === 1 && text[0] === '§') hit = { word: used[text.slice(1)].label, said: used[text.slice(1)].said, known: true };
      else if (text.includes('§')) continue;
      else if (n === 1 && genre(text)) hit = { genre: true, said: text };
      else if ((await idsOf(forms(text))).length) hit = { word: text, said: text };
      else if (n > 1) { const who = await personOf(text); if (who) hit = { person: who, said: text }; }
      if (hit) return [...await split(l.slice(0, i)), hit, ...await split(l.slice(i + n))];
    }
    return [{ left: l.join(' '), said: l.join(' ') }];
  };
  const out = { sure: [], maybe: [], left: [], said: people.map(flat), people };
  for (const r of runs) for (const h of await split(r.words)) {
    if (h.genre) { r.or = false; continue; }
    if (h.left) { out.left.push({ text: h.left, sure: r.sure }); continue; }
    out.said.push(h.said);
    if (h.person) { out.people.push(h.person); r.or = false; continue; }
    const to = r.sure || h.known ? out.sure : out.maybe;
    if (r.or && to.length) { if (!to[to.length - 1].split(' or ').includes(h.word)) to[to.length - 1] += ` or ${h.word}`; r.or = false; } else if (!to.includes(h.word)) to.push(h.word);
  }
  return out;
}

export default { read, personOf, topicOf, labelOf, isAbout, isCentral, flat };
