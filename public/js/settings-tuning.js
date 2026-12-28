// settings-tuning.js — adds "AI Suggestions tuning" sliders to Settings → AI
// Brain: min rating, min votes, max candidates, history days, and an English-
// only toggle. Saves to config.aiTuning. Additive; watches the settings overlay.
function authHeaders() { const t = localStorage.getItem('nickseer_token'); return t ? { Authorization: 'Bearer ' + t } : {}; }

let current = { minRating: 6.2, minVotes: 80, maxCandidates: 50, historyDays: 60, englishOnly: false };

async function loadTuning() {
  try { const c = await fetch('/api/settings', { headers: authHeaders() }).then((r) => r.json()); if (c && c.aiTuning) current = { ...current, ...c.aiTuning }; } catch { /* keep defaults */ }
}

function sliderRow(id, label, hint, min, max, step, val, suffix) {
  return `<div class="st-row">
    <div class="st-lbl"><label for="${id}">${label}</label>${hint ? `<small>${hint}</small>` : ''}</div>
    <div class="st-ctl"><div class="st-range"><input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${val}"><output><span id="${id}-out">${val}</span>${suffix || ''}</output></div></div>
  </div>`;
}

async function inject() {
  const overlay = document.getElementById('settings');
  if (!overlay || overlay.classList.contains('hidden')) return;
  const body = document.getElementById('settingsBody'); if (!body) return;
  const seg = body.querySelector('[data-seg="ai.provider"]'); if (!seg) return;      // AI tab only
  if (document.getElementById('tuneWrap')) return;                                    // once
  await loadTuning();
  // The page may have changed, or a second run finished first, while loading.
  if (!body.contains(seg) || document.getElementById('tuneWrap')) return;

  const wrap = document.createElement('div');
  wrap.id = 'tuneWrap'; wrap.className = 'st-group';
  wrap.innerHTML = `
    <h4>What gets suggested</h4>
    <div class="st-box">
      ${sliderRow('tuneRating', 'Lowest rating', '', 0, 9, 0.1, current.minRating, '')}
      ${sliderRow('tuneVotes', 'Fewest votes', 'Higher means better known titles.', 0, 1000, 10, current.minVotes, '')}
      ${sliderRow('tuneMax', 'Titles to choose from', '', 20, 150, 5, current.maxCandidates, '')}
      ${sliderRow('tuneDays', 'Look back', 'How much of your watch history counts.', 14, 365, 1, current.historyDays, ' days')}
      <label class="st-row st-tog"><span class="st-lbl"><span class="st-t">English only</span><small>Ignores what you watched in other languages.</small></span><input type="checkbox" role="switch" class="st-sw" id="tuneEn" ${current.englishOnly ? 'checked' : ''}></label>
    </div>
    <div class="st-test"><button class="st-btn" id="tuneSave" type="button" data-nav>Save suggestions</button><span class="test-result" id="tuneMsg" role="status"></span></div>`;
  body.appendChild(wrap);

  const bind = (id) => { const el = document.getElementById(id); const out = document.getElementById(id + '-out'); el.addEventListener('input', () => { out.textContent = el.value; }); };
  ['tuneRating', 'tuneVotes', 'tuneMax', 'tuneDays'].forEach(bind);

  document.getElementById('tuneSave').addEventListener('click', async () => {
    const msg = document.getElementById('tuneMsg');
    const aiTuning = {
      minRating: Number(document.getElementById('tuneRating').value),
      minVotes: Number(document.getElementById('tuneVotes').value),
      maxCandidates: Number(document.getElementById('tuneMax').value),
      historyDays: Number(document.getElementById('tuneDays').value),
      englishOnly: document.getElementById('tuneEn').checked
    };
    try {
      const r = await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify({ aiTuning }) }).then((x) => x.json());
      if (r.ok) { msg.textContent = 'Saved. Refresh AI Suggestions to see the change.'; msg.className = 'test-result ok'; current = aiTuning; }
      else { msg.textContent = r.error || 'Could not save'; msg.className = 'test-result bad'; }
    } catch (e) { msg.textContent = e.message; msg.className = 'test-result bad'; }
  });
}

const obs = new MutationObserver(() => inject());
obs.observe(document.body, { childList: true, subtree: true });
setTimeout(inject, 500);
