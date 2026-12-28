// ask.js — "Ask in your own words" on AI Suggestions.
// The AI gets the question and nothing else: no history, no names, no library.
// It only turns the words into filters; finder.js does the searching. When no AI
// is set up, or it does not answer, plain word rules read what they can.
import { load } from '../config.js';
import { cached, TTL_DAY } from '../lib/cache.js';
import { chat, extractJson } from './ai.js';
import { GENRES, clean, isEmpty } from './finder.js';
import { read, labelOf, personOf, flat } from './topics.js';

const TIMEOUT = 60000;
const PROMPT = `You turn a request for something to watch into search filters. Answer with ONE JSON object and nothing else. Leave out every field the request does not mention.

"media": "movie" or "tv", only if they ask for just one of the two
"genres": only from [${Object.keys(GENRES).join(', ')}]
"without": genres they do not want, same list
"maxMin", "minMin": length in minutes
"from", "to": years (the 90s = 1990 and 1999)
"lang": original language as two letters (Greek = "el", Korean = "ko")
"people": actors or directors they name
"like": titles they want something similar to
"titles": ONLY when they describe one particular film or series whose name they forgot: your best guesses, up to 5, most likely first
"words": up to 3 plain subjects IN ENGLISH it must be about or set in, such as "world war ii", "vampire", "christmas". Never turn a subject into a genre
"library": true if it must already be in their library, false if it must not
"seen": "yes" only if they want to watch something again
"sort": "best" for highest rated, "new" for newest
"ask": one short question, only if the request is far too vague to search

Mood words become genres: funny = comedy, scary = horror, tense = thriller, feel-good = comedy and family.
Example: "a funny movie under two hours that I already have" -> {"media":"movie","genres":["comedy"],"maxMin":120,"library":true}
Example: "that film where a man lives the same day again and again" -> {"titles":["Groundhog Day","Palm Springs","Edge of Tomorrow","Source Code"]}`;

export const tidy = (q) => String(q ?? '').replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim().slice(0, 300);

export async function understand(q) {
  const { ai } = load();
  // Every word is one the rules or TMDB know: no need to wait for a model.
  const base = plain(q), told = recalls(q) ? null : await read(wish(q), { genres: WORDS, known: Object.keys(LANGS) }).catch(() => null);
  const clear = told && !told.left.length && !told.maybe.length && (told.sure.length > 0 || told.people.length > 0) && !(/\d/.test(told.said.reduce((t, w) => t.replace(w, ' '), flat(q))) && !base.from && !base.to && !base.maxMin && !base.minMin);
  if (clear || covered(q)) return { spec: await withSubjects(base, q, told), ask: '', by: 'words' };
  if (ai?.provider && ai.provider !== 'none') {
    try {
      // The same words mean the same filters, whoever asks.
      const o = await cached(`ask:v2:${ai.provider}:${q.toLowerCase()}`, TTL_DAY, async () => {
        const user = `Request: ${q}` + (recalls(q) ? '\nThey describe ONE title they cannot name. Answer only with {"titles": [...]}: your 5 best guesses, most likely first.' : '');
        const raw = await chat([{ role: 'system', content: PROMPT }, { role: 'user', content: user }], PROMPT + '\n\n' + user, { json: true, timeout: TIMEOUT, first: true, maxTokens: ai.provider === 'ollama' ? 200 : 700 });
        const o = JSON.parse(extractJson(raw));
        if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error('not an answer');
        return o;
      });
      const spec = await withSubjects(clean(grounded(clean(o), q, ai.provider === 'ollama')), q, told, true), ask = typeof o.ask === 'string' ? tidy(o.ask).slice(0, 160) : '';
      // There is something to search for: its own question would only confuse.
      if (!isEmpty(spec)) return { spec, ask: '', by: 'ai' };
      if (ask) return { spec, ask, by: 'ai' };
    } catch (e) { console.warn('[ask] the AI did not help:', String(e.message).slice(0, 160)); }
    return { spec: await withSubjects(base, q, told), ask: '', by: 'words', failed: true };
  }
  return { spec: await withSubjects(base, q, told), ask: '', by: 'words' };
}

const latin = (q) => !/[^\u0000-\u024f\u2000-\u206f]/.test(flat(q));
const wish = (q) => { const l = likeOf(q); return l ? q.replace(l[0], ' , ') : q; };
// "World war 2 movies" is about the Second World War: that is a must, and "war" in
// it is no genre. What they typed goes before what an AI made of it.
async function withSubjects(spec, q, told, ai) {
  if (!told) return spec;
  if (!spec.media) { const t = flat(q), film = /ταινι|φιλμ/.test(t), tv = /σειρ/.test(t); if (film !== tv) spec = { ...spec, media: film ? 'movie' : 'tv' }; }
  const names = [...spec.people, ...spec.like];
  const r = names.length ? await read(wish(q), { genres: WORDS, known: Object.keys(LANGS), skip: names }).catch(() => told) : told;
  const same = (a, b) => labelOf(a) === labelOf(b) || flat(a).split(/\s+/).some((w) => w.length > 2 && flat(b).split(/\s+/).includes(w));
  const words = [...r.sure], isGenre = (w) => Object.values(WORDS).some((x) => new RegExp(`^(?:${x})$`).test(flat(w)));
  for (const w of spec.words) if (!isGenre(w) && !words.some((x) => same(x, w))) words.push(w);
  let people = [...spec.people, ...told.people.filter((p) => !spec.people.some((x) => same(x, p)) && !spec.like.some((x) => same(x, p)))];
  // Nobody else understood it: a name, or a word to look for in titles and stories.
  if (!spec.titles.length) for (const { text, sure } of r.left) {
    if (!sure || words.some((x) => same(x, text)) || names.some((x) => same(x, text))) continue;
    const who = await personOf(text);
    if (who) people = [...people, who]; else if (!words.length) words.push(text);
  }
  if (!words.length && (people.length || !ai || isEmpty(spec))) words.push(...r.maybe);
  if (!words.length) return clean({ ...spec, people });
  // Only a genre they said besides the subject.
  let rest = flat(wish(q)); for (const s of r.said) rest = rest.replace(s, ' , ');
  if (spec.sort && latin(q) && !HINT.sort.test(rest)) spec = { ...spec, sort: '' };       // New York is not "new"
  const said = (g) => new RegExp(WORDS[g] ? `(?<![a-z])(?:${WORDS[g]})(?![a-z])|${GREEK[g] || '§'}` : g).test(rest);
  return clean({ ...spec, people, words, genres: spec.genres.filter(said) });
}


// Small models add filters nobody asked for ("Ben Stiller", "Greek"). A name must
// be in the question; with a local model the rest needs a word for it too
// (English and Greek).
const HINT = {
  media: /movie|film|seri|show|tv|episode|season|ταινι|φιλμ|σειρ|επεισοδι/, time: /\d|hour|minute|short|long|quick|one|two|three|ωρα|ωρες|ωρων|λεπτ|συντομ|μικρη|μεγαλη/,
  years: /\d\d|new|old|recent|classic|latest|modern|decade|νεα|νεο|παλι|κλασικ|προσφατ|δεκαετ/, sort: /best|top|rated|great|new|latest|recent|καλυτερ|κορυφαι|νεα|νεο|προσφατ/,
  library: /librar|plex|\bown|collection|already have|i have(?! (?:not|never|seen|watched|already seen))|we have(?! (?:not|never|seen|watched))|βιβλιοθηκ|(?<!δεν )εχω(?! (?:δει|ηδη δει))/, again: /again|rewatch|seen before|already seen|ξανα/, not: /\b(?:no|not|without|nothing|except|avoid|don'?t)\b|οχι|χωρις|εκτος/
};
const SMALL = new Set(['the', 'and', 'with', 'who', 'for', 'one', 'that', 'man', 'boy', 'girl']);
// They tell the story of one title instead of naming it.
const recalls = (q) => /\b(?:the one (?:with|where|about)|that (?:film|movie|series|show) (?:where|with|about)|(?:film|movie|series|show) where|name of the|what was (?:that|the)|can'?t remember|forgot)\b|(?:^|\s)(?:η ταινια|η σειρα|το εργο) (?:που|με|οπου)|πως λεγ|δεν θυμαμαι/.test(flat(q));
function grounded(o, q, strict) {
  const t = flat(q), said = new Set(t.split(/[^\p{L}\p{N}]+/u)), says = (name) => flat(name).split(/[^\p{L}\p{N}]+/u).some((w) => w.length > 2 && !SMALL.has(w) && said.has(w));
  // "The one with …": a similar title they never named is really a guess.
  if (recalls(q)) o = { ...o, titles: [...new Set([...o.titles, ...o.like.filter((x) => !says(x))])] };
  o = { ...o, people: o.people.filter(says), like: o.like.filter(says) };
  // A forgotten title: the guesses are the whole answer.
  if (o.titles.length && !o.like.length && !o.people.length) return { titles: o.titles, media: o.media };
  o.titles = [];
  if (/movie|film|ταινι|φιλμ/.test(t) && /series|show|\btv\b|σειρ/.test(t)) o.media = '';   // both named
  if (!strict) return o;
  const named = (g) => new RegExp(WORDS[g] || g).test(t), plainLetters = latin(q);
  if (!HINT.media.test(t)) o.media = '';
  if (!HINT.time.test(t)) o.maxMin = o.minMin = null;
  if (!HINT.years.test(t)) o.from = o.to = null;
  if (!HINT.sort.test(t)) o.sort = '';
  if (!HINT.library.test(t)) o.library = null;
  if (!HINT.again.test(t)) o.seen = '';
  o.without = o.without.filter((g) => HINT.not.test(t) && (named(g) || !plainLetters));
  // A Greek question gets its subjects back in English, so those cannot be compared.
  if (plainLetters) { o.words = o.words.filter(says); if (o.like.length || o.people.length || o.words.length) o.genres = o.genres.filter(named); }
  const names = (l) => ['en', 'el'].map((x) => flat(new Intl.DisplayNames([x], { type: 'language' }).of(l)).slice(0, 5));
  if (o.lang && !names(o.lang).some((n) => t.includes(n))) o.lang = '';
  return o;
}

const WORDS = { comedy: 'funny|comed(?:y|ies)|laugh', horror: 'scary|horror|creepy', romance: 'romantic|romance|love story', 'sci-fi': 'sci-?fi|science fiction', thriller: 'thriller|tense|suspense', action: 'action', adventure: 'adventure', animation: 'animat(?:ed|ion)|anime|cartoon', crime: 'crime', documentary: 'documentar(?:y|ies)', drama: 'drama', family: 'family|kids|children', fantasy: 'fantasy', history: 'histor(?:y|ical)', mystery: 'myster(?:y|ious)|whodunit', war: 'war', western: 'western' };
const GREEK = { comedy: 'κωμωδι|αστει', horror: 'τρομο|τρομακτ', romance: 'ρομαντ|αισθηματ', 'sci-fi': 'επιστημονικ', thriller: 'θριλερ', action: 'δραση', adventure: 'περιπετει', animation: 'κινουμενα|παιδικ', crime: 'αστυνομικ|εγκλημα', documentary: 'ντοκιμαντερ', drama: 'δραμα', family: 'οικογενει|παιδι', fantasy: 'φαντασια', history: 'ιστορικ', mystery: 'μυστηρι', western: 'γουεστερν' };
const LANGS = { korean: 'ko', greek: 'el', french: 'fr', spanish: 'es', japanese: 'ja', german: 'de', italian: 'it', turkish: 'tr', danish: 'da', swedish: 'sv', norwegian: 'no' };
const COUNT = { one: 1, two: 2, three: 3, four: 4 };
const likeOf = (q) => { const l = /\b(?:like|similar to)\s+(.+?)(?=\s+(?:that|which|but|under|from|i|in my|with|about|set)\b|[,.!?]|$)/i.exec(q); return l && !/^(?:a|an|to|something|it)\b/i.test(l[1]) ? l : null; };
// Without an AI: the plain things people type, in English.
export function plain(q) {
  const t = ' ' + q.toLowerCase() + ' ', o = { genres: [], without: [] };
  // "like Severance": the name as they typed it, up to where the wish goes on.
  const like = likeOf(q);
  const rest = like ? t.replace(like[0].toLowerCase(), ' ') : t;
  if (like) o.like = [like[1]];
  const film = /\b(?:movies?|films?)\b/.test(rest), tv = /\b(?:series|shows?|tv)\b/.test(rest);
  if (film !== tv) o.media = film ? 'movie' : 'tv';       // "a movie or a series" is both
  for (const [g, w] of Object.entries(WORDS)) {
    if (new RegExp(`\\b(?:no|not|without)\\s+(?:a\\s+)?(?:${w})\\b`).test(rest)) o.without.push(g);
    else if (new RegExp(`\\b(?:${w})\\b`).test(rest)) o.genres.push(g);
  }
  for (const [w, l] of Object.entries(LANGS)) if (new RegExp(`\\b${w}\\b`).test(rest)) o.lang = l;
  const len = /\b(under|less than|shorter than|max|up to|over|longer than|more than|at least)\s+(\d+(?:[.,]\d+)?|an?|one|two|three|four)\s*(h\b|hours?|hrs?|m\b|min)/.exec(rest);
  if (len) {
    const n = COUNT[len[2]] || (/^an?$/.test(len[2]) ? 1 : Number(len[2].replace(',', '.')));
    o[/^(over|longer|more|at least)/.test(len[1]) ? 'minMin' : 'maxMin'] = n * (len[3][0] === 'h' ? 60 : 1);
  }
  const dec = /\b(?:19|20)?(\d)0'?s\b/.exec(rest), year = /\b(?:from|in)\s+((?:19|20)\d\d)\b/.exec(rest);
  if (dec) { o.from = (Number(dec[1]) >= 3 ? 1900 : 2000) + Number(dec[1]) * 10; o.to = o.from + 9; } else if (year) o.from = o.to = Number(year[1]);
  if (/\b(?:my|in the|our) library\b|\b(?:already|i) have\b(?!n)(?! ?n[o']t)(?! (?:not )?(?:seen|watched))/.test(rest)) o.library = true;
  if (/\bbest\b|top rated/.test(rest)) o.sort = 'best'; else if (/\bnew(?:est)?\b|latest|recent/.test(rest)) o.sort = 'new';
  return clean(o);
}

// Nothing left over once the known words and the small ones are taken out.
export function covered(q) {
  const spec = plain(q);
  if (isEmpty(spec) || (Object.values(spec).flat().filter(Boolean).length === 1 && spec.media)) return false;
  let t = ' ' + q.toLowerCase() + ' ';
  for (const l of spec.like) t = t.replace(l.toLowerCase(), ' ');
  t = t.replace(new RegExp(`\\b(?:${[...Object.values(WORDS), ...Object.keys(LANGS)].join('|')})\\b`, 'g'), ' ')
    .replace(/\b(?:under|less than|shorter than|max|up to|over|longer than|more than|at least)\s+[\w.,]+\s*(?:hours?|hrs?|h|minutes?|mins?|m)\b/g, ' ')
    .replace(/\b(?:19|20)?\d0'?s\b|\b(?:from|in)\s+(?:19|20)\d\d\b/g, ' ')
    .replace(/\b(?:a|an|the|some|something|any|me|i|we|my|our|in|from|of|for|to|and|that|which|is|are|with|like|similar|movies?|films?|series|shows?|tv|library|already|have|haven'?t|not|seen|watched|yet|best|top rated|new|newest|latest|recent|good|no|without|want|watch|find|show|please|tonight)\b/g, ' ');
  return !/[\p{L}\p{N}]/u.test(t);
}

export default { understand, plain, tidy };
