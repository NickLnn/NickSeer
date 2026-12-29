import { escHTML } from './util.js';
// The AI writes `why`, and titles come from outside: every such text goes through
// t() before it joins HTML. A reason containing a tag used to run as code.
const t = (v) => escHTML(String(v ?? ''));
// Overlay teardown is centralised in app.js: closing #modal by hand here left
// the modal card populated (a YouTube iframe kept playing) and, now that the
// body scroll lock exists, would have left the page frozen.
import { closeAllOverlays, applyScrollLock } from './overlay.js';
// aisuggest.js — dedicated "AI Suggestions" tab. Subtitle now reflects the REAL
// history window returned by the API (fixes the hardcoded "30 days"). Cards use
// the standard .card markup so imdb-badge.js adds IMDb ratings here too.
const app = () => document.getElementById('app');
function authHeaders() { const t = localStorage.getItem('nickseer_token'); return t ? { Authorization: 'Bearer ' + t } : {}; }
async function api(path) { try { const r = await fetch(path, { headers: authHeaders() }); return await r.json(); } catch (e) { return { error: e.message }; } }

function injectStyles() {
  if (document.getElementById('ais-styles')) return;
  const css = `
  .ais-head{display:flex;align-items:center;gap:12px;padding:10px 40px 2px;}
  .ais-title{font-size:26px;font-weight:800;letter-spacing:-.02em;display:flex;align-items:center;gap:10px;}
  .ais-badge{font-size:11px;font-weight:800;padding:4px 10px;border-radius:999px;background:linear-gradient(135deg,#6d5ef0,#1E88C7);color:#fff;}
  .ais-sub{padding:0 40px 10px;color:#9aa0ad;font-size:13.5px;}
  .ais-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(168px,1fr));gap:24px 16px;padding:12px 40px 50px;}
  .ais-it{min-width:0;}
  .ais-it .card{width:100% !important;min-width:0 !important;max-width:none !important;}
  .ais-it .card-info{display:none;}
  .ais-text{cursor:pointer;}
  .ais-t{margin-top:8px;font-size:14px;font-weight:500;line-height:1.35;color:#eceef1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
  .ais-w{margin-top:2px;font-size:13px;line-height:1.35;color:#9aa0a9;}
  .ais-ask{display:flex;gap:8px;margin:12px 40px 0;max-width:720px;}
  .ais-ask input{flex:1;min-width:0;height:48px;padding:0 16px;border:1px solid #2a2d32;border-radius:8px;background:#1d1f23;color:#f2f3f5;font:inherit;font-size:16px;outline:none;}
  .ais-ask input::placeholder{color:#868b94;text-overflow:ellipsis;}
  .ais-ask input:focus-visible{border-color:#71b8ea;}
  .ais-ask .btn{height:48px;flex:none;}
  .ais-privacy{margin:6px 40px 0;font-size:12.5px;color:#868b94;}
  .ais-try{display:flex;gap:8px;padding:12px 40px 14px;overflow-x:auto;scrollbar-width:none;}
  .ais-try::-webkit-scrollbar{display:none;}
  .ais-try button,.ais-un button{flex:none;min-height:44px;padding:0 14px;border:1px solid #2a2d32;border-radius:8px;background:none;color:#c6cad1;font:inherit;font-size:14px;cursor:pointer;white-space:nowrap;}
  .ais-try button:hover,.ais-un button:hover{background:#1d1f23;color:#fff;}
  .ais-try button[aria-pressed="true"]{background:#24272b;border-color:#4a5058;color:#fff;}
  .ais-got{border-bottom:1px solid #24272c;margin-bottom:18px;}
  .ais-un{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:4px 40px 0;color:#9aa0a9;font-size:14px;}
  .ais-un span[aria-hidden]{margin-left:8px;color:#868b94;}
  .ais-un .ais-close{margin-left:auto;}
  .ais-msg{padding:10px 40px 0;color:#c6cad1;font-size:14.5px;line-height:1.5;}
  .ais-msg button{margin-left:8px;padding:6px 2px;border:0;background:none;color:#71b8ea;font:inherit;cursor:pointer;}
  .ais-got .ais-grid{padding-bottom:28px;}
  .ais-skel{aspect-ratio:2/3;border-radius:12px;background:linear-gradient(90deg,#16161f 25%,#1e1e2a 50%,#16161f 75%);background-size:200% 100%;animation:shimmer 1.4s infinite;}
  .ais-badge.is-working{animation:aisPulse 1.2s ease-in-out infinite;}
  @keyframes aisPulse{50%{opacity:.55;}}
  @media (prefers-reduced-motion: reduce){.ais-skel,.ais-badge.is-working{animation:none;}}
  .ais-empty{padding:70px 40px;text-align:center;color:#9aa0ad;}
  .ais-empty h3{color:#fff;font-size:22px;margin-bottom:8px;}
  .ais-cta{margin-top:16px;padding:12px 22px;border:0;border-radius:11px;font-weight:800;background:linear-gradient(135deg,#6d5ef0,#1E88C7);color:#fff;cursor:pointer;}
  .ais-badge{white-space:nowrap;}
  /* Phones: the desktop 40px gutters left room for ONE 168px column on a
     375-428px screen, with the other half of the page empty. Two columns;
     a tablet held upright fits four. */
  @media (max-width: 768px){
    .ais-head{padding:8px 16px 2px;}
    .ais-title{font-size:22px;}
    .ais-sub{padding:0 16px 8px;font-size:12.5px;}
    .ais-grid{grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:20px 12px;padding:8px 16px 40px;}
    .ais-empty{padding:48px 20px;}
    .ais-ask{margin:10px 16px 0;}
    .ais-privacy{margin:6px 16px 0;}
    .ais-try{padding:10px 16px 12px;}
    .ais-un,.ais-msg{padding-left:16px;padding-right:16px;}
  }`;
  const st = document.createElement('style'); st.id = 'ais-styles'; st.textContent = css; document.head.appendChild(st);
}

// Standard card (so imdb-badge.js and nav pick it up).
function card(it) {
  const c = document.createElement('div');
  c.className = 'card'; c.setAttribute('data-nav', ''); c.tabIndex = 0;
  c.setAttribute('role', 'button'); c.setAttribute('aria-label', [it.title, it.year].filter(Boolean).join(', '));
  c.style.position = 'relative'; c.style.borderRadius = '12px'; c.style.overflow = 'hidden'; c.style.background = '#1a1a24'; c.style.cursor = 'pointer';
  c.innerHTML = `
    ${it.poster ? `<img class="card-poster" loading="lazy" src="${t(it.poster)}" alt="" style="width:100%;aspect-ratio:2/3;object-fit:cover;display:block">` : `<div class="card-fallback" style="width:100%;aspect-ratio:2/3;display:grid;place-items:center;color:#9aa0ad">${t(it.title || 'No image')}</div>`}
    ${it.rating ? `<div class="card-badge" style="position:absolute;top:8px;left:8px;background:rgba(0,0,0,.7);color:#f5c518;font-size:11px;font-weight:800;padding:3px 7px;border-radius:6px">★ ${Number(it.rating).toFixed(1)}</div>` : ''}
    <div class="card-info" style="position:absolute;inset:auto 0 0 0;padding:26px 10px 10px;background:linear-gradient(0deg,rgba(0,0,0,.9),transparent)">
      <div class="card-name" style="font-size:13px;font-weight:700;color:#fff">${t(it.title)}</div>
      <div class="card-year" style="font-size:11px;color:#9aa0ad">${t(it.year)}</div>
    </div>`;
  c.addEventListener('click', () => openDetail(it));
  // "In library" / "Requested" on the poster, the same mark as on every other page.
  const media = it.media === 'tv' || it.media === 'show' ? 'tv' : 'movie';
  c.dataset.id = it.id; c.dataset.media = media;
  if (it.inLibrary && window.mediaStatusCache) window.mediaStatusCache[media + ':' + it.id] = { status: 'in_library', label: 'In library' };
  window.statusObserver?.observe(c);
  return c;
}

// The poster stays clean; the title and the reason stand under it.
function tile(it) {
  const f = document.createElement('div'); f.className = 'ais-it';
  f.appendChild(card(it));
  const text = document.createElement('div'); text.className = 'ais-text';
  for (const [cls, v] of [['ais-t', it.title], ['ais-w', it.why]]) {
    if (!v) continue;
    const d = document.createElement('div'); d.className = cls; d.textContent = v; text.appendChild(d);
  }
  text.addEventListener('click', () => openDetail(it));
  f.appendChild(text);
  return f;
}

async function openDetail(item) {
  if (window.openDetail && window.openDetail !== openDetail) {
    return window.openDetail({ ...item, from: 'mine' });
  }
  const modal = document.getElementById('modal'); const cardEl = document.getElementById('modalCard');
  if (!modal || !cardEl) return;
  modal.classList.remove('hidden');
  applyScrollLock();
  cardEl.innerHTML = '<div style="padding:60px;text-align:center;color:#9aa0ad">Loading…</div>';
  const bk = document.getElementById('modalBackdrop'); if (bk) bk.onclick = closeAllOverlays;
  const media = item.media === 'show' ? 'tv' : (item.media || 'movie');
  const d = await api(`/api/discover/${media}/${item.id}`);
  if (d.error) { cardEl.innerHTML = `<div style="padding:40px">${escHTML(d.error)}</div>`; return; }
  const imdbBadge = d.imdbRating ? `<span class="imdb-badge"><span class="imdb-logo">IMDb</span><span class="imdb-score"><b>${d.imdbRating.toFixed(1)}</b>/10</span></span>` : '';
  const ytBtn = d.trailerKey ? `<a class="btn btn-ghost btn-yt" data-nav target="_blank" href="https://www.youtube.com/watch?v=${encodeURIComponent(d.trailerKey)}">YouTube</a>` : '';
  const imdbBtn = d.imdbUrl ? `<a class="btn btn-imdb" data-nav target="_blank" rel="noopener" href="${t(d.imdbUrl)}">IMDb ↗</a>` : '';
  const hero = d.trailerKey ? `<div class="modal-video"><iframe src="https://www.youtube.com/embed/${encodeURIComponent(d.trailerKey)}?rel=0&modestbranding=1" allow="encrypted-media; picture-in-picture" allowfullscreen></iframe></div>` : `<div class="modal-hero" style="background-image:url('${t(d.backdrop)}')"></div>`;
  
  let ownBadgesHtml = '';
    if (d.inLibrary) {
    if (d.plexUrl) {
      ownBadgesHtml += `<a class="own-pill in-lib interactive-lib-pill" href="${t(d.plexUrl)}" target="_blank" rel="noopener noreferrer" title="Open in Plex"><span class="own-tick">✓</span>In library <span style="font-size:11px;opacity:0.85;margin-left:3px;">↗</span></a>`;
    } else {
      ownBadgesHtml += '<span class="own-pill in-lib" title="In your Plex library"><span class="own-tick">✓</span>In library</span>';
    }
  }
  if (media === 'tv' && d.seriesStatus) ownBadgesHtml += '<span class="own-pill ' + (d.seriesStatus === 'ended' ? 'ended' : 'cont') + '">' + (d.seriesStatus === 'ended' ? '■ Ended' : '● Continuing') + '</span>';
  
  cardEl.innerHTML = `<button class="modal-close" data-nav id="aisModalClose">✕</button>${hero}<div class="modal-body">
    <div class="title-row"><h2 class="modal-title">${t(d.title)}</h2><div class="own-badges">${ownBadgesHtml}</div></div>${d.tagline ? `<div class="modal-tagline">${t(d.tagline)}</div>` : ''}
    <div class="modal-meta">${d.year ? `<span>${t(d.year)}</span>` : ''}${d.rating ? `<span style="color:var(--gold)">★ ${d.rating.toFixed(1)}</span>` : ''}<span class="chip">${media === 'tv' ? 'TV' : 'Movie'}</span>${(d.genres || []).slice(0, 3).map((g) => `<span class="chip">${t(g)}</span>`).join('')}${imdbBadge}</div>
    ${item.why ? `<div class="why-chip" style="position:static;display:inline-block;margin-bottom:12px">${t(item.why)}</div>` : ''}
    <p class="modal-overview">${t(d.overview || 'No description available.')}</p>
    <div class="modal-actions"><button class="btn btn-accent" id="aisReq">Request</button>${ytBtn}${imdbBtn}</div></div>`;
  
  cardEl.querySelector('#aisModalClose')?.addEventListener('click', closeAllOverlays);

  if (d.streamingService && window.renderStreamPill) {
    const ob = cardEl.querySelector('.own-badges');
    const sp = window.renderStreamPill(d.streamingService);
    if (ob && sp) ob.appendChild(sp);
  }
  
  const rq = cardEl.querySelector('#aisReq');
  if (rq) rq.onclick = async () => { rq.disabled = true; rq.textContent = 'Requesting…'; const r = await fetch('/api/request', { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify({ media, tmdbId: item.id, title: d.title, poster: item.poster }) }).then((x) => x.json()).catch((e) => ({ ok: false, error: e.message })); rq.textContent = r.ok ? '✓ Requested' : (r.code === 'pending' ? '✓ Sent for approval' : '✕ ' + (r.error || 'failed')); };
  if (window.__nsUpgradeButtons) window.__nsUpgradeButtons(cardEl);
}

// The server now answers in two phases (server/lib/twophase.js): rule-based
// picks straight away with `pending: true`, then the AI-ranked list once the
// model has replied. This tab used to await ONE request that blocked on the
// model — up to 45s of "Building your picks…" over an empty grid, long enough
// that nobody waits it out.
const POLL_MS = 3000;
const POLL_MAX = 40;            // ~2 min, comfortably past the 45s model timeout
let renderSeq = 0;              // invalidates polls/paints from a superseded render
let pollTimer = null;
let last = null;                // { token, data } — instant repaint on return visits

function stopPolling() { if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; } }
function tokenKey() { return localStorage.getItem('nickseer_token') || ''; }
// Same list, same order, same reasons => nothing to repaint.
function signature(d) { return (d.source || '') + '|' + (d.pending ? 1 : 0) + '|' + (d.items || []).map((i) => `${i.media}:${i.id}:${i.why || ''}`).join(','); }

function skeletonCards(n = 12) {
  return Array.from({ length: n }).map(() => '<div class="ais-skel" aria-hidden="true"></div>').join('');
}

// ---- Quick picks and "ask in your own words" --------------------------------
// The answer is posters, not a chat. Kept while the page is open, so coming back
// from another tab shows the same answer.
const PICKS = [['short', 'Under two hours'], ['different', 'Something different'], ['library', 'Best I already have'], ['surprise', 'Surprise me']];
let got = null;                 // { token, q, pick, data }
let askSeq = 0;
async function send(path, body) {
  try {
    const r = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify(body) } : { headers: authHeaders() });
    return await r.json();
  } catch { return { error: 'NickSeer is not reachable right now.' }; }
}
const make = (tag, props = {}, text) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) k in e && k !== 'type' ? (e[k] = v) : e.setAttribute(k, v); if (text != null) e.textContent = text; return e; };

function finderBar(host) {
  const form = make('form', { className: 'ais-ask', role: 'search' });
  const input = make('input', { type: 'text', maxLength: 300, placeholder: 'Something funny under two hours…', autocomplete: 'off', enterkeyhint: 'search', 'aria-label': 'Say what you feel like watching', 'data-nav': '' });
  form.append(input, make('button', { type: 'submit', className: 'btn btn-accent', 'data-nav': '' }, 'Find'));
  const privacy = make('p', { className: 'ais-privacy', id: 'aisPrivacy', hidden: true });
  const row = make('div', { className: 'ais-try', role: 'group', 'aria-label': 'Quick picks' });
  const box = make('div', { className: 'ais-got', hidden: true, 'aria-live': 'polite' });
  host.append(form, privacy, row, box);
  const press = () => row.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(!!got?.pick && b.dataset.pick === got.pick)));

  // Only the newest request may draw; an older, slower one is dropped.
  const run = async (what, job) => {
    const seq = ++askSeq;
    got = { token: tokenKey(), ...what, data: null };
    press(); box.hidden = false;
    box.innerHTML = '<div class="ais-msg" role="status"></div><div class="ais-grid">' + skeletonCards(6) + '</div>';
    box.firstChild.textContent = what.q ? 'Looking…' : '';
    const slow = what.q ? setTimeout(() => { if (seq === askSeq && box.firstChild) box.firstChild.textContent = 'The AI is still reading your question…'; }, 4000) : 0;
    const data = await job();
    clearTimeout(slow);
    if (seq !== askSeq) return;
    got.data = data;
    if (box.isConnected) show();
  };
  const close = () => { askSeq++; got = null; box.hidden = true; box.innerHTML = ''; input.value = ''; press(); };
  const ask = (q) => run({ q }, () => send('/api/discover/ask', { q }));
  const again = (spec) => run({ q: got.q, before: '' }, () => send('/api/discover/ask', { spec }));
  const without = (spec, id) => {
    const s = structuredClone(spec), cut = id.indexOf(':');
    if (cut > 0) { const k = id.slice(0, cut), v = id.slice(cut + 1); s[k] = s[k].filter((x) => x !== v); }
    else if (id === 'years') { s.from = null; s.to = null; }
    else s[id] = id === 'library' ? null : '';
    return s;
  };

  function show() {
    const d = got.data, un = make('div', { className: 'ais-un' });
    box.innerHTML = '';
    if (d.filters?.length) un.append('Looking for');
    for (const f of d.filters || []) {
      const b = make('button', { type: 'button', 'data-nav': '', 'aria-label': 'Remove ' + f.label }, f.label);
      b.append(make('span', { 'aria-hidden': 'true' }, '✕'));
      b.onclick = () => { const s = without(d.spec, f.id); if (d.filters.length > 1) again(s); else close(); };
      un.append(b);
    }
    const x = make('button', { type: 'button', className: 'ais-close', 'data-nav': '' }, 'Close');
    x.onclick = close; un.append(x); box.append(un);
    const say = (text, label, fn) => { const p = make('div', { className: 'ais-msg' }, text); if (label) { const b = make('button', { type: 'button', 'data-nav': '' }, label); b.onclick = fn; p.append(b); } box.append(p); };
    const items = d.items || [];
    if (d.error) return say(d.error, 'Try again', () => (got.pick ? pick(got.pick) : ask(got.q)));
    if (d.ask) say(d.ask);
    if (d.failed) say(d.understood ? 'The AI did not answer, so NickSeer searched with the words it knows.' : 'The AI did not answer, and NickSeer did not find a genre, a length or a title in your words. Try a quick pick, or “a comedy under two hours”.');
    else if (!d.understood && got.q && !d.ask) say('Try a genre, a length, an actor or a title you like. For example “a comedy under two hours”.');
    if (d.marksFailed) say('Plex did not say what you have watched, so some of these may not be new to you.');
    if (!items.length && (d.understood || got.pick)) say(d.hiddenSeen ? 'You have already seen everything that fits.' : d.unmatched?.length ? `Nothing found about “${d.unmatched.join('” and “').toLowerCase()}”. Try another word for it.` : 'Nothing fits all of that. Take one filter off.', d.hiddenSeen && d.spec ? 'Show what I have seen' : '', () => again({ ...d.spec, seen: 'yes' }));
    if (!items.length) return;
    if (d.partly != null) say(d.partly ? `Only ${d.partly === 1 ? 'the first one has' : `the first ${d.partly} have`} everything you asked for. The others have part of it.` : 'Nothing has everything you asked for. These have part of it.');
    if (d.unmatched?.length) say(`Nothing here matches “${d.unmatched.join('” or “').toLowerCase()}”. These fit the rest.`);
    const grid = make('div', { className: 'ais-grid' });
    items.forEach((it) => grid.appendChild(tile(it))); box.append(grid);
    if (d.hiddenSeen && d.spec) say(`${d.hiddenSeen} more fit, but you have seen ${d.hiddenSeen === 1 ? 'it' : 'them'}.`, 'Show', () => again({ ...d.spec, seen: 'yes' }));
    if (window.__nsScanImdb) window.__nsScanImdb();
  }
  // Watch together: only people who said yes, themselves, can be picked.
  const together = async () => {
    const seq = ++askSeq; got = null; input.value = ''; press();
    const mine = () => seq === askSeq && box.isConnected, wt = make('div', { className: 'wt' }), out = make('div');
    const x = make('button', { type: 'button', className: 'ais-close', 'data-nav': '' }, 'Close'); x.onclick = close;
    const bar = make('div', { className: 'ais-un wt-bar' }); bar.append(make('h2', {}, 'Watch together'), x);
    box.hidden = false; box.replaceChildren(bar, wt, out); tg.setAttribute('aria-pressed', 'true');
    const btn = (cls, text, fn) => { const b = make('button', { type: 'button', className: cls, 'data-nav': '' }, text); b.onclick = fn; return b; };
    const choose = async (on) => { const r = await send('/api/mine/choices', { name: 'together', on }); if (!mine()) return; if (r.error) wt.append(make('p', {}, r.error)); else together(); };
    wt.append(make('p', {}, 'Loading…'));
    const d = await send('/api/mine/together'); if (!mine()) return;
    wt.replaceChildren();
    if (d.error || !d.signedIn) { wt.append(make('p', {}, d.error || 'Sign in with your own account to use this.')); return; }
    if (!d.on) {
      wt.append(make('p', {}, 'Choose who you are watching with and get films and series that fit all of you and nobody has seen.'),
        make('p', {}, 'You have to join first, and others can then pick you too. They only see suggestions, never what you watched. But a title that is missing can hint that someone has seen it. You can stop at any time.'), btn('btn btn-accent', 'Join', () => choose(true)));
      return;
    }
    const leave = btn('wt-link', 'Stop taking part', () => choose(false));
    if (!d.people.length) { wt.append(make('p', {}, 'You are in. Nobody else has joined yet: they do it here, with the same button.'), leave); return; }
    const withWho = new Set(), kind = { media: '', library: false };
    const who = make('div', { className: 'wt-who', role: 'group', 'aria-label': 'Who is watching with you?' });
    const toggle = (host, label, get, set) => { const b = btn('', label, () => { set(); host.querySelectorAll('button').forEach((e) => e.setAttribute('aria-pressed', String(e.isOn()))); find.disabled = !withWho.size; }); b.isOn = get; b.setAttribute('aria-pressed', String(get())); host.append(b); };
    const find = btn('btn btn-accent', 'Find something', async () => {
      const run = ++askSeq; find.disabled = true; out.innerHTML = '<div class="ais-grid">' + skeletonCards(6) + '</div>';
      const r = await send('/api/mine/together', { with: [...withWho], ...kind });
      if (run !== askSeq || !box.isConnected) return;
      find.disabled = false; out.innerHTML = '';
      const say = (text) => out.append(make('div', { className: 'ais-msg' }, text));
      if (r.gone) return together();
      if (r.error) return say(r.error);
      if (r.unsure) say('Plex did not say everything that was watched, so one of you may have seen some of these.');
      if (!r.items.length) return say('Nothing fits all of you this way. Try without the filters.');
      const grid = make('div', { className: 'ais-grid' }); r.items.forEach((it) => grid.appendChild(tile(it))); out.append(grid);
      if (window.__nsScanImdb) window.__nsScanImdb();
    });
    find.disabled = true;
    for (const p of d.people) toggle(who, p.name, () => withWho.has(p.name), () => { if (withWho.has(p.name)) withWho.delete(p.name); else if (withWho.size < 4) withWho.add(p.name); });
    const kinds = make('div', { className: 'wt-who', role: 'group', 'aria-label': 'What' });
    for (const [v, t] of [['', 'Anything'], ['movie', 'Movies'], ['tv', 'Series']]) toggle(kinds, t, () => kind.media === v, () => { kind.media = v; });
    toggle(kinds, 'Only what is in the library', () => kind.library, () => { kind.library = !kind.library; });
    const last = make('div', { className: 'wt-go' }); last.append(find, leave);
    wt.append(make('p', {}, 'Who is watching with you?'), who, kinds, last);
  };
  const pick = (kind) => { input.value = ''; run({ pick: kind }, () => send('/api/discover/pick?kind=' + kind)); };
  for (const [kind, label] of PICKS) { const b = make('button', { type: 'button', 'data-nav': '', 'data-pick': kind }, label); b.onclick = () => pick(kind); row.append(b); }
  const tg = make('button', { type: 'button', 'data-nav': '' }, 'Watch together'); tg.onclick = together; row.prepend(tg);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const typed = input.value.trim(); if (!typed) { input.focus(); return; }
    // An answer to the AI's own question belongs to what was asked before it.
    const q = got?.data?.ask && got.q !== typed ? `${got.q}. ${typed}` : typed;
    input.blur();       // puts the phone's keyboard away
    ask(q);
  });
  if (got && got.token === tokenKey()) { if (got.data) { box.hidden = false; if (got.q) input.value = got.q; show(); } else got = null; } else got = null;
  press();
}

async function render() {
  injectStyles();
  const root = app(); if (!root) return;
  const seq = ++renderSeq;
  stopPolling();
  root.innerHTML = `<div id="aisView"><div class="ais-head"><div class="ais-title">AI Suggestions <span class="ais-badge" id="aisSrc">…</span></div></div><div id="aisFind"></div><div class="ais-sub" id="aisSub">Building your picks…</div><div class="ais-grid" id="aisGrid">${skeletonCards()}</div></div>`;

  finderBar(document.getElementById('aisFind'));

  // Paint what we showed last time while the request is in flight.
  let shown = '';
  if (last && last.token === tokenKey()) { paint(last.data); shown = signature(last.data); }

  const alive = () => seq === renderSeq && !!document.getElementById('aisView');
  let tries = 0;
  const load = async () => {
    const d = await api('/api/discover/ai-suggest');
    if (!alive()) return;
    if (d.error && !(d.items && d.items.length)) {
      // Keep whatever is already on screen; only say so if there is nothing.
      if (!shown) paintError(d.error);
      return;
    }
    const sig = signature(d);
    if (sig !== shown) { paint(d); shown = sig; }
    last = { token: tokenKey(), data: d };
    if (d.pending && ++tries < POLL_MAX) pollTimer = setTimeout(load, POLL_MS);
    else if (d.pending) paint({ ...d, pending: false });   // model never answered: drop the "refining" note
  };
  load();
}

function paintError(msg) {
  const src = document.getElementById('aisSrc'); const sub = document.getElementById('aisSub'); const grid = document.getElementById('aisGrid');
  if (!grid) return;
  src.textContent = 'offline'; sub.textContent = 'Could not load suggestions.';
  grid.innerHTML = `<div class="ais-empty" style="grid-column:1/-1"><h3>Something went wrong</h3><p>${escHTML(msg)}</p><button class="ais-cta" id="aisRetry">Try again</button></div>`;
  const b = document.getElementById('aisRetry'); if (b) b.onclick = render;
}

function paint(d) {
  const src = document.getElementById('aisSrc'); const sub = document.getElementById('aisSub'); const grid = document.getElementById('aisGrid');
  if (!src || !sub || !grid) return;
  const note = document.getElementById('aisPrivacy');
  if (note) { note.hidden = !d.aiConfigured; note.textContent = d.aiName ? `Your question goes to ${d.aiName}. Your name and what you watched do not.` : 'Your question stays on your own server.'; }
  const days = d.days || (d.tuning && d.tuning.historyDays) || 60;
  grid.innerHTML = '';

  if (!d.aiConfigured) {
    src.textContent = 'not set up'; sub.textContent = 'No AI provider configured.';
    grid.innerHTML = `<div class="ais-empty" style="grid-column:1/-1"><h3>Set up your AI brain</h3><p>The quick picks above work without AI. With an AI you also get ranked picks with reasons, and you can ask in your own words.</p><button class="ais-cta" id="aisCfg">Open Settings → AI suggestions</button></div>`;
    const b = document.getElementById('aisCfg'); if (b) b.onclick = () => document.getElementById('settingsBtn')?.click();
    return;
  }
  if (d.note === 'no-history') { src.textContent = d.source === 'ai' ? 'AI' : 'rules'; sub.textContent = `No plays in the last ${days} days yet — watch a few things in Plex.`; grid.innerHTML = `<div class="ais-empty" style="grid-column:1/-1"><h3>Nothing to learn from yet</h3><p>Watch a few movies or episodes and this fills with tailored picks.</p></div>`; return; }
  src.textContent = d.pending ? 'AI ranking…' : (d.source === 'ai' ? 'AI-ranked' : 'rule-based');
  src.classList.toggle('is-working', !!d.pending);
  sub.textContent = (d.basedOn && d.basedOn.length ? `Based on your last ${days} days: ${d.basedOn.join(', ')}` : `Tailored to your last ${days} days`)
    + (d.pending ? ' · quick picks shown — the AI is refining the order' : '');
  const items = d.items || [];
  if (!items.length) { grid.innerHTML = `<div class="ais-empty" style="grid-column:1/-1"><h3>No suggestions right now</h3><p>Try ⟳ refresh, or loosen the filters in Settings → AI suggestions.</p></div>`; return; }
  items.forEach((it) => grid.appendChild(tile(it)));
  if (window.__nsScanImdb) window.__nsScanImdb();   // ask imdb-badge to paint these
}
function isActive() { const b = document.querySelector('.nav-link[data-view="ai"]'); return b && b.classList.contains('active'); }
function init() {
  const btn = document.querySelector('.nav-link[data-view="ai"]');
  if (btn) btn.addEventListener('click', () => setTimeout(render, 0));
  const obs = new MutationObserver(() => {
    const here = !!document.getElementById('aisView');
    if (isActive() && !here) render();
    else if (!here) stopPolling();   // navigated away mid-rerank
  });
  obs.observe(app() || document.body, { childList: true, subtree: true });
  if (isActive() && !document.getElementById('aisView')) render();   // opened or refreshed straight on this page
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(init, 300));
else setTimeout(init, 300);


