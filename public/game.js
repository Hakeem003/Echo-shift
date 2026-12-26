'use strict';
/* ECHO SHIFT client — rendering, input, audio, progression.
   All gameplay truth lives on the server; this file only sends inputs. */
const $ = id => document.getElementById(id);
const SKINS = [
  { name: 'Cyan', color: '#38e1ff', level: 1 }, { name: 'Amber', color: '#ffb340', level: 1 },
  { name: 'Violet', color: '#c792ff', level: 2 }, { name: 'Mint', color: '#3dffb0', level: 3 },
  { name: 'Crimson', color: '#ff5470', level: 4 }, { name: 'Gold', color: '#ffd94d', level: 5 },
  { name: 'Ghost', color: '#e8f4ff', level: 7 }, { name: 'Void', color: '#7a5cff', level: 9 },
];
const ROLE_META = {
  navigator: { icon: '🧭', name: 'Navigator', color: '#38e1ff', desc: 'Echo Scan: reveal all routes' },
  engineer: { icon: '🔧', name: 'Engineer', color: '#ffb340', desc: 'Overcharge generator / patch suit' },
  scout: { icon: '👁', name: 'Scout', color: '#7dff6a', desc: 'Pulse: expose hidden threats' },
  controller: { icon: '🕹', name: 'Controller', color: '#c792ff', desc: 'Override doors + freeze sentries' },
};
const ACHIEVEMENTS = [
  { id: 'first_escape', icon: '🚀', name: 'First Escape', desc: 'Complete any mission', test: s => s.wins >= 1 },
  { id: 'veteran', icon: '🎖', name: 'Station Veteran', desc: 'Complete 5 missions', test: s => s.wins >= 5 },
  { id: 'campaign', icon: '🏆', name: 'Collapse Survivor', desc: 'Beat Mission 5', test: s => s.bestMission >= 5 },
  { id: 'endless3', icon: '♾', name: 'Echo Runner', desc: 'Reach Endless wave 3', test: s => s.bestWave >= 3 },
  { id: 'shards', icon: '✦', name: 'Shard Hunter', desc: 'Find 5 Echo Shards', test: s => s.shards >= 5 },
  { id: 'score', icon: '★', name: 'High Scorer', desc: 'Score 2,000 in one match', test: s => s.bestScore >= 2000 },
  { id: 'level5', icon: '⬆', name: 'Senior Engineer', desc: 'Reach level 5', test: s => levelOf(s.xp) >= 5 },
];
function levelOf(xp) { return Math.floor(Math.sqrt(xp / 120)) + 1; }
function xpForLevel(l) { return 120 * (l - 1) * (l - 1); }

const store = {
  get(k, d) { try { const v = localStorage.getItem('echoshift_' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('echoshift_' + k, JSON.stringify(v)); } catch (e) {} },
};
let profile = store.get('profile', { name: '', skin: 0, role: 'navigator' });
let stats = store.get('stats', { xp: 0, wins: 0, losses: 0, bestMission: 0, bestWave: 0, bestScore: 0, shards: 0, games: 0, achievements: [] });
let settings = store.get('settings', { music: 45, sfx: 80, mute: false, quality: true, shake: true });

/* ---------------- Audio (all synthesized, no asset files) ---------------- */
const AudioEngine = {
  ctx: null, musicGain: null, sfxGain: null, musicTimer: null, step: 0,
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.musicGain = this.ctx.createGain(); this.musicGain.connect(this.ctx.destination);
    this.sfxGain = this.ctx.createGain(); this.sfxGain.connect(this.ctx.destination);
    this.applySettings();
    this.startMusic();
  },
  applySettings() {
    if (!this.ctx) return;
    this.musicGain.gain.value = settings.mute ? 0 : (settings.music / 100) * 0.16;
    this.sfxGain.gain.value = settings.mute ? 0 : (settings.sfx / 100) * 0.5;
  },
  tone(freq, dur, type, vol, slideTo, dest) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(vol || 0.2, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(dest || this.sfxGain);
    o.start(t); o.stop(t + dur + 0.02);
  },
  noise(dur, vol, freq) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const len = this.ctx.sampleRate * dur;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource(); src.buffer = buf;
    const f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq || 800;
    const g = this.ctx.createGain(); g.gain.value = vol || 0.2;
    src.connect(f); f.connect(g); g.connect(this.sfxGain); src.start(t);
  },
  startMusic() {
    const scale = [110, 130.81, 164.81, 196, 220, 261.63, 329.63, 392];
    const pattern = [0, 2, 4, 2, 5, 4, 2, 1, 0, 2, 4, 7, 5, 4, 2, 1];
    const tick = () => {
      if (!this.ctx) return;
      const intense = state && state.phase === 'playing';
      const note = scale[pattern[this.step % pattern.length]] * (intense ? 2 : 1);
      this.tone(note, intense ? 0.32 : 0.7, 'triangle', 0.5, null, this.musicGain);
      if (this.step % 8 === 0) this.tone(55, 2.4, 'sine', 0.8, null, this.musicGain); // station hum
      if (intense && this.step % 4 === 2) this.noise(0.05, 0.05, 3000);
      this.step++;
      this.musicTimer = setTimeout(tick, intense ? 240 : 460);
    };
    tick();
  },
  sfx(name) {
    if (!this.ctx) return;
    switch (name) {
      case 'click': this.tone(660, 0.07, 'square', 0.08); break;
      case 'core': this.tone(880, 0.18, 'sine', 0.25, 1320); setTimeout(() => this.tone(1760, 0.22, 'sine', 0.18), 90); break;
      case 'generator': this.tone(196, 0.5, 'sawtooth', 0.12, 392); this.noise(0.3, 0.06, 1200); break;
      case 'shift': this.tone(1200, 0.7, 'sawtooth', 0.14, 180); this.noise(0.6, 0.12, 500); break;
      case 'alarm': this.tone(740, 0.16, 'square', 0.12); setTimeout(() => this.tone(740, 0.16, 'square', 0.12), 200); break;
      case 'hurt': this.tone(220, 0.15, 'sawtooth', 0.18, 110); break;
      case 'downed': this.tone(440, 0.6, 'sine', 0.22, 110); break;
      case 'revived': this.tone(523, 0.2, 'sine', 0.2); setTimeout(() => this.tone(784, 0.3, 'sine', 0.2), 140); break;
      case 'ability': this.tone(520, 0.25, 'triangle', 0.2, 1040); break;
      case 'dash': this.noise(0.16, 0.1, 2400); break;
      case 'ping': this.tone(1560, 0.12, 'sine', 0.15); break;
      case 'victory': [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => this.tone(f, 0.45, 'triangle', 0.25), i * 160)); break;
      case 'defeat': [392, 330, 262, 196].forEach((f, i) => setTimeout(() => this.tone(f, 0.5, 'triangle', 0.22), i * 200)); break;
      case 'join': this.tone(784, 0.14, 'sine', 0.14, 1046); break;
      case 'shard': this.tone(2093, 0.35, 'sine', 0.16, 2637); break;
      case 'medkit': this.tone(659, 0.2, 'sine', 0.18, 988); break;
    }
  },
};

/* ---------------- Networking ---------------- */
let ws = null, myId = null, roomCode = null, roomToken = null;
let lobby = null, state = null, mapData = null;
let autoStartSolo = false, resultAwarded = false, reconnectTimer = null, intentionalLeave = false;
const renderPos = new Map(); // id -> smoothed {x,y}
let particles = [], pings = [], shake = 0, briefingShownFor = null;

function wsUrl() {
  // When the client is hosted separately from the game server (e.g. the
  // itch.io embed), config.js sets ECHO_SHIFT_SERVER to the server's URL.
  const ext = window.ECHO_SHIFT_SERVER;
  if (ext) return ext.replace(/^http/, 'ws').replace(/\/$/, '') + '/ws';
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return proto + '//' + location.host + '/ws';
}
function connect(onOpen) {
  if (ws && ws.readyState <= 1) { if (onOpen && ws.readyState === 1) onOpen(); else if (onOpen) ws.addEventListener('open', onOpen, { once: true }); return; }
  ws = new WebSocket(wsUrl());
  ws.onopen = () => { $('conn-banner').classList.add('hidden'); if (onOpen) onOpen(); };
  ws.onmessage = ev => { try { handleMessage(JSON.parse(ev.data)); } catch (e) {} };
  ws.onclose = () => {
    if (intentionalLeave) return;
    if (roomCode && roomToken) {
      $('conn-banner').classList.remove('hidden');
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => connect(() => send({ t: 'rejoin', code: roomCode, token: roomToken })), 1800);
    }
  };
  ws.onerror = () => { try { ws.close(); } catch (e) {} };
}
function send(obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }

function handleMessage(msg) {
  switch (msg.t) {
    case 'joined':
      myId = msg.you; roomCode = msg.code; roomToken = msg.token;
      store.set('seat', { code: roomCode, token: roomToken });
      showScreen('lobby');
      break;
    case 'init': mapData = msg.map; break;
    case 'lobby':
      lobby = msg;
      if (msg.phase === 'lobby' && !$('screen-results').classList.contains('hidden') === false) {}
      if (msg.phase === 'lobby' && state && (state.phase === 'won' || state.phase === 'lost')) {
        state = null; showScreen('lobby');
      }
      renderLobby();
      if (autoStartSolo && msg.hostId === myId && msg.phase === 'lobby') {
        autoStartSolo = false;
        send({ t: 'ready', ready: true });
        setTimeout(() => send({ t: 'start' }), 150);
      }
      break;
    case 'state': onState(msg); break;
    case 'notice': toast(msg.msg); AudioEngine.sfx('join'); break;
    case 'chat': addChat(msg.from, msg.msg); break;
    case 'ping': pings.push({ x: msg.x, y: msg.y, from: msg.from, until: performance.now() + 4000 }); AudioEngine.sfx('ping'); break;
    case 'error':
      if (!$('screen-lobby').classList.contains('hidden')) $('lobby-error').textContent = msg.msg;
      else $('menu-error').textContent = msg.msg;
      if (msg.msg.includes('no longer exists') || msg.msg.includes('restore your seat')) {
        roomCode = null; roomToken = null; store.set('seat', null);
        $('conn-banner').classList.add('hidden'); showScreen('menu');
      }
      break;
  }
}

function onState(s) {
  const prevPhase = state && state.phase;
  state = s;
  for (const ev of s.events || []) handleEvent(ev);
  if (s.phase === 'countdown' && briefingShownFor !== s.objective + s.wave) {
    briefingShownFor = s.objective + s.wave;
    $('briefing-title').textContent = lobby && lobby.mode === 'endless' ? 'Endless Survival' : 'Mission ' + (lobby ? lobby.mission : 1);
    $('briefing-text').textContent = s.objective;
    $('briefing-crew').innerHTML = s.players.map(p =>
      '<div>' + ROLE_META[p.role].icon + ' <b>' + esc(p.name) + '</b> — ' + ROLE_META[p.role].name +
      (p.abilities.length > 1 ? ' <span style="color:#8fb3cc">(+ ' + p.abilities.slice(1).map(a => ROLE_META[a].name).join(', ') + ' abilities)</span>' : '') + '</div>').join('');
    showScreen('briefing');
    $('hud').classList.remove('hidden');
  }
  if (s.phase === 'playing' && prevPhase !== 'playing') { showScreen(null); $('hud').classList.remove('hidden'); resultAwarded = false; }
  if ((s.phase === 'won' || s.phase === 'lost') && prevPhase !== s.phase) showResults(s);
  updateHud(s);
}

function handleEvent(ev) {
  switch (ev.type) {
    case 'briefing': $('briefing-title').textContent = ev.name; $('briefing-text').textContent = ev.brief; break;
    case 'shift': toast(ev.msg, 'warn'); AudioEngine.sfx('shift'); shake = settings.shake ? 14 : 0; spawnShiftParticles(); break;
    case 'core': toast(ev.msg); AudioEngine.sfx('core'); break;
    case 'generator': toast(ev.msg); AudioEngine.sfx('generator'); break;
    case 'extraction': toast(ev.msg, 'warn'); AudioEngine.sfx('alarm'); break;
    case 'ability': toast(ev.msg); AudioEngine.sfx('ability'); break;
    case 'downed': toast(ev.msg, 'bad'); AudioEngine.sfx('downed'); break;
    case 'revived': toast(ev.msg); AudioEngine.sfx('revived'); break;
    case 'respawn': toast(ev.msg, 'warn'); break;
    case 'wave': toast(ev.msg, 'warn'); AudioEngine.sfx('alarm'); briefingShownFor = null; break;
    case 'shard': toast(ev.msg); AudioEngine.sfx('shard'); break;
    case 'medkit': toast(ev.msg); AudioEngine.sfx('medkit'); break;
    case 'hurt': if (ev.id === myId) { AudioEngine.sfx('hurt'); $('vignette').classList.add('hurt'); setTimeout(() => $('vignette').classList.remove('hurt'), 220); if (settings.shake) shake = Math.max(shake, 5); } break;
    case 'dash': if (ev.id === myId) AudioEngine.sfx('dash'); break;
    case 'start': toast(ev.msg); AudioEngine.sfx('alarm'); break;
  }
}

function showResults(s) {
  const r = s.result;
  if (!r) return;
  AudioEngine.sfx(r.won ? 'victory' : 'defeat');
  $('results-title').textContent = r.won ? '🚀 Crew Escaped!' : '💥 Station Lost';
  $('results-reason').textContent = r.reason;
  $('results-stats').innerHTML = '<table>' +
    row('Score', r.score) + row('XP earned', '+' + r.xp) +
    (r.mode === 'endless' ? row('Wave reached', r.wave) : row('Time to spare', fmtTime(r.timeLeft))) +
    row('Echo Shards found', r.shards) + '</table>';
  const isHost = lobby && lobby.hostId === myId;
  $('btn-again').classList.toggle('hidden', !isHost);
  $('results-wait').classList.toggle('hidden', isHost);
  showScreen('results');
  if (!resultAwarded) {
    resultAwarded = true;
    const beforeLevel = levelOf(stats.xp);
    stats.xp += r.xp; stats.games++;
    if (r.won) { stats.wins++; if (r.mode === 'campaign') stats.bestMission = Math.max(stats.bestMission, r.mission); }
    else stats.losses++;
    if (r.mode === 'endless') stats.bestWave = Math.max(stats.bestWave, r.wave);
    stats.bestScore = Math.max(stats.bestScore, r.score);
    stats.shards += r.shards;
    const unlocks = [];
    const afterLevel = levelOf(stats.xp);
    if (afterLevel > beforeLevel) {
      unlocks.push('⬆ Level ' + afterLevel + '!');
      SKINS.forEach(sk => { if (sk.level > beforeLevel && sk.level <= afterLevel) unlocks.push('🎨 New suit unlocked: ' + sk.name); });
    }
    for (const a of ACHIEVEMENTS) {
      if (!stats.achievements.includes(a.id) && a.test(stats)) { stats.achievements.push(a.id); unlocks.push(a.icon + ' Achievement: ' + a.name); }
    }
    store.set('stats', stats);
    $('results-unlocks').innerHTML = unlocks.join('<br>');
    renderProfile();
  }
  function row(k, v) { return '<tr><td>' + k + '</td><td>' + v + '</td></tr>'; }
}

/* ---------------- UI helpers ---------------- */
function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function fmtTime(sec) { return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); }
const SCREENS = ['menu', 'howto', 'progress', 'settings', 'lobby', 'briefing', 'pause', 'results'];
let settingsReturn = 'menu';
function showScreen(name) {
  for (const s of SCREENS) $('screen-' + s).classList.toggle('hidden', s !== name);
  if (name === 'menu') $('hud').classList.add('hidden');
}
function toast(text, kind) {
  const el = document.createElement('div');
  el.className = 'toast' + (kind ? ' ' + kind : '');
  el.textContent = text;
  const box = $('toasts');
  box.appendChild(el);
  while (box.children.length > 3) box.removeChild(box.firstChild);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .4s'; setTimeout(() => el.remove(), 420); }, 4200);
}
function addChat(from, msg) {
  const log = $('chat-log');
  const div = document.createElement('div');
  div.innerHTML = '<b>' + esc(from) + ':</b> ' + esc(msg);
  log.appendChild(div);
  while (log.children.length > 5) log.removeChild(log.firstChild);
  setTimeout(() => { if (div.parentNode) div.remove(); }, 9000);
}
function renderProfile() {
  const lvl = levelOf(stats.xp);
  $('profile-line').textContent = 'Level ' + lvl + ' Engineer • ' + stats.xp + ' XP • ' + stats.wins + ' escapes';
  // skin picker
  const picker = $('skin-picker');
  picker.innerHTML = '';
  SKINS.forEach((sk, i) => {
    const d = document.createElement('div');
    d.className = 'skin-dot' + (profile.skin === i ? ' selected' : '') + (lvl < sk.level ? ' locked' : '');
    d.style.background = sk.color;
    d.title = sk.name + (lvl < sk.level ? ' (unlocks at level ' + sk.level + ')' : '');
    d.onclick = () => { if (lvl >= sk.level) { profile.skin = i; store.set('profile', profile); renderProfile(); AudioEngine.init(); AudioEngine.sfx('click'); } };
    picker.appendChild(d);
  });
}
function renderProgress() {
  const lvl = levelOf(stats.xp);
  const next = xpForLevel(lvl + 1);
  $('progress-body').innerHTML =
    '<table>' +
    '<tr><td>Level</td><td>' + lvl + ' (' + stats.xp + ' / ' + next + ' XP)</td></tr>' +
    '<tr><td>Missions escaped</td><td>' + stats.wins + '</td></tr>' +
    '<tr><td>Missions lost</td><td>' + stats.losses + '</td></tr>' +
    '<tr><td>Highest campaign mission beaten</td><td>' + (stats.bestMission || '—') + '</td></tr>' +
    '<tr><td>Best Endless wave</td><td>' + (stats.bestWave || '—') + '</td></tr>' +
    '<tr><td>Best score</td><td>' + stats.bestScore + '</td></tr>' +
    '<tr><td>Echo Shards found</td><td>' + stats.shards + '</td></tr></table>' +
    '<h3>Achievements</h3>' +
    ACHIEVEMENTS.map(a => '<div class="ach' + (stats.achievements.includes(a.id) ? '' : ' locked') + '"><span style="font-size:22px">' + a.icon + '</span><div><b>' + a.name + '</b><br><span style="color:#8fb3cc">' + a.desc + '</span></div></div>').join('');
}

/* ---------------- Lobby ---------------- */
function renderLobby() {
  if (!lobby) return;
  $('room-code').textContent = lobby.code;
  const isHost = lobby.hostId === myId;
  const me = lobby.players.find(p => p.id === myId);
  const box = $('lobby-players');
  box.innerHTML = '';
  for (let i = 0; i < 4; i++) {
    const p = lobby.players[i];
    const div = document.createElement('div');
    if (!p) { div.className = 'slot empty'; div.textContent = 'Waiting for engineer…'; }
    else {
      div.className = 'slot';
      div.innerHTML = '<div class="pname"><span style="color:' + SKINS[p.skin].color + '">●</span> ' + esc(p.name) +
        (p.isHost ? ' 👑' : '') + (p.id === myId ? ' (you)' : '') + '</div>' +
        '<div class="pmeta">' + (p.rolePref ? ROLE_META[p.rolePref].icon + ' ' + ROLE_META[p.rolePref].name : 'No role chosen') +
        ' • ' + (!p.connected ? '⚠ disconnected' : p.ready ? '<span class="ready-tag">READY</span>' : '<span class="notready-tag">not ready</span>') + '</div>';
    }
    box.appendChild(div);
  }
  // role picker
  const rp = $('role-picker');
  rp.innerHTML = '';
  for (const [key, meta] of Object.entries(ROLE_META)) {
    const takenBy = lobby.players.find(p => p.id !== myId && p.rolePref === key);
    const card = document.createElement('div');
    card.className = 'role-card' + (me && me.rolePref === key ? ' selected' : '') + (takenBy ? ' taken' : '');
    card.innerHTML = '<span class="ricon">' + meta.icon + '</span><b style="color:' + meta.color + '">' + meta.name + '</b>' +
      '<div style="color:#8fb3cc;font-size:11px;margin-top:3px">' + meta.desc + '</div>' +
      (takenBy ? '<div style="font-size:11px">taken by ' + esc(takenBy.name) + '</div>' : '');
    card.onclick = () => { profile.role = key; store.set('profile', profile); send({ t: 'role', role: key }); AudioEngine.sfx('click'); };
    rp.appendChild(card);
  }
  $('host-controls').classList.toggle('hidden', !isHost);
  document.querySelectorAll('#mode-picker .chip').forEach(c => c.classList.toggle('selected', c.dataset.mode === lobby.mode));
  const mp = $('mission-picker');
  mp.innerHTML = '';
  mp.classList.toggle('hidden', lobby.mode !== 'campaign');
  for (const m of lobby.missions) {
    const b = document.createElement('button');
    b.className = 'chip' + (lobby.mission === m.n ? ' selected' : '');
    b.textContent = m.name.replace('Mission ', 'M');
    b.title = m.brief;
    b.onclick = () => send({ t: 'config', mode: lobby.mode, mission: m.n });
    mp.appendChild(b);
  }
  $('btn-start').classList.toggle('hidden', !isHost);
  $('btn-ready').textContent = me && me.ready ? '✓ READY (tap to unready)' : 'READY';
  const connected = lobby.players.filter(p => p.connected);
  const allReady = connected.every(p => p.ready);
  $('lobby-status').textContent =
    lobby.mode === 'solo' ? 'Solo Training: AI engineers VEGA and ORIN will crew with you.' :
    connected.length < 2 ? 'Share the room code or invite link — co-op needs at least 2 engineers.' :
    allReady ? (isHost ? 'Crew ready. Launch when you are!' : 'Crew ready — waiting for the host to launch.') :
    'Waiting for everyone to press READY…';
}

/* ---------------- Input ---------------- */
const keys = {};
let joyVec = { x: 0, y: 0 }, touchInteract = false;
const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
function currentInput() {
  let x = joyVec.x, y = joyVec.y;
  if (keys['a'] || keys['arrowleft']) x -= 1;
  if (keys['d'] || keys['arrowright']) x += 1;
  if (keys['w'] || keys['arrowup']) y -= 1;
  if (keys['s'] || keys['arrowdown']) y += 1;
  const m = Math.hypot(x, y);
  if (m > 1) { x /= m; y /= m; }
  return { x, y, interact: !!keys['e'] || touchInteract };
}
setInterval(() => {
  if (state && state.phase === 'playing') {
    const i = currentInput();
    send({ t: 'input', x: Math.round(i.x * 100) / 100, y: Math.round(i.y * 100) / 100, interact: i.interact });
  }
}, 50);

function myPlayer() { return state && state.players.find(p => p.id === myId); }
function useBestAbility() {
  const me = myPlayer();
  if (!me) return;
  const order = ['scout', 'controller', 'engineer', 'navigator'];
  const role = order.find(r => me.abilities.includes(r) && (me.cds[r] || 0) === 0);
  if (role) send({ t: 'ability', role });
  else toast('Ability recharging…');
}
window.addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  if (document.activeElement && document.activeElement.tagName === 'INPUT') {
    if (k === 'enter' && document.activeElement.id === 'chat-input') {
      const v = $('chat-input').value.trim();
      if (v) send({ t: 'chat', msg: v });
      $('chat-input').value = '';
      $('chat-input-wrap').classList.add('hidden');
      document.activeElement.blur();
    }
    if (k === 'escape') { $('chat-input-wrap').classList.add('hidden'); document.activeElement.blur(); }
    return;
  }
  keys[k] = true;
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  if (!state || state.phase !== 'playing') return;
  if (k === 'q') useBestAbility();
  if (k === '1') send({ t: 'ability', role: 'navigator' });
  if (k === '2') send({ t: 'ability', role: 'engineer' });
  if (k === '3') send({ t: 'ability', role: 'scout' });
  if (k === '4') send({ t: 'ability', role: 'controller' });
  if (k === 'shift' || k === ' ') send({ t: 'dash' });
  if (k === 'f') { const me = myPlayer(); if (me) send({ t: 'ping', x: me.x, y: me.y }); }
  if (k === 'enter') { $('chat-input-wrap').classList.remove('hidden'); $('chat-input').focus(); }
  if (k === 'escape') showScreen($('screen-pause').classList.contains('hidden') ? 'pause' : null);
});
window.addEventListener('keyup', e => { keys[e.key.toLowerCase()] = false; });

/* Touch joystick */
function setupTouch() {
  if (!isTouch) return;
  $('touch-ui').classList.remove('hidden');
  const joy = $('joystick'), knob = $('joystick-knob');
  let joyId = null;
  const setKnob = (dx, dy) => { knob.style.transform = 'translate(calc(-50% + ' + dx + 'px), calc(-50% + ' + dy + 'px))'; };
  joy.addEventListener('touchstart', e => { joyId = e.changedTouches[0].identifier; e.preventDefault(); }, { passive: false });
  window.addEventListener('touchmove', e => {
    for (const t of e.changedTouches) {
      if (t.identifier !== joyId) continue;
      const r = joy.getBoundingClientRect();
      let dx = t.clientX - (r.left + r.width / 2), dy = t.clientY - (r.top + r.height / 2);
      const m = Math.hypot(dx, dy), max = 44;
      if (m > max) { dx = dx / m * max; dy = dy / m * max; }
      joyVec = { x: dx / max, y: dy / max };
      if (Math.hypot(joyVec.x, joyVec.y) < 0.15) joyVec = { x: 0, y: 0 };
      setKnob(dx, dy);
    }
  }, { passive: false });
  const endJoy = e => {
    for (const t of e.changedTouches) if (t.identifier === joyId) { joyId = null; joyVec = { x: 0, y: 0 }; setKnob(0, 0); }
  };
  window.addEventListener('touchend', endJoy);
  window.addEventListener('touchcancel', endJoy);
  const bind = (id, down, up) => {
    const el = $(id);
    el.addEventListener('touchstart', e => { e.preventDefault(); down(); }, { passive: false });
    if (up) el.addEventListener('touchend', e => { e.preventDefault(); up(); }, { passive: false });
  };
  bind('btn-interact', () => { touchInteract = true; }, () => { touchInteract = false; });
  bind('btn-ability', useBestAbility);
  bind('btn-dash', () => send({ t: 'dash' }));
  bind('btn-ping', () => { const me = myPlayer(); if (me) send({ t: 'ping', x: me.x, y: me.y }); });
}

/* ---------------- HUD ---------------- */
function updateHud(s) {
  $('objective').textContent = (lobby && lobby.mode === 'endless' ? 'Wave ' + s.wave + ' — ' : '') + s.objective;
  const ct = $('collapse-timer');
  ct.textContent = '⏱ ' + fmtTime(s.timeLeft);
  ct.classList.toggle('danger', s.timeLeft <= 45);
  const st = $('shift-timer');
  st.textContent = '◈ SHIFT ' + s.shiftIn;
  st.classList.toggle('danger', s.shiftIn <= 5);
  $('score').textContent = '★ ' + s.score;
  $('countdown').classList.toggle('hidden', s.phase !== 'countdown');
  if (s.phase === 'countdown') $('countdown').textContent = s.countdown;
  // crew cards
  $('crew-list').innerHTML = s.players.map(p =>
    '<div class="crew-card' + (p.downed ? ' downed' : '') + '">' +
    ROLE_META[p.role].icon + ' <b>' + esc(p.name) + '</b>' + (p.isBot ? ' 🤖' : '') + (!p.connected ? ' ⚠' : '') +
    (p.downed ? ' — DOWN ' + p.bleed + 's' : '') +
    '<div class="hpbar"><div class="hpfill" style="width:' + p.hp + '%;background:' + (p.hp > 50 ? '#7dff6a' : p.hp > 25 ? '#ffb340' : '#ff5470') + '"></div></div></div>').join('');
  // interact prompt
  const me = myPlayer();
  const prompt = $('interact-prompt');
  let text = '';
  if (me && !me.downed && s.phase === 'playing') {
    const gen = s.gens.find(g => !g.done && Math.hypot(g.x - me.x, g.y - me.y) < 1.7);
    const mate = s.players.find(p => p.downed && p.id !== myId && Math.hypot(p.x - me.x, p.y - me.y) < 1.7);
    if (mate) text = (isTouch ? 'Hold USE' : 'Hold E') + ' to revive ' + mate.name;
    else if (gen) text = (isTouch ? 'Hold USE' : 'Hold E') + ' to repair generator (' + Math.round(gen.progress * 100) + '%)';
    else if (s.extractionOpen && Math.hypot(mapData.extraction.x - me.x, mapData.extraction.y - me.y) < mapData.extraction.r)
      text = 'Extraction charging… ' + Math.round(s.extractionProgress * 100) + '% — whole crew must be here!';
  }
  if (me && me.downed) text = 'You are down! A teammate must revive you (' + me.bleed + 's)';
  prompt.textContent = text;
  prompt.classList.toggle('hidden', !text);
  renderAbilityBar(s, me);
}
let abilityBar = null;
function renderAbilityBar(s, me) {
  if (!abilityBar) {
    abilityBar = document.createElement('div');
    abilityBar.id = 'ability-bar';
    $('hud').appendChild(abilityBar);
  }
  if (!me || s.phase !== 'playing') { abilityBar.innerHTML = ''; return; }
  abilityBar.innerHTML = me.abilities.map((role, i) => {
    const cd = me.cds[role] || 0;
    return '<button data-role="' + role + '" title="' + ROLE_META[role].desc + '" style="width:58px;height:58px;border-radius:14px;border:2px solid ' +
      (cd ? '#335' : ROLE_META[role].color) + ';background:rgba(10,20,44,.88);color:#fff;font-size:22px;cursor:pointer;opacity:' + (cd ? 0.55 : 1) + '">' +
      ROLE_META[role].icon + (cd ? '<div style="font-size:12px;font-weight:800">' + cd + 's</div>' : '<div style="font-size:10px;color:#8fb3cc">' + (isTouch ? '' : 'Q') + '</div>') + '</button>';
  }).join('') +
    '<button data-role="__dash" title="Dash (Shift)" style="width:58px;height:58px;border-radius:14px;border:2px solid ' + (me.dashReady ? '#38e1ff' : '#335') +
    ';background:rgba(10,20,44,.88);color:#fff;font-size:22px;cursor:pointer;opacity:' + (me.dashReady ? 1 : 0.55) + '">💨<div style="font-size:10px;color:#8fb3cc">dash</div></button>';
  abilityBar.querySelectorAll('button').forEach(b => {
    b.onclick = () => { if (b.dataset.role === '__dash') send({ t: 'dash' }); else send({ t: 'ability', role: b.dataset.role }); };
  });
}

/* ---------------- Rendering ---------------- */
const canvas = $('game'), ctx = canvas.getContext('2d');
let view = { w: 0, h: 0, tile: 48, camX: 16, camY: 11 };
const stars = Array.from({ length: 160 }, () => ({ x: Math.random(), y: Math.random(), r: Math.random() * 1.6 + 0.4, tw: Math.random() * 6.28 }));
function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = innerWidth * dpr; canvas.height = innerHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  view.w = innerWidth; view.h = innerHeight;
  view.tile = view.h > view.w
    ? Math.max(30, Math.min(56, view.w / 10.5))   // portrait: show ~10.5 tiles across
    : Math.max(30, Math.min(64, Math.max(view.w / 17, view.h / 11.5)));
}
window.addEventListener('resize', resize); resize();

function spawnParticles(x, y, color, n, speed) {
  if (!settings.quality) return;
  for (let i = 0; i < n; i++) {
    const a = Math.random() * 6.28, v = (0.4 + Math.random()) * (speed || 1.6);
    particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 0.6, life: 0.7 + Math.random() * 0.6, t: 0, color, r: 0.05 + Math.random() * 0.07 });
  }
}
function spawnShiftParticles() {
  const me = myPlayer();
  if (me) spawnParticles(me.x, me.y, '#c792ff', 46, 3.2);
}
function smoothed(p) {
  let r = renderPos.get(p.id);
  if (!r) { r = { x: p.x, y: p.y }; renderPos.set(p.id, r); }
  r.x += (p.x - r.x) * 0.35; r.y += (p.y - r.y) * 0.35;
  if (Math.hypot(p.x - r.x, p.y - r.y) > 4) { r.x = p.x; r.y = p.y; }
  return r;
}

function draw(now) {
  requestAnimationFrame(draw);
  const t = now / 1000;
  // background: space + nebula
  const grad = ctx.createRadialGradient(view.w / 2, view.h * 0.35, 80, view.w / 2, view.h / 2, Math.max(view.w, view.h));
  grad.addColorStop(0, '#0d1b3d'); grad.addColorStop(0.55, '#070b18'); grad.addColorStop(1, '#03050c');
  ctx.fillStyle = grad; ctx.fillRect(0, 0, view.w, view.h);
  for (const s of stars) {
    ctx.globalAlpha = 0.35 + 0.35 * Math.sin(t * 1.4 + s.tw);
    ctx.fillStyle = '#cfeaff';
    ctx.beginPath(); ctx.arc(s.x * view.w, s.y * view.h, s.r, 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 1;
  if (!mapData || !state || (state.phase === 'lobby')) { drawMenuBackdrop(t); return; }

  const me = myPlayer();
  const focus = me ? smoothed(me) : { x: 16, y: 11 };
  view.camX += (focus.x - view.camX) * 0.12;
  view.camY += (focus.y - view.camY) * 0.12;
  const T = view.tile;
  const halfW = view.w / T / 2, halfH = view.h / T / 2;
  view.camX = Math.max(halfW - 1, Math.min(mapData.w - halfW + 1, view.camX));
  view.camY = Math.max(halfH - 1, Math.min(mapData.h - halfH + 1, view.camY));
  if (mapData.w < halfW * 2) view.camX = mapData.w / 2;
  if (mapData.h < halfH * 2) view.camY = mapData.h / 2;
  let shX = 0, shY = 0;
  if (shake > 0.3) { shX = (Math.random() - 0.5) * shake; shY = (Math.random() - 0.5) * shake; shake *= 0.88; }
  const ox = view.w / 2 - view.camX * T + shX, oy = view.h / 2 - view.camY * T + shY;
  const X = wx => ox + wx * T, Y = wy => oy + wy * T;

  // floor
  for (const sec of mapData.sectors) {
    const lowG = state.gravitySector === sec.id;
    ctx.fillStyle = lowG ? 'rgba(90,50,160,0.5)' : (sec.id % 2 ? '#101c36' : '#0d1830');
    ctx.fillRect(X(sec.x0), Y(sec.y0), (sec.x1 - sec.x0 + 1) * T, (sec.y1 - sec.y0 + 1) * T);
    ctx.fillStyle = 'rgba(140,200,255,0.28)';
    ctx.font = '700 ' + Math.max(10, T * 0.24) + 'px system-ui';
    ctx.fillText(sec.name.toUpperCase() + (lowG ? ' • LOW-G' : ''), X(sec.x0) + 8, Y(sec.y0) + T * 0.42);
  }
  ctx.strokeStyle = 'rgba(90,160,230,0.10)'; ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= mapData.w; x++) { ctx.moveTo(X(x), Y(0)); ctx.lineTo(X(x), Y(mapData.h)); }
  for (let y = 0; y <= mapData.h; y++) { ctx.moveTo(X(0), Y(y)); ctx.lineTo(X(mapData.w), Y(y)); }
  ctx.stroke();

  // extraction pad
  const ex = mapData.extraction;
  const open = state.extractionOpen;
  ctx.save();
  ctx.globalAlpha = 0.75 + 0.25 * Math.sin(t * 4);
  ctx.strokeStyle = open ? '#7dff6a' : '#ff5470'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(X(ex.x), Y(ex.y), ex.r * T, 0, 6.29); ctx.stroke();
  ctx.fillStyle = open ? 'rgba(80,255,120,0.13)' : 'rgba(255,60,90,0.10)';
  ctx.fill();
  ctx.restore();
  ctx.font = (T * 0.62) + 'px system-ui'; ctx.textAlign = 'center';
  ctx.fillText(open ? '🚀' : '🔒', X(ex.x), Y(ex.y) + T * 0.22);
  if (state.extractionProgress > 0) {
    ctx.strokeStyle = '#7dff6a'; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.arc(X(ex.x), Y(ex.y), ex.r * T + 8, -1.57, -1.57 + state.extractionProgress * 6.29); ctx.stroke();
  }
  ctx.textAlign = 'left';

  // vents
  for (const v of state.vents) {
    ctx.fillStyle = v.active ? 'rgba(255,90,40,0.85)' : 'rgba(70,90,120,0.7)';
    roundRect(X(v.x - 0.38), Y(v.y - 0.38), T * 0.76, T * 0.76, 8); ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    for (let i = -1; i <= 1; i++) { ctx.beginPath(); ctx.moveTo(X(v.x - 0.3), Y(v.y + i * 0.18)); ctx.lineTo(X(v.x + 0.3), Y(v.y + i * 0.18)); ctx.stroke(); }
    if (v.active && settings.quality && Math.random() < 0.35)
      particles.push({ x: v.x + (Math.random() - 0.5) * 0.5, y: v.y, vx: 0, vy: -1.6 - Math.random(), life: 0.55, t: 0, color: Math.random() < 0.5 ? '#ff8c42' : '#ffc46b', r: 0.09 });
  }

  // pickups
  for (const m of state.medkits) {
    ctx.fillStyle = '#f4f8ff'; roundRect(X(m.x - 0.26), Y(m.y - 0.26), T * 0.52, T * 0.52, 6); ctx.fill();
    ctx.fillStyle = '#ff3355';
    ctx.fillRect(X(m.x - 0.07), Y(m.y - 0.2), T * 0.14, T * 0.4);
    ctx.fillRect(X(m.x - 0.2), Y(m.y - 0.07), T * 0.4, T * 0.14);
  }
  for (const sh of state.shards) drawDiamond(X(sh.x), Y(sh.y) + Math.sin(t * 3 + sh.x) * 4, T * 0.22, '#e8f4ff', t * 2);
  for (const c of state.cores) {
    const bob = Math.sin(t * 2.6 + c.x * 2) * 5;
    ctx.save(); ctx.shadowColor = c.hidden ? '#c792ff' : '#38e1ff'; ctx.shadowBlur = 18;
    drawDiamond(X(c.x), Y(c.y) + bob, T * 0.3, c.hidden ? '#c792ff' : '#38e1ff', t * 1.6);
    ctx.restore();
    if (settings.quality && Math.random() < 0.1) spawnParticles(c.x, c.y, '#38e1ff', 1, 0.5);
  }
  // generators
  for (const g of state.gens) {
    const w = T * 0.92, h = T * 0.92;
    ctx.fillStyle = g.done ? '#14532d' : '#3a2a10';
    roundRect(X(g.x) - w / 2, Y(g.y) - h / 2, w, h, 10); ctx.fill();
    ctx.strokeStyle = g.done ? '#7dff6a' : '#ffb340'; ctx.lineWidth = 2.5; ctx.stroke();
    ctx.font = (T * 0.5) + 'px system-ui'; ctx.textAlign = 'center';
    ctx.fillText(g.done ? '⚡' : '🔌', X(g.x), Y(g.y) + T * 0.18);
    ctx.textAlign = 'left';
    if (!g.done && g.progress > 0) {
      ctx.strokeStyle = '#ffb340'; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.arc(X(g.x), Y(g.y), T * 0.62, -1.57, -1.57 + g.progress * 6.29); ctx.stroke();
    }
    if (g.done && settings.quality && Math.random() < 0.12) spawnParticles(g.x, g.y - 0.4, '#7dff6a', 1, 0.7);
  }

  // walls + doors (pseudo-3D extrusion)
  const doorMap = new Map(state.doors.map(d => [d.x + ',' + d.y, d]));
  const wallH = T * 0.34;
  for (let y = 0; y < mapData.h; y++) {
    for (let x = 0; x < mapData.w; x++) {
      const c = mapData.rows[y][x];
      if (c === '#') {
        ctx.fillStyle = '#1b2c52';
        ctx.fillRect(X(x), Y(y) - wallH, T + 1, T + wallH);
        ctx.fillStyle = '#2a4478';
        ctx.fillRect(X(x), Y(y) - wallH, T + 1, wallH);
        ctx.fillStyle = 'rgba(56,225,255,0.5)';
        ctx.fillRect(X(x), Y(y) - wallH, T + 1, 2.5);
      } else if ('DdeP'.includes(c)) {
        const d = doorMap.get(x + ',' + y);
        if (!d) continue;
        if (c === 'P' && !d.known) { // looks like wall to those who don't know
          ctx.fillStyle = '#1b2c52'; ctx.fillRect(X(x), Y(y) - wallH, T + 1, T + wallH);
          ctx.fillStyle = '#2a4478'; ctx.fillRect(X(x), Y(y) - wallH, T + 1, wallH);
          continue;
        }
        const color = c === 'P' ? '#c792ff' : c === 'D' ? '#ffb340' : '#38e1ff';
        if (d.open) {
          ctx.fillStyle = 'rgba(20,40,80,0.55)';
          ctx.fillRect(X(x) + 3, Y(y) + 3, T - 6, T - 6);
          ctx.strokeStyle = color; ctx.globalAlpha = 0.55; ctx.lineWidth = 2;
          ctx.strokeRect(X(x) + 3, Y(y) + 3, T - 6, T - 6);
          ctx.globalAlpha = 1;
        } else {
          ctx.fillStyle = '#24365e';
          ctx.fillRect(X(x), Y(y) - wallH * 0.7, T + 1, T + wallH * 0.7);
          ctx.strokeStyle = color; ctx.lineWidth = 3;
          ctx.strokeRect(X(x) + 2, Y(y) - wallH * 0.7 + 2, T - 4, T + wallH * 0.7 - 4);
          ctx.fillStyle = color;
          ctx.font = '900 ' + (T * 0.34) + 'px system-ui'; ctx.textAlign = 'center';
          ctx.fillText(c === 'P' ? '?' : '⛔', X(x + 0.5), Y(y + 0.62));
          ctx.textAlign = 'left';
        }
      }
    }
  }

  // pings
  const nowMs = performance.now();
  pings = pings.filter(p => p.until > nowMs);
  for (const p of pings) {
    const age = 1 - (p.until - nowMs) / 4000;
    ctx.strokeStyle = '#ffd94d'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), (0.3 + age * 1.1) * T, 0, 6.29); ctx.stroke();
    ctx.font = '700 13px system-ui'; ctx.fillStyle = '#ffd94d'; ctx.textAlign = 'center';
    ctx.fillText('📍 ' + p.from, X(p.x), Y(p.y) - T * 0.55);
    ctx.textAlign = 'left';
  }

  // sentries
  for (const s of state.sentries) {
    const hover = Math.sin(t * 3.4 + s.x) * 4;
    ctx.save();
    ctx.shadowColor = '#ff3355'; ctx.shadowBlur = state.frozen ? 4 : 20;
    ctx.fillStyle = state.frozen ? '#5a7aa8' : '#2a0f1e';
    ctx.beginPath(); ctx.arc(X(s.x), Y(s.y) + hover, T * 0.34, 0, 6.29); ctx.fill();
    ctx.strokeStyle = state.frozen ? '#bdf3ff' : '#ff5470'; ctx.lineWidth = 2.5; ctx.stroke();
    ctx.fillStyle = state.frozen ? '#dff6ff' : '#ff2244';
    ctx.beginPath(); ctx.arc(X(s.x) + Math.cos(s.dir) * T * 0.13, Y(s.y) + hover + Math.sin(s.dir) * T * 0.13, T * 0.11, 0, 6.29); ctx.fill();
    ctx.restore();
    if (state.frozen) { ctx.font = (T * 0.4) + 'px system-ui'; ctx.textAlign = 'center'; ctx.fillText('❄', X(s.x), Y(s.y) - T * 0.42); ctx.textAlign = 'left'; }
  }

  // players sorted by y
  const sorted = [...state.players].sort((a, b) => a.y - b.y);
  for (const p of sorted) drawPlayer(p, X, Y, T, t);

  // particles
  particles = particles.filter(pt => (pt.t += 1 / 60) < pt.life);
  for (const pt of particles) {
    pt.x += pt.vx / 60; pt.y += pt.vy / 60; pt.vy -= 0.6 / 60;
    ctx.globalAlpha = 1 - pt.t / pt.life;
    ctx.fillStyle = pt.color;
    ctx.beginPath(); ctx.arc(X(pt.x), Y(pt.y), pt.r * T, 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // objective edge arrows for known targets
  drawObjectiveArrows(X, Y, T, t);
  drawMinimap(t);
}

function drawPlayer(p, X, Y, T, t) {
  const r = smoothed(p);
  const px = X(r.x), py = Y(r.y);
  const skin = SKINS[p.skin] || SKINS[0];
  const moving = Math.hypot(p.x - r.x, p.y - r.y) > 0.02;
  const bob = moving ? Math.abs(Math.sin(t * 11 + p.x)) * T * 0.06 : Math.sin(t * 2 + p.y) * 1.5;
  // shadow
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.beginPath(); ctx.ellipse(px, py + T * 0.34, T * 0.3, T * 0.12, 0, 0, 6.29); ctx.fill();
  if (p.downed) {
    ctx.font = (T * 0.7) + 'px system-ui'; ctx.textAlign = 'center';
    ctx.fillText('🆘', px, py + T * 0.2);
    if (p.revive > 0) {
      ctx.strokeStyle = '#7dff6a'; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.arc(px, py, T * 0.52, -1.57, -1.57 + p.revive * 6.29); ctx.stroke();
    }
  } else {
    // suit body
    ctx.save();
    if (p.id === myId) { ctx.shadowColor = skin.color; ctx.shadowBlur = 16; }
    ctx.fillStyle = skin.color;
    roundRect(px - T * 0.27, py - T * 0.28 - bob, T * 0.54, T * 0.62, T * 0.2); ctx.fill();
    ctx.restore();
    // chest light in role color
    ctx.fillStyle = ROLE_META[p.role].color;
    ctx.beginPath(); ctx.arc(px, py - T * 0.02 - bob, T * 0.09, 0, 6.29); ctx.fill();
    // helmet
    ctx.fillStyle = '#eaf6ff';
    ctx.beginPath(); ctx.arc(px, py - T * 0.44 - bob, T * 0.24, 0, 6.29); ctx.fill();
    ctx.fillStyle = '#0a1a33';
    ctx.beginPath();
    ctx.ellipse(px + Math.cos(p.dir) * T * 0.09, py - T * 0.44 - bob + Math.sin(p.dir) * T * 0.05, T * 0.15, T * 0.11, 0, 0, 6.29);
    ctx.fill();
    ctx.fillStyle = 'rgba(140,230,255,0.85)';
    ctx.beginPath(); ctx.arc(px + Math.cos(p.dir) * T * 0.12 - 3, py - T * 0.5 - bob, 3, 0, 6.29); ctx.fill();
    // repair beam
    if (p.repairing && state) {
      const g = state.gens.find(g2 => g2.id === p.repairing);
      if (g) {
        ctx.strokeStyle = 'rgba(255,179,64,' + (0.5 + 0.4 * Math.sin(t * 18)) + ')';
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(px, py - bob); ctx.lineTo(X(g.x), Y(g.y)); ctx.stroke();
        if (settings.quality && Math.random() < 0.4) spawnParticles(g.x, g.y, '#ffb340', 2, 1.2);
      }
    }
  }
  // name + hp
  ctx.font = '800 13px system-ui'; ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  const label = ROLE_META[p.role].icon + ' ' + p.name + (p.id === myId ? ' (you)' : '');
  const w = ctx.measureText(label).width + 12;
  roundRect(px - w / 2, py - T * 0.98, w, 19, 9); ctx.fill();
  ctx.fillStyle = p.connected ? '#fff' : '#8fb3cc';
  ctx.fillText(label, px, py - T * 0.98 + 14);
  ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(px - T * 0.3, py + T * 0.42, T * 0.6, 5);
  ctx.fillStyle = p.hp > 50 ? '#7dff6a' : p.hp > 25 ? '#ffb340' : '#ff5470';
  ctx.fillRect(px - T * 0.3, py + T * 0.42, T * 0.6 * p.hp / 100, 5);
  ctx.textAlign = 'left';
}

function drawObjectiveArrows(X, Y, T, t) {
  const me = myPlayer();
  if (!me || state.phase !== 'playing') return;
  const targets = [];
  if (state.extractionOpen) targets.push({ x: mapData.extraction.x, y: mapData.extraction.y, color: '#7dff6a', icon: '🚀' });
  else {
    for (const g of state.gens) if (!g.done && g.known && state.gensDone < state.gensNeed) targets.push({ x: g.x, y: g.y, color: '#ffb340', icon: '🔌' });
    for (const c of state.cores) if (c.known && state.coresDone < state.coresNeed) targets.push({ x: c.x, y: c.y, color: '#38e1ff', icon: '◆' });
  }
  for (const p of state.players) if (p.downed && p.id !== myId) targets.push({ x: p.x, y: p.y, color: '#ff5470', icon: '🆘' });
  const margin = 54;
  for (const tg of targets) {
    const sx = X(tg.x), sy = Y(tg.y);
    if (sx > margin && sx < view.w - margin && sy > margin && sy < view.h - margin) continue;
    const cx = Math.max(margin, Math.min(view.w - margin, sx));
    const cy = Math.max(margin + 40, Math.min(view.h - margin, sy));
    const ang = Math.atan2(sy - cy, sx - cx);
    ctx.save();
    ctx.translate(cx, cy); ctx.rotate(ang);
    ctx.fillStyle = tg.color;
    ctx.beginPath(); ctx.moveTo(16, 0); ctx.lineTo(-8, -10); ctx.lineTo(-8, 10); ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.font = '16px system-ui'; ctx.textAlign = 'center';
    ctx.fillText(tg.icon, cx, cy - 16);
    ctx.textAlign = 'left';
  }
}

function drawMinimap(t) {
  const mm = $('minimap'), mctx = mm.getContext('2d');
  const sx = mm.width / mapData.w, sy = mm.height / mapData.h;
  mctx.clearRect(0, 0, mm.width, mm.height);
  for (const sec of mapData.sectors) {
    mctx.fillStyle = state.gravitySector === sec.id ? 'rgba(140,90,255,0.35)' : 'rgba(40,70,130,0.25)';
    mctx.fillRect(sec.x0 * sx, sec.y0 * sy, (sec.x1 - sec.x0 + 1) * sx, (sec.y1 - sec.y0 + 1) * sy);
  }
  mctx.fillStyle = 'rgba(120,170,240,0.75)';
  for (let y = 0; y < mapData.h; y++) for (let x = 0; x < mapData.w; x++)
    if (mapData.rows[y][x] === '#') mctx.fillRect(x * sx, y * sy, sx, sy);
  for (const d of state.doors) {
    if (d.kind === 'P' && !d.known) continue;
    mctx.fillStyle = d.open ? 'rgba(80,255,160,0.8)' : '#ff5470';
    mctx.fillRect(d.x * sx, d.y * sy, sx, sy);
  }
  const dot = (x, y, color, r) => { mctx.fillStyle = color; mctx.beginPath(); mctx.arc(x * sx, y * sy, r, 0, 6.29); mctx.fill(); };
  dot(mapData.extraction.x, mapData.extraction.y, state.extractionOpen ? '#7dff6a' : '#ff5470', 5);
  for (const g of state.gens) if (!g.done && g.known) dot(g.x, g.y, '#ffb340', 3.5);
  for (const c of state.cores) if (c.known) dot(c.x, c.y, '#38e1ff', 3.5);
  for (const s of state.sentries) dot(s.x, s.y, '#ff2244', 3.5);
  for (const p of state.players) {
    dot(p.x, p.y, SKINS[p.skin].color, p.id === myId ? 4.5 : 3.5);
    if (p.id === myId) { mctx.strokeStyle = '#fff'; mctx.beginPath(); mctx.arc(p.x * sx, p.y * sy, 6.5, 0, 6.29); mctx.stroke(); }
  }
}

function drawMenuBackdrop(t) {
  // drifting station silhouette behind menus
  ctx.save();
  ctx.translate(view.w / 2, view.h * 0.62);
  ctx.rotate(Math.sin(t * 0.05) * 0.04);
  ctx.strokeStyle = 'rgba(56,225,255,0.35)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(0, 0, Math.min(view.w, view.h) * 0.34, 0, 6.29); ctx.stroke();
  ctx.beginPath(); ctx.arc(0, 0, Math.min(view.w, view.h) * 0.26, 0, 6.29); ctx.stroke();
  for (let i = 0; i < 8; i++) {
    const a = t * 0.05 + i * Math.PI / 4, r = Math.min(view.w, view.h) * 0.3;
    ctx.fillStyle = i % 2 ? '#ffb340' : '#38e1ff';
    ctx.beginPath(); ctx.arc(Math.cos(a) * r, Math.sin(a) * r, 4, 0, 6.29); ctx.fill();
  }
  ctx.restore();
}
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function drawDiamond(x, y, r, color, rot) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.moveTo(0, -r); ctx.lineTo(r * 0.7, 0); ctx.lineTo(0, r); ctx.lineTo(-r * 0.7, 0); ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.beginPath(); ctx.moveTo(0, -r); ctx.lineTo(r * 0.35, 0); ctx.lineTo(0, r * 0.4); ctx.lineTo(-r * 0.35, 0); ctx.closePath(); ctx.fill();
  ctx.restore();
}

/* ---------------- Wiring ---------------- */
function playerOpts() {
  profile.name = $('player-name').value.trim() || profile.name || 'Engineer';
  store.set('profile', profile);
  return { name: profile.name, skin: profile.skin, role: profile.role };
}
function leaveToMenu() {
  intentionalLeave = true;
  send({ t: 'leave' });
  if (ws) ws.close();
  ws = null; roomCode = null; roomToken = null; lobby = null; state = null;
  store.set('seat', null);
  intentionalLeave = false;
  showScreen('menu');
}
function init() {
  $('player-name').value = profile.name || '';
  renderProfile();
  const params = new URLSearchParams(location.search);
  const invite = params.get('room');
  if (invite) { $('join-code').value = invite.toUpperCase(); $('menu-error').textContent = 'Invite received! Enter your callsign and press JOIN.'; }
  // offer seat restore
  const seat = store.get('seat', null);
  if (seat && seat.code && !invite) {
    $('menu-error').innerHTML = 'You have a seat in room <b>' + esc(seat.code) + '</b>. <a href="#" id="restore-seat" style="color:#38e1ff">Reconnect</a>';
    const link = $('restore-seat');
    if (link) link.onclick = e => { e.preventDefault(); roomCode = seat.code; roomToken = seat.token; connect(() => send({ t: 'rejoin', code: seat.code, token: seat.token })); };
  }
  document.querySelectorAll('.back-btn').forEach(b => b.onclick = () => { AudioEngine.sfx('click'); showScreen(settingsReturn === 'pause' && state ? 'pause' : 'menu'); settingsReturn = 'menu'; });
  $('btn-howto').onclick = () => { AudioEngine.init(); showScreen('howto'); };
  $('btn-progress').onclick = () => { AudioEngine.init(); renderProgress(); showScreen('progress'); };
  $('btn-settings').onclick = () => { AudioEngine.init(); settingsReturn = 'menu'; showScreen('settings'); };
  $('btn-pause-settings').onclick = () => { settingsReturn = 'pause'; showScreen('settings'); };
  $('btn-solo').onclick = () => {
    AudioEngine.init(); $('menu-error').textContent = '';
    autoStartSolo = true;
    connect(() => send(Object.assign({ t: 'create', mode: 'solo', mission: 1 }, playerOpts())));
  };
  $('btn-create').onclick = () => {
    AudioEngine.init(); $('menu-error').textContent = '';
    connect(() => send(Object.assign({ t: 'create', mode: 'campaign', mission: 1 }, playerOpts())));
  };
  $('btn-join').onclick = () => {
    AudioEngine.init();
    const code = $('join-code').value.trim().toUpperCase();
    if (code.length < 4) { $('menu-error').textContent = 'Enter the 6-letter room code from your friend.'; return; }
    $('menu-error').textContent = '';
    connect(() => send(Object.assign({ t: 'join', code }, playerOpts())));
  };
  $('join-code').addEventListener('keydown', e => { if (e.key === 'Enter') $('btn-join').click(); });
  $('btn-copy-link').onclick = async () => {
    const base = window.ECHO_SHIFT_SERVER ? window.ECHO_SHIFT_SERVER.replace(/\/$/, '') + '/' : location.origin + location.pathname;
    const link = base + '?room=' + roomCode;
    try { await navigator.clipboard.writeText(link); toast('Invite link copied: ' + link); }
    catch (e) { toast('Invite link: ' + link); }
  };
  $('btn-ready').onclick = () => {
    const me = lobby && lobby.players.find(p => p.id === myId);
    send({ t: 'ready', ready: !(me && me.ready) });
    AudioEngine.sfx('click');
  };
  $('btn-start').onclick = () => { $('lobby-error').textContent = ''; send({ t: 'start' }); };
  $('btn-leave').onclick = leaveToMenu;
  document.querySelectorAll('#mode-picker .chip').forEach(c => {
    c.onclick = () => send({ t: 'config', mode: c.dataset.mode, mission: lobby ? lobby.mission : 1 });
  });
  $('pause-btn').onclick = () => showScreen('pause');
  $('btn-resume').onclick = () => showScreen(null);
  $('btn-quit').onclick = leaveToMenu;
  $('btn-again').onclick = () => send({ t: 'again' });
  $('btn-results-menu').onclick = leaveToMenu;
  // settings
  $('set-music').value = settings.music; $('set-sfx').value = settings.sfx;
  $('set-mute').checked = settings.mute; $('set-quality').checked = settings.quality; $('set-shake').checked = settings.shake;
  const applySettings = () => {
    settings = { music: +$('set-music').value, sfx: +$('set-sfx').value, mute: $('set-mute').checked, quality: $('set-quality').checked, shake: $('set-shake').checked };
    store.set('settings', settings);
    AudioEngine.applySettings();
  };
  ['set-music', 'set-sfx', 'set-mute', 'set-quality', 'set-shake'].forEach(id => $(id).addEventListener('input', applySettings));
  document.addEventListener('pointerdown', () => AudioEngine.init(), { once: true });
  setupTouch();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  requestAnimationFrame(draw);
}
init();
