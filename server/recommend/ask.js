// ask.js — "Ask in your own words" on AI Suggestions.
// The AI gets the question and nothing else: no history, no names, no library.
// It only turns the words into filters; finder.js does the searching. When no AI
// is set up, or it does not answer, plain word rules read what they can.
import { load } from '../config.js';
import { cached, TTL_DAY } from '../lib/cache.js';
import { chat, extractJson } from './ai.js';
import { GENRES, clean, isEmpty } from './finder.js';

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
"words": up to 2 plain subjects, such as "time travel" or "heist"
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
  // Every word is one the rules know: no need to wait for a model.
  if (covered(q)) return { spec: plain(q), ask: '', by: 'words' };
  if (ai?.provider && ai.provider !== 'none') {
    try {
      // The same words mean the same filters, whoever asks.
      const o = await cached(`ask:${ai.provider}:${q.toLowerCase()}`, TTL_DAY, async () => {
        const user = `Request: ${q}` + (recalls(q) ? '\nThey describe ONE title they cannot name. Answer only with {"titles": [...]}: your 5 best guesses, most likely first.' : '');
        const raw = await chat([{ role: 'system', content: PROMPT }, { role: 'user', content: user }], PROMPT + '\n\n' + user, { json: true, timeout: TIMEOUT, first: true, maxTokens: ai.provider === 'ollama' ? 200 : 700 });
        const o = JSON.parse(extractJson(raw));
        if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error('not an answer');
        return o;
      });
      const spec = clean(grounded(clean(o), q, ai.provider === 'ollama')), ask = typeof o.ask === 'string' ? tidy(o.ask).slice(0, 160) : '';
      // There is something to search for: its own question would only confuse.
      if (!isEmpty(spec)) return { spec, ask: '', by: 'ai' };
      if (ask) return { spec, ask, by: 'ai' };
    } catch (e) { console.warn('[ask] the AI did not help:', String(e.message).slice(0, 160)); }
    return { spec: plain(q), ask: '', by: 'words', failed: true };
  }
  return { spec: plain(q), ask: '', by: 'words' };
}

// Small models add filters nobody asked for ("Ben Stiller", "Greek"). A name must
// be in the question; with a local model the rest needs a word for it too
// (English and Greek).
const flat = (t) => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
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
  const named = (g) => new RegExp(WORDS[g] || g).test(t), latin = !/[^\u0000-\u024f\u2000-\u206f]/.test(t);
  if (!HINT.media.test(t)) o.media = '';
  if (!HINT.time.test(t)) o.maxMin = o.minMin = null;
  if (!HINT.years.test(t)) o.from = o.to = null;
  if (!HINT.sort.test(t)) o.sort = '';
  if (!HINT.library.test(t)) o.library = null;
  if (!HINT.again.test(t)) o.seen = '';
  o.without = o.without.filter((g) => HINT.not.test(t) && (named(g) || !latin));
  if (o.like.length || o.people.length) { o.genres = o.genres.filter(named); o.words = o.words.filter(says); }
  if (o.words.length) { o.words = o.words.filter(says); if (o.words.length) o.genres = o.genres.filter(named); }
  // An actor and something else they said ("on a ship"), which the model left out.
  if (o.people.length && !o.words.length && !o.genres.length && latin) o.words = left(q, o.people).slice(0, 2);
  const names = (l) => ['en', 'el'].map((x) => flat(new Intl.DisplayNames([x], { type: 'language' }).of(l)).slice(0, 5));
  if (o.lang && !names(o.lang).some((n) => t.includes(n))) o.lang = '';
  return o;
}

const WORDS = { comedy: 'funny|comed(?:y|ies)|laugh', horror: 'scary|horror|creepy', romance: 'romantic|romance|love story', 'sci-fi': 'sci-?fi|science fiction|space', thriller: 'thriller|tense|suspense', action: 'action', adventure: 'adventure', animation: 'animat(?:ed|ion)|anime|cartoon', crime: 'crime|mafia|gangster', documentary: 'documentar(?:y|ies)', drama: 'drama', family: 'family|kids|children', fantasy: 'fantasy|magic', history: 'histor(?:y|ical)', mystery: 'myster(?:y|ious)|whodunit', war: 'war', western: 'western' };
const LANGS = { korean: 'ko', greek: 'el', french: 'fr', spanish: 'es', japanese: 'ja', german: 'de', italian: 'it', turkish: 'tr', danish: 'da', swedish: 'sv', norwegian: 'no' };
const COUNT = { one: 1, two: 2, three: 3, four: 4 };
// Without an AI: the plain things people type, in English.
export function plain(q) {
  const t = ' ' + q.toLowerCase() + ' ', o = { genres: [], without: [] };
  // "like Severance": the name as they typed it, up to where the wish goes on.
  const like = /\b(?:like|similar to)\s+(.+?)(?=\s+(?:that|which|but|under|from|i|in my|with)\b|[,.!?]|$)/i.exec(q);
  const rest = like ? t.replace(like[0].toLowerCase(), ' ') : t;
  if (like && !/^(?:a|an|to|something|it)\b/i.test(like[1])) o.like = [like[1]];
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

// The words that still mean something without the names and the small talk.
const TALK = new Set('about alone also around because being best bored can could day days does ever evening family from funny getting give good great have he her him his hour hours how into just know last least less like long maybe minute minutes more most movie movies film films series show shows much must my need new night nice not now off old older oldest one only other over please really recent seen she short some something starring than that the their them then they thing things this time tonight too two three under very want wanted was watch watched way were what when where which while who will with without would year years young your and any are for our out has had find anything role plays playing played play actor actress already library own'.split(' '));
const left = (q, names) => { const no = new Set(names.flatMap((n) => flat(n).split(/[^a-z0-9]+/))); return [...new Set(flat(q).split(/[^a-z]+/))].filter((w) => w.length > 2 && !TALK.has(w) && !no.has(w) && !Object.keys(LANGS).includes(w) && !Object.values(WORDS).some((r) => new RegExp(`^(?:${r})$`).test(w))); };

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
