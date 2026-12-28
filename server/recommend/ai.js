// ai.js — Advanced LLM Taste Curator & Precision Reranker
import { load } from '../config.js';

const DEFAULT_TIMEOUT = 45000;
const GENRES = {
  28: 'Action', 12: 'Adventure', 16: 'Animation', 35: 'Comedy', 80: 'Crime',
  99: 'Documentary', 18: 'Drama', 10751: 'Family', 14: 'Fantasy', 36: 'History',
  27: 'Horror', 10402: 'Music', 9648: 'Mystery', 10749: 'Romance', 878: 'Sci-Fi',
  10770: 'TV Movie', 53: 'Thriller', 10752: 'War', 37: 'Western',
  10759: 'Action & Adventure', 10762: 'Kids', 10763: 'News', 10764: 'Reality',
  10765: 'Sci-Fi & Fantasy', 10766: 'Soap', 10767: 'Talk', 10768: 'War & Politics'
};

function genreNames(ids) {
  return (ids || []).map((g) => GENRES[g]).filter(Boolean).slice(0, 3).join('/');
}
function trimSlash(u) { return String(u || '').replace(/\/+$/, ''); }
function isOpenAICompatible(url) {
  const u = trimSlash(url);
  return /\/v1$/i.test(u) || /\/v1\//i.test(u);
}

async function fetchWithTimeout(url, opts, ms) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ctrl.signal }); }
  finally { clearTimeout(t); }
}

async function openaiCompatibleChat(baseUrl, apiKey, model, messages, { json = false, timeout = DEFAULT_TIMEOUT, maxTokens = 1000 } = {}) {
  const url = trimSlash(baseUrl) + '/chat/completions';
  const body = { model: model || 'local', messages };
  // OpenAI's own newer models refuse max_tokens and a temperature, and count their
  // thinking as part of the answer, so they need more room.
  if (/^https:\/\/api\.openai\.com\//i.test(url)) body.max_completion_tokens = roomy(maxTokens);
  else { body.temperature = 0.2; body.max_tokens = /^https:/i.test(url) ? roomy(maxTokens) : maxTokens; }
  if (json) body.response_format = { type: 'json_object' };
  let res;
  try {
    res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (apiKey || 'sk-local-dummy') },
      body: JSON.stringify(body)
    }, timeout);
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? `AI timeout (no response in ${Math.round(timeout / 1000)}s)` : e.message);
  }
  if (!res.ok) {
    refused(res.status);
    if (json) return openaiCompatibleChat(baseUrl, apiKey, model, messages, { json: false, timeout, maxTokens });
    throw new Error(`chat ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  const data = await res.json();
  return data.choices?.[0]?.message?.content || '';
}

// Thinking counts as output, so a small limit could leave no answer at all.
const roomy = (n) => Math.max(4000, n);
// Said plainly, and without the provider's text: that can repeat part of the key.
function refused(status) {
  if (status === 401 || status === 403) throw new Error('The AI provider did not accept the key');
  if (status === 402 || status === 429) throw new Error('The AI provider says the limit or credit is used up');
}

// Claude has its own API. Plain fetch, like the others: NickSeer has no packages.
async function claudeChat(apiKey, model, messages, { timeout = DEFAULT_TIMEOUT, maxTokens = 1000 } = {}) {
  let res;
  try {
    res = await fetchWithTimeout('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey || '', 'anthropic-version': '2026-10-21' },
      body: JSON.stringify({
        model, max_tokens: roomy(maxTokens),
        // Short, simple jobs; older models do not know this setting.
        ...(/haiku-4|sonnet-4-5/.test(model) ? {} : { output_config: { effort: 'low' } }),
        system: messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n') || undefined,
        messages: messages.filter((m) => m.role !== 'system')
      })
    }, timeout);
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? `AI timeout (no response in ${Math.round(timeout / 1000)}s)` : e.message);
  }
  if (!res.ok) { refused(res.status); throw new Error(`Claude ${res.status}: ${(await res.text()).slice(0, 200)}`); }
  const data = await res.json();
  if (data.stop_reason === 'refusal') throw new Error('Claude declined to answer');
  return (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
}

async function ollamaNative(prompt, timeout) {
  const { ai } = load();
  let res;
  try {
    res = await fetchWithTimeout(trimSlash(ai.ollamaUrl) + '/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: ai.ollamaModel || 'llama3.1', prompt, stream: false, options: { temperature: 0.2 } })
    }, timeout);
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? `AI timeout (no response in ${Math.round(timeout / 1000)}s)` : e.message);
  }
  if (!res.ok) throw new Error(`ollama ${res.status}`);
  return (await res.json()).response || '';
}

// The model each provider uses when the field is left empty.
export const MODELS = { openai: 'gpt-4o-mini', claude: 'claude-haiku-5-5', gemini: 'gemini-3.5-flash-lite', openrouter: 'anthropic/claude-haiku-5.5', ollama: 'local' };
export const modelOf = (ai) => ({ openai: ai.openaiModel, claude: ai.claudeModel, gemini: ai.geminiModel, openrouter: ai.openrouterModel, ollama: ai.ollamaModel }[ai.provider] || '').trim() || MODELS[ai.provider] || '';

// Who outside the house gets the text; empty = nobody, it is your own server.
export function outside(ai = load().ai) {
  if (ai.provider === 'openai') return ai.openaiBaseUrl?.trim() ? 'your AI provider' : 'OpenAI';
  return { claude: 'Claude (Anthropic)', gemini: 'Gemini (Google)', openrouter: 'OpenRouter' }[ai.provider] || '';
}

// Your own server does one thing at a time: two at once make both too slow and
// both run out of time. A typed question goes before a waiting ranking, because
// somebody is looking at the screen. The time limit starts with the turn itself.
const line = [];
let working = false;
const QUEUE_WAIT = 90000;
function inLine(job, first) {
  return new Promise((resolve, reject) => {
    const turn = { job, first, resolve, reject };
    turn.late = setTimeout(() => { line.splice(line.indexOf(turn), 1); reject(new Error('the AI server is busy')); }, QUEUE_WAIT);
    const at = first ? line.findIndex((t) => !t.first) : -1;
    if (at < 0) line.push(turn); else line.splice(at, 0, turn);
    next();
  });
}
async function next() {
  if (working || !line.length) return;
  working = true;
  const turn = line.shift();
  clearTimeout(turn.late);
  try { turn.resolve(await turn.job()); } catch (e) { turn.reject(e); }
  working = false;
  next();
}

export async function chat(messages, prompt, opts = {}) {
  return load().ai.provider === 'ollama' ? inLine(() => send(messages, prompt, opts), opts.first) : send(messages, prompt, opts);
}
async function send(messages, prompt, opts = {}) {
  const { ai } = load();
  // Each key goes only to its own provider's address.
  if (ai.provider === 'claude') return claudeChat(ai.claudeApiKey, modelOf(ai), messages, opts);
  if (ai.provider === 'gemini') return openaiCompatibleChat('https://generativelanguage.googleapis.com/v1beta/openai', ai.geminiApiKey, modelOf(ai), messages, opts);
  if (ai.provider === 'openrouter') return openaiCompatibleChat('https://openrouter.ai/api/v1', ai.openrouterApiKey, modelOf(ai), messages, opts);
  if (ai.provider === 'openai') {
    const base = ai.openaiBaseUrl?.trim() ? ai.openaiBaseUrl : 'https://api.openai.com/v1';
    return openaiCompatibleChat(base, ai.openaiApiKey, ai.openaiModel || 'gpt-4o-mini', messages, opts);
  }
  if (ai.provider === 'ollama') {
    if (isOpenAICompatible(ai.ollamaUrl)) {
      // Never the OpenAI key: it would go to whatever server is at this
      // address (audit S16). A local server started with --api-key gets its
      // own optional key; otherwise a dummy one.
      return openaiCompatibleChat(ai.ollamaUrl, ai.localApiKey || 'sk-local-dummy', ai.ollamaModel || 'local', messages, opts);
    }
    return ollamaNative(prompt, opts.timeout || DEFAULT_TIMEOUT);
  }
  return '';
}

export function extractJson(s) {
  // Some local models write down their thinking first.
  const m = String(s).replace(/<think>[\s\S]*?<\/think>/gi, '').match(/\{[\s\S]*\}/);
  return m ? m[0] : s;
}

export async function aiRerank(candidates, seeds) {
  const { ai } = load();
  if (!ai.provider || ai.provider === 'none') return candidates;

  const seedList = seeds.slice(0, 10).map((s) => `${s.title}${s.genres ? ' (' + s.genres + ')' : ''}`).join('; ');
  // A home server writes about 10 tokens a second: 35 films with their story and
  // 18 reasons cannot be done in 45 seconds. It gets a short list and a short job.
  const small = ai.provider === 'ollama';
  const cand = candidates.slice(0, small ? 16 : 35).map((c, i) => {
    const g = genreNames(c.genre_ids);
    const y = (c.release_date || c.first_air_date || '').slice(0, 4);
    const ov = small ? '' : (c.overview || '').replace(/\s+/g, ' ').slice(0, 130);
    return `${i}. ${c.title || c.name}${y ? ' (' + y + ')' : ''}${g ? ' [' + g + ']' : ''}${c.vote_average ? ' ★' + c.vote_average.toFixed(1) : ''}${ov ? ' — ' + ov : ''}`;
  }).join('\n');

  // The part that never changes comes first, so llama.cpp can reuse it.
  const sys = small ? `You choose what one person should watch next.
Compare the numbered CANDIDATES with what they WATCHED: same genres, same tone, same age group.
Pick the 8 best, best first. Give each a reason of 3 to 5 words.
Answer with ONLY this JSON, on one line:
{"picks":[{"i":4,"why":"Dark, slow-burning crime"}]}` : `You are an expert film & television curator for a private cinema system.
Analyze the VIEWER RECENTLY WATCHED list to determine their core taste: dominant genres, tone (e.g. prestige drama, gritty crime, psychological thriller, mature comedy, epic fantasy), target audience, and storytelling depth.

CRITICAL RULES:
1. Recommend titles that share the exact maturity level, dramatic weight, and atmosphere of their favorite watched titles.
2. STRICTLY AVOID children's cartoons, kids TV shows, and music concerts/tour films unless the viewer's history consists primarily of those genres.
3. Select and rank the 18 best matching candidates from the CANDIDATES list.

Respond with ONLY valid JSON:
{"picks":[{"i":<candidate index>,"why":"<concise 4-6 word reason like 'Gritty crime saga with intense drama'>"}]}`;

  const user = small ? `WATCHED: ${seeds.slice(0, 8).map((s) => s.title).join('; ')}\n\nCANDIDATES:\n${cand}` : `VIEWER RECENTLY WATCHED:\n${seedList}\n\nCANDIDATES:\n${cand}`;

  let raw;
  try {
    raw = await chat(
      [{ role: 'system', content: sys }, { role: 'user', content: user }],
      sys + '\n\n' + user,
      { json: true, timeout: DEFAULT_TIMEOUT, maxTokens: small ? 260 : 900 }
    );
  } catch (e) {
    console.warn('[ai] rerank skipped:', e.message);
    return candidates;
  }

  let parsed;
  try {
    parsed = JSON.parse(extractJson(raw));
  } catch {
    // Cut off at the limit: the picks that are complete still count.
    parsed = { picks: [...String(raw).matchAll(/\{\s*"i"\s*:\s*(\d+)\s*,\s*"why"\s*:\s*"([^"]*)"\s*\}/g)].map((m) => ({ i: m[1], why: m[2] })) };
  }

  const picks = parsed?.picks || parsed?.ranked;
  if (!Array.isArray(picks) || !picks.length) return candidates;

  const out = [];
  const used = new Set();
  for (const p of picks) {
    const idx = Number(p.i);
    const c = candidates[idx];
    if (c && !used.has(idx)) {
      const why = String(p.why || '').slice(0, 60), name = String(c.title || c.name || '').replace(/^the /i, '').toLowerCase();
      // "Like Fargo" under Fargo says nothing: its genres say more.
      c._why = name.length > 3 && why.toLowerCase().includes(name) ? genreNames(c.genre_ids).split('/').join(', ') : why;
      out.push(c);
      used.add(idx);
    }
  }

  candidates.forEach((c, i) => {
    if (!used.has(i)) out.push(c);
  });

  return out;
}

export async function ping(timeout = 15000) {
  const { ai } = load();
  if (!ai.provider || ai.provider === 'none') return { ok: false, error: 'AI provider is None' };
  // The short check on the Services page must not call a busy server broken.
  if (working && ai.provider === 'ollama' && timeout < 10000) return { ok: true, sample: 'busy with another request', model: modelOf(ai) };
  try {
    const r = await chat([{ role: 'user', content: 'Say: ok' }], 'Say: ok', { json: false, timeout, maxTokens: 8, first: true });
    return { ok: true, sample: String(r).trim().slice(0, 40), model: modelOf(ai) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

export default { aiRerank, ping };