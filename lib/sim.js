'use strict';
/* ECHO SHIFT — authoritative game simulation.
   Runs only on the server. Clients send inputs; the server validates
   movement speed, interactions, objectives and win/loss. */

const W = 33, H = 22;
const ROLES = ['navigator', 'engineer', 'scout', 'controller'];
const ROLE_COLORS = { navigator: '#38e1ff', engineer: '#ffb340', scout: '#7dff6a', controller: '#c792ff' };

const MISSIONS = [
  null,
  { name: 'Mission 1 — First Echo', gens: 1, cores: 2, time: 300, sentries: 1, hazard: 8, brief: 'Restore power, recover 2 cores, reach extraction.' },
  { name: 'Mission 2 — Cold Circuit', gens: 2, cores: 3, time: 330, sentries: 2, hazard: 10, brief: 'Two generators are down. The station is shifting faster.' },
  { name: 'Mission 3 — Ghost Signal', gens: 2, cores: 4, time: 330, sentries: 3, hazard: 12, brief: 'Invisible sentries patrol the dark sectors. Trust your Scout.' },
  { name: 'Mission 4 — Gravity Well', gens: 3, cores: 4, time: 360, sentries: 3, hazard: 14, brief: 'Gravity fails sector by sector. Move with intent.' },
  { name: 'Mission 5 — Collapse Point', gens: 3, cores: 5, time: 360, sentries: 4, hazard: 16, brief: 'Final evacuation. Everything you have learned, now.' },
];

/* ---- Station layout -------------------------------------------------------
   3x3 sectors divided by walls. Gaps in dividers are: open, power doors (D),
   alternate doors (d, toggled by every SHIFT), hidden passages (P).        */
function buildMap() {
  const g = [];
  for (let y = 0; y < H; y++) { g.push(new Array(W).fill('.')); }
  for (let x = 0; x < W; x++) { g[0][x] = '#'; g[H - 1][x] = '#'; }
  for (let y = 0; y < H; y++) { g[y][0] = '#'; g[y][W - 1] = '#'; }
  const vWall = (x, gaps) => { for (let y = 1; y < H - 1; y++) g[y][x] = gaps[y] || '#'; };
  const hWall = (y, gaps) => { for (let x = 1; x < W - 1; x++) g[y][x] = gaps[x] || '#'; };
  vWall(11, { 3: '.', 10: 'D', 17: 'P' });
  vWall(22, { 3: 'e', 10: '.', 17: 'd' });
  hWall(7, { 5: 'D', 16: '.', 27: '.' });
  hWall(14, { 5: '.', 16: 'e', 27: '.' });
  // interior cover blocks for interesting movement
  const blocks = [[4,4],[6,10],[15,3],[18,11],[26,5],[28,16],[8,18],[16,18],[25,10],[3,11],[19,5],[13,16]];
  for (const [x, y] of blocks) g[y][x] = '#';
  return g.map(r => r.join(''));
}
const MAP_ROWS = buildMap();
const SECTORS = [];
for (let sy = 0; sy < 3; sy++) for (let sx = 0; sx < 3; sx++) {
  SECTORS.push({
    id: sy * 3 + sx,
    x0: [1, 12, 23][sx], x1: [10, 21, 31][sx],
    y0: [1, 8, 15][sy], y1: [6, 13, 20][sy],
    name: ['Hydroponics','Observatory','Extraction Bay','Engineering','Reactor Core','Cargo Hold','Airlock','Med Bay','Docking Ring'][sy * 3 + sx],
  });
}
function sectorAt(x, y) {
  for (const s of SECTORS) if (x >= s.x0 && x <= s.x1 && y >= s.y0 && y <= s.y1) return s;
  return null;
}
const SPAWNS = [[2.5, 19.5], [3.5, 19.5], [2.5, 18.5], [3.5, 18.5]];
const EXTRACTION = { x: 28.5, y: 3.5, r: 2.1 };
const GEN_SPOTS = [[8.5, 16.5], [16.5, 10.5], [5.5, 3.5], [28.5, 17.5], [16.5, 18.5]];
const CORE_SPOTS = [[2.5,2.5],[9.5,5.5],[14.5,2.5],[20.5,5.5],[24.5,12.5],[30.5,9.5],[9.5,12.5],[3.5,9.5],[20.5,12.5],[13.5,19.5],[24.5,19.5],[30.5,15.5],[6.5,19.5],[18.5,8.5]];
const VENT_SPOTS = [[6,10],[16,4],[27,11],[8,17],[19,17],[28,4],[4,12],[14,11]];
const MEDKIT_SPOTS = [[16.5, 16.5], [5.5, 10.5], [27.5, 19.5]];
const SHARD_SPOTS = [[1.5,1.5],[31.5,20.5],[16.5,1.5],[1.5,20.5],[31.5,6.5]];

function tileAt(x, y) {
  const tx = Math.floor(x), ty = Math.floor(y);
  if (tx < 0 || ty < 0 || tx >= W || ty >= H) return '#';
  return MAP_ROWS[ty][tx];
}
function isSolid(x, y, doors) {
  const t = tileAt(x, y);
  if (t === '#') return true;
  if (t === 'D' || t === 'd' || t === 'e' || t === 'P') {
    const d = doors[Math.floor(x) + ',' + Math.floor(y)];
    return !(d && d.open);
  }
  return false;
}
function circleCollides(x, y, r, doors) {
  const pts = [[x - r, y - r], [x + r, y - r], [x - r, y + r], [x + r, y + r], [x, y - r], [x, y + r], [x - r, y], [x + r, y]];
  return pts.some(([px, py]) => isSolid(px, py, doors));
}
function hasLOS(x0, y0, x1, y1, doors) {
  const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 4);
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (isSolid(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, doors)) return false;
  }
  return true;
}
/* BFS path on the tile grid (used by AI teammates + sentries). */
function findPath(sx, sy, tx, ty, doors) {
  const start = Math.floor(sx) + ',' + Math.floor(sy);
  const goal = Math.floor(tx) + ',' + Math.floor(ty);
  if (start === goal) return [{ x: tx, y: ty }];
  const prev = new Map([[start, null]]);
  const queue = [[Math.floor(sx), Math.floor(sy)]];
  while (queue.length) {
    const [cx, cy] = queue.shift();
    for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
      const nx = cx + dx, ny = cy + dy, key = nx + ',' + ny;
      if (prev.has(key)) continue;
      if (isSolid(nx + 0.5, ny + 0.5, doors) && key !== goal) continue;
      prev.set(key, cx + ',' + cy);
      if (key === goal) {
        const path = [];
        let k = key;
        while (k) { const [px, py] = k.split(',').map(Number); path.unshift({ x: px + 0.5, y: py + 0.5 }); k = prev.get(k); }
        path.push({ x: tx, y: ty });
        return path;
      }
      queue.push([nx, ny]);
    }
  }
  return null;
}
function shuffle(a, rng) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function mulberry(seed) { return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

let nextId = 1;

class Game {
  constructor(room) {
    this.room = room; // {mode, mission, players: Map id->playerRecord}
    this.phase = 'lobby'; // lobby | countdown | playing | won | lost
    this.events = [];
    this.doors = {};
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const t = MAP_ROWS[y][x];
      if (t === 'D' || t === 'd' || t === 'e' || t === 'P') this.doors[x + ',' + y] = { x, y, kind: t, open: t === 'd' };
    }
  }
  emit(type, data) { this.events.push(Object.assign({ type }, data || {})); }

  start() {
    const { mode, mission } = this.room;
    const cfg = mode === 'endless'
      ? { name: 'Endless Survival', gens: 2, cores: 3, time: 300, sentries: 2, hazard: 10, brief: 'Survive the shifts. Every wave, the station gets angrier.' }
      : MISSIONS[Math.min(5, Math.max(1, mission || 1))];
    this.cfg = cfg;
    this.wave = 1;
    this.score = 0;
    this.timeLeft = cfg.time;
    this.shiftIn = 60;
    this.shiftCount = 0;
    this.revealUntil = 0; this.pulseUntil = 0; this.freezeUntil = 0; this.overrideUntil = 0;
    this.now = 0;
    this.extractionProgress = 0;
    this.rng = mulberry((Math.random() * 1e9) | 0);
    this.setupWave(cfg);
    // assign roles + distribute abilities so <4 players still cover everything
    const humans = [...this.room.players.values()].filter(p => p.connected);
    const botsNeeded = mode === 'solo' ? Math.max(0, 3 - humans.length) : 0;
    this.bots = [];
    for (let i = 0; i < botsNeeded; i++) {
      this.bots.push({ id: 'bot' + i, name: ['VEGA', 'ORIN'][i] || 'ECHO-' + i, isBot: true, connected: true, skin: i + 1 });
    }
    const crew = [...humans, ...this.bots];
    const taken = new Set();
    crew.forEach((p, i) => {
      let role = p.rolePref && !taken.has(p.rolePref) ? p.rolePref : ROLES.find(r => !taken.has(r)) || ROLES[i % 4];
      taken.add(role);
      p.role = role;
      p.abilities = [role];
    });
    // distribute unclaimed role abilities round-robin
    const unclaimed = ROLES.filter(r => !taken.has(r));
    unclaimed.forEach((r, i) => crew[i % crew.length].abilities.push(r));
    crew.forEach((p, i) => {
      const s = SPAWNS[i % SPAWNS.length];
      p.x = s[0]; p.y = s[1]; p.vx = 0; p.vy = 0; p.dir = -Math.PI / 2;
      p.hp = 100; p.downed = false; p.bleed = 0; p.lastHurt = -99;
      p.input = { x: 0, y: 0, interact: false };
      p.cooldowns = {}; p.dashCd = 0; p.dashUntil = 0; p.reviveProgress = 0;
      p.path = null; p.pathTimer = 0; p.targetKey = '';
    });
    this.crew = crew;
    this.phase = 'countdown';
    this.countdown = 3;
    this.emit('briefing', { name: cfg.name, brief: cfg.brief });
  }

  setupWave(cfg) {
    const rng = this.rng || Math.random;
    const gens = shuffle(GEN_SPOTS.slice(), rng).slice(0, Math.max(cfg.gens, Math.min(4, cfg.gens + 1)));
    // guarantee one generator reachable from spawn sector early
    if (!gens.some(g => g[0] < 11 && g[1] > 14)) gens[0] = GEN_SPOTS[0];
    this.gens = gens.map(([x, y], i) => ({ id: 'g' + i, x, y, progress: 0, done: false }));
    const cores = shuffle(CORE_SPOTS.slice(), rng).slice(0, cfg.cores + 2);
    this.cores = cores.map(([x, y], i) => ({ id: 'c' + i, x, y, taken: false, hidden: i >= cfg.cores }));
    this.medkits = MEDKIT_SPOTS.map(([x, y], i) => ({ id: 'm' + i, x, y, taken: false }));
    this.shards = shuffle(SHARD_SPOTS.slice(), rng).slice(0, 3).map(([x, y], i) => ({ id: 's' + i, x, y, taken: false }));
    this.vents = VENT_SPOTS.map(([x, y], i) => ({ id: 'v' + i, x: x + 0.5, y: y + 0.5, active: i % 2 === 0 }));
    this.gravitySector = 4; // reactor core starts low-gravity
    this.sentries = [];
    const patrolSpots = [[16.5,10.5],[27.5,10.5],[5.5,3.5],[16.5,3.5],[27.5,17.5],[5.5,10.5]];
    for (let i = 0; i < cfg.sentries; i++) {
      const s = patrolSpots[i % patrolSpots.length];
      this.sentries.push({ id: 'e' + i, x: s[0], y: s[1], vx: 0, vy: 0, tx: s[0], ty: s[1], wait: 0, hitCd: 0, path: null, pathTimer: Math.random() });
    }
    this.gensDone = 0; this.coresDone = 0; this.shardsDone = 0;
    for (const d of Object.values(this.doors)) d.open = d.kind === 'd';
    this.extractionProgress = 0;
  }

  get power() { return this.gensDone; }
  get extractionOpen() { return this.gensDone >= this.cfg.gens && this.coresDone >= this.cfg.cores; }

  objectiveText() {
    if (this.phase !== 'playing' && this.phase !== 'countdown') return '';
    if (!this.extractionOpen) {
      const parts = [];
      if (this.gensDone < this.cfg.gens) parts.push('Repair generators ' + this.gensDone + '/' + this.cfg.gens);
      if (this.coresDone < this.cfg.cores) parts.push('Collect energy cores ' + this.coresDone + '/' + this.cfg.cores);
      return parts.join('  •  ');
    }
    return 'EXTRACTION OPEN — get the whole crew to the Extraction Bay!';
  }

  useAbility(player, role) {
    if (this.phase !== 'playing' || player.downed) return;
    if (!player.abilities.includes(role)) return;
    if ((player.cooldowns[role] || 0) > this.now) return;
    const cd = { navigator: 25, engineer: 20, scout: 18, controller: 30 }[role];
    player.cooldowns[role] = this.now + cd;
    if (role === 'navigator') { this.revealUntil = this.now + 12; this.emit('ability', { role, by: player.name, msg: player.name + ' scanned the station — all routes revealed!' }); }
    if (role === 'scout') { this.pulseUntil = this.now + 10; this.emit('ability', { role, by: player.name, msg: player.name + ' pulsed — hidden threats exposed!' }); }
    if (role === 'controller') {
      this.freezeUntil = this.now + 4; this.overrideUntil = this.now + 12;
      this.emit('ability', { role, by: player.name, msg: player.name + ' overrode security — doors open, sentries frozen!' });
    }
    if (role === 'engineer') {
      let best = null, bd = 3.2;
      for (const g of this.gens) { if (g.done) continue; const d = Math.hypot(g.x - player.x, g.y - player.y); if (d < bd) { bd = d; best = g; } }
      if (best) { best.progress = Math.min(1, best.progress + 0.45); this.emit('ability', { role, by: player.name, msg: player.name + ' overcharged a generator!' }); this.checkGenDone(best, player); }
      else { player.hp = Math.min(100, player.hp + 35); this.emit('ability', { role, by: player.name, msg: player.name + ' patched their suit (+35 HP).' }); }
    }
  }

  checkGenDone(g, player) {
    if (!g.done && g.progress >= 1) {
      g.done = true; g.progress = 1; this.gensDone++;
      this.score += 250;
      this.emit('generator', { by: player ? player.name : '', msg: 'Generator online! Power level ' + this.power + (this.power === 1 ? ' — power doors unlocked.' : '.') });
      if (this.extractionOpen) this.emit('extraction', { msg: 'Extraction is OPEN!' });
    }
  }

  shift() {
    this.shiftCount++;
    this.shiftIn = Math.max(35, 60 - this.shiftCount * 3);
    for (const d of Object.values(this.doors)) if (d.kind === 'd' || d.kind === 'e') d.open = !d.open;
    const rng = this.rng;
    this.vents.forEach(v => { v.active = rng() < 0.55; });
    if (!this.vents.some(v => v.active)) this.vents[0].active = true;
    this.gravitySector = Math.floor(rng() * 9);
    // push anyone standing in a door that just closed
    for (const p of this.crew) {
      if (circleCollides(p.x, p.y, 0.32, this.effectiveDoors())) {
        for (let r = 0.5; r < 3; r += 0.5) {
          let moved = false;
          for (let a = 0; a < 8; a++) {
            const nx = p.x + Math.cos(a * Math.PI / 4) * r, ny = p.y + Math.sin(a * Math.PI / 4) * r;
            if (!circleCollides(nx, ny, 0.32, this.effectiveDoors())) { p.x = nx; p.y = ny; moved = true; break; }
          }
          if (moved) break;
        }
      }
    }
    const gs = SECTORS[this.gravitySector];
    this.emit('shift', { msg: '⚠ ECHO SHIFT — layout changed! Low gravity in ' + gs.name + '.' });
  }

  effectiveDoors() {
    const override = this.now < this.overrideUntil;
    const out = {};
    for (const [k, d] of Object.entries(this.doors)) {
      let open = d.open;
      if (d.kind === 'D') open = this.power >= 1 || override;
      if (d.kind === 'P') open = override || this.now < this.revealUntil;
      if (d.kind === 'd' || d.kind === 'e') open = d.open || override;
      out[k] = { x: d.x, y: d.y, kind: d.kind, open };
    }
    return out;
  }

  hurt(p, dmg, source) {
    if (p.downed || this.now < p.dashUntil) return;
    p.hp -= dmg; p.lastHurt = this.now;
    this.emit('hurt', { id: p.id, source });
    if (p.hp <= 0) {
      p.hp = 0; p.downed = true; p.bleed = 35; p.reviveProgress = 0;
      this.emit('downed', { id: p.id, msg: p.name + ' is DOWN! A teammate must revive them.' });
      if (this.crew.every(c => c.downed || !c.connected)) this.endGame(false, 'The whole crew went down.');
    }
  }

  endGame(won, reason) {
    if (this.phase === 'won' || this.phase === 'lost') return;
    if (won && this.room.mode === 'endless') {
      this.wave++;
      this.score += 500 + Math.floor(this.timeLeft) * 2;
      this.timeLeft += 120;
      const cfg = Object.assign({}, this.cfg, {
        gens: Math.min(3, 1 + Math.ceil(this.wave / 2)),
        cores: Math.min(5, 2 + this.wave),
        sentries: Math.min(5, 1 + this.wave),
        hazard: 10 + this.wave * 2,
      });
      this.cfg = cfg;
      this.setupWave(cfg);
      this.crew.forEach((p, i) => { const s = SPAWNS[i % SPAWNS.length]; p.x = s[0]; p.y = s[1]; p.hp = Math.min(100, p.hp + 40); p.downed = false; });
      this.emit('wave', { msg: 'Wave ' + this.wave + ' — the station reconfigures. Survive!' });
      return;
    }
    this.phase = won ? 'won' : 'lost';
    const timeBonus = won ? Math.floor(this.timeLeft) * 5 : 0;
    this.score += timeBonus;
    this.result = {
      won, reason, score: this.score, timeLeft: Math.max(0, Math.floor(this.timeLeft)),
      wave: this.wave, shards: this.shardsDone, mode: this.room.mode, mission: this.room.mission,
      xp: Math.max(20, Math.floor(this.score / 10) + (won ? 100 : 0)),
    };
    this.emit(won ? 'victory' : 'defeat', { msg: reason });
  }

  /* AI teammate / sentry steering along a BFS path */
  followPath(entity, tx, ty, speed, dt, doors) {
    entity.pathTimer -= dt;
    const key = Math.floor(tx) + ',' + Math.floor(ty);
    if (!entity.path || entity.pathTimer <= 0 || entity.targetKey !== key) {
      entity.path = findPath(entity.x, entity.y, tx, ty, doors);
      entity.pathTimer = 0.6; entity.targetKey = key;
    }
    if (!entity.path || !entity.path.length) return true;
    let wp = entity.path[0];
    while (wp && Math.hypot(wp.x - entity.x, wp.y - entity.y) < 0.35) { entity.path.shift(); wp = entity.path[0]; }
    if (!wp) return true;
    const dx = wp.x - entity.x, dy = wp.y - entity.y, d = Math.hypot(dx, dy) || 1;
    this.moveEntity(entity, dx / d * speed, dy / d * speed, dt, doors);
    entity.dir = Math.atan2(dy, dx);
    return Math.hypot(tx - entity.x, ty - entity.y) < 0.6;
  }
  moveEntity(e, vx, vy, dt, doors) {
    const nx = e.x + vx * dt;
    if (!circleCollides(nx, e.y, 0.32, doors)) e.x = nx;
    const ny = e.y + vy * dt;
    if (!circleCollides(e.x, ny, 0.32, doors)) e.y = ny;
  }

  botThink(bot, dt, doors) {
    bot.input = { x: 0, y: 0, interact: false };
    if (bot.downed) return;
    // priority: revive > extraction > generator > core
    const downedMate = this.crew.find(c => c.downed && c.id !== bot.id);
    let target = null, interact = false;
    if (downedMate) { target = downedMate; interact = true; }
    else if (this.extractionOpen) target = EXTRACTION;
    else {
      const gen = this.gens.filter(g => !g.done).sort((a, b) => Math.hypot(a.x - bot.x, a.y - bot.y) - Math.hypot(b.x - bot.x, b.y - bot.y))[0];
      const core = this.cores.filter(c => !c.taken && !c.hidden).sort((a, b) => Math.hypot(a.x - bot.x, a.y - bot.y) - Math.hypot(b.x - bot.x, b.y - bot.y))[0];
      if (this.gensDone < this.cfg.gens && gen && (bot.role === 'engineer' || !core || this.coresDone >= this.cfg.cores)) { target = gen; interact = true; }
      else if (core && this.coresDone < this.cfg.cores) target = core;
      else if (gen) { target = gen; interact = true; }
    }
    if (!target) return;
    const dist = Math.hypot(target.x - bot.x, target.y - bot.y);
    if (interact && dist < 1.6) { bot.input.interact = true; return; }
    if (dist > 0.5) this.followPath(bot, target.x, target.y, 3.4, dt, doors);
    // bots use abilities sensibly
    if (bot.abilities.includes('scout') && this.sentries.some(s => Math.hypot(s.x - bot.x, s.y - bot.y) < 5)) this.useAbility(bot, 'scout');
    if (bot.abilities.includes('engineer') && this.gens.some(g => !g.done && Math.hypot(g.x - bot.x, g.y - bot.y) < 2.5)) this.useAbility(bot, 'engineer');
  }

  tick(dt) {
    if (this.phase === 'countdown') {
      this.countdown -= dt;
      if (this.countdown <= 0) { this.phase = 'playing'; this.emit('start', { msg: 'Go! ' + this.objectiveText() }); }
      return;
    }
    if (this.phase !== 'playing') return;
    this.now += dt;
    this.timeLeft -= dt;
    if (this.timeLeft <= 0) { this.timeLeft = 0; this.endGame(false, 'The station collapsed around you.'); return; }
    this.shiftIn -= dt;
    if (this.shiftIn <= 0) this.shift();
    const doors = this.effectiveDoors();

    for (const p of this.crew) {
      if (p.isBot) this.botThink(p, dt, doors);
      if (p.downed) {
        p.bleed -= dt;
        if (p.bleed <= 0) { p.hp = 1; p.downed = false; p.x = SPAWNS[0][0]; p.y = SPAWNS[0][1]; this.emit('respawn', { msg: p.name + ' emergency-teleported to the Airlock at 1 HP!' }); }
        continue;
      }
      if (!p.connected && !p.isBot) continue;
      const inp = p.input || { x: 0, y: 0 };
      let mx = inp.x || 0, my = inp.y || 0;
      const mag = Math.hypot(mx, my);
      if (mag > 1) { mx /= mag; my /= mag; }
      const sector = sectorAt(p.x, p.y);
      const lowG = sector && sector.id === this.gravitySector;
      let speed = 4.3 * (lowG ? 1.3 : 1);
      if (this.now < p.dashUntil) speed *= 2.1;
      const accel = lowG ? 2.4 : 12;
      p.vx += (mx * speed - p.vx) * Math.min(1, dt * accel);
      p.vy += (my * speed - p.vy) * Math.min(1, dt * accel);
      if (mag > 0.1) p.dir = Math.atan2(my, mx);
      this.moveEntity(p, p.vx, p.vy, dt, doors);
      // slow regen up to 50
      if (this.now - p.lastHurt > 8 && p.hp < 50) p.hp = Math.min(50, p.hp + dt * 2);
      // hazards
      for (const v of this.vents) {
        if (v.active && Math.hypot(v.x - p.x, v.y - p.y) < 0.85) this.hurt(p, this.cfg.hazard * dt * 2.2, 'vent');
      }
      // pickups
      for (const c of this.cores) {
        if (c.taken) continue;
        const revealed = !c.hidden || this.now < this.pulseUntil || this.now < this.revealUntil || p.abilities.includes('scout');
        if (revealed && Math.hypot(c.x - p.x, c.y - p.y) < 0.75) {
          c.taken = true;
          if (this.coresDone < this.cfg.cores) this.coresDone++;
          this.score += 100;
          this.emit('core', { by: p.name, msg: p.name + ' recovered an energy core (' + Math.min(this.coresDone, this.cfg.cores) + '/' + this.cfg.cores + ')' });
          if (this.extractionOpen) this.emit('extraction', { msg: 'Extraction is OPEN!' });
        }
      }
      for (const m of this.medkits) if (!m.taken && p.hp < 85 && Math.hypot(m.x - p.x, m.y - p.y) < 0.7) { m.taken = true; p.hp = Math.min(100, p.hp + 45); this.emit('medkit', { by: p.name, msg: p.name + ' used a medkit (+45 HP).' }); }
      for (const s of this.shards) if (!s.taken && Math.hypot(s.x - p.x, s.y - p.y) < 0.7) { s.taken = true; this.shardsDone++; this.score += 150; this.emit('shard', { by: p.name, msg: p.name + ' found a hidden Echo Shard! (+150)' }); }
      // interact: repair / revive
      if (inp.interact) {
        const gen = this.gens.find(g => !g.done && Math.hypot(g.x - p.x, g.y - p.y) < 1.7);
        if (gen) {
          const rate = (p.abilities.includes('engineer') ? 0.16 : 0.08);
          gen.progress = Math.min(1, gen.progress + rate * dt);
          p.repairing = gen.id;
          this.checkGenDone(gen, p);
        } else p.repairing = null;
        const mate = this.crew.find(c => c.downed && c.id !== p.id && Math.hypot(c.x - p.x, c.y - p.y) < 1.7);
        if (mate) {
          mate.reviveProgress += dt / 3;
          if (mate.reviveProgress >= 1) { mate.downed = false; mate.hp = 45; mate.reviveProgress = 0; this.score += 75; this.emit('revived', { msg: p.name + ' revived ' + mate.name + '!' }); }
        }
      } else p.repairing = null;
    }

    // sentries
    const frozen = this.now < this.freezeUntil;
    for (const s of this.sentries) {
      s.hitCd -= dt;
      if (frozen) continue;
      let prey = null, pd = 5.5;
      for (const p of this.crew) {
        if (p.downed || (!p.connected && !p.isBot)) continue;
        const d = Math.hypot(p.x - s.x, p.y - s.y);
        if (d < pd && hasLOS(s.x, s.y, p.x, p.y, doors)) { prey = p; pd = d; }
      }
      const speed = (prey ? 3.1 : 1.7) + this.shiftCount * 0.06 + (this.wave - 1) * 0.15;
      if (prey) {
        this.followPath(s, prey.x, prey.y, speed, dt, doors);
        if (pd < 0.85 && s.hitCd <= 0) { s.hitCd = 0.9; this.hurt(prey, 16, 'sentry'); }
      } else {
        s.wait -= dt;
        if (Math.hypot(s.tx - s.x, s.ty - s.y) < 0.6 || s.wait <= 0) {
          const sec = SECTORS[Math.floor(this.rng() * 9)];
          s.tx = sec.x0 + 0.5 + this.rng() * (sec.x1 - sec.x0 - 1);
          s.ty = sec.y0 + 0.5 + this.rng() * (sec.y1 - sec.y0 - 1);
          s.wait = 14;
        }
        this.followPath(s, s.tx, s.ty, speed, dt, doors);
      }
    }

    // extraction
    if (this.extractionOpen) {
      const alive = this.crew.filter(c => c.connected || c.isBot);
      const inside = alive.filter(c => !c.downed && Math.hypot(c.x - EXTRACTION.x, c.y - EXTRACTION.y) < EXTRACTION.r);
      if (inside.length === alive.length && alive.length > 0) {
        this.extractionProgress += dt / 3;
        if (this.extractionProgress >= 1) this.endGame(true, this.room.mode === 'endless' ? 'Wave cleared!' : 'The crew escaped the anomaly!');
      } else this.extractionProgress = Math.max(0, this.extractionProgress - dt / 2);
    }
  }

  dash(p) {
    if (this.phase !== 'playing' || p.downed || this.now < p.dashCd) return;
    p.dashCd = this.now + 2.2;
    p.dashUntil = this.now + 0.28;
    const inp = p.input || {};
    if (Math.hypot(inp.x || 0, inp.y || 0) < 0.1) { p.vx = Math.cos(p.dir) * 9; p.vy = Math.sin(p.dir) * 9; }
    this.emit('dash', { id: p.id });
  }

  /* Per-player filtered snapshot: asymmetric information is the game. */
  snapshotFor(player) {
    const doors = this.effectiveDoors();
    const isNav = player.abilities && player.abilities.includes('navigator');
    const isScout = player.abilities && player.abilities.includes('scout');
    const reveal = this.now < this.revealUntil;
    const pulse = this.now < this.pulseUntil;
    return {
      t: 'state',
      phase: this.phase,
      countdown: Math.max(0, Math.ceil(this.countdown || 0)),
      now: Math.round(this.now * 10) / 10,
      timeLeft: Math.max(0, Math.ceil(this.timeLeft || 0)),
      shiftIn: Math.max(0, Math.ceil(this.shiftIn || 0)),
      wave: this.wave || 1,
      score: this.score || 0,
      objective: this.cfg ? this.objectiveText() : '',
      gensDone: this.gensDone || 0, gensNeed: this.cfg ? this.cfg.gens : 0,
      coresDone: this.coresDone || 0, coresNeed: this.cfg ? this.cfg.cores : 0,
      extractionOpen: this.cfg ? this.extractionOpen : false,
      extractionProgress: Math.round((this.extractionProgress || 0) * 100) / 100,
      gravitySector: this.gravitySector,
      frozen: this.now < this.freezeUntil,
      reveal, pulse,
      players: (this.crew || []).map(p => ({
        id: p.id, name: p.name, x: r2(p.x), y: r2(p.y), dir: r2(p.dir), hp: Math.ceil(p.hp),
        role: p.role, abilities: p.abilities, skin: p.skin || 0, downed: p.downed,
        connected: p.connected || p.isBot, isBot: !!p.isBot, bleed: Math.ceil(p.bleed || 0),
        revive: Math.round((p.reviveProgress || 0) * 100) / 100, repairing: p.repairing || null,
        dashReady: this.now >= (p.dashCd || 0),
        cds: Object.fromEntries(ROLES.map(r => [r, Math.max(0, Math.ceil((p.cooldowns[r] || 0) - this.now))])),
      })),
      gens: (this.gens || []).map(g => ({ id: g.id, x: g.x, y: g.y, progress: r2(g.progress), done: g.done, known: isNav || reveal || Math.hypot(g.x - player.x, g.y - player.y) < 9 })),
      cores: (this.cores || []).filter(c => !c.taken && (!c.hidden || isScout || pulse || reveal || Math.hypot(c.x - player.x, c.y - player.y) < 2.2))
        .map(c => ({ id: c.id, x: c.x, y: c.y, hidden: c.hidden, known: isNav || reveal || !c.hidden })),
      medkits: (this.medkits || []).filter(m => !m.taken).map(m => ({ id: m.id, x: m.x, y: m.y })),
      shards: (this.shards || []).filter(s => !s.taken && (isScout || pulse || Math.hypot(s.x - player.x, s.y - player.y) < 2.5)).map(s => ({ id: s.id, x: s.x, y: s.y })),
      vents: (this.vents || []).map(v => ({ x: v.x, y: v.y, active: v.active })),
      doors: Object.values(doors).map(d => ({ x: d.x, y: d.y, kind: d.kind, open: d.open, known: d.kind !== 'P' || isNav || reveal })),
      sentries: (this.sentries || []).filter(s => isScout || pulse || this.now < this.freezeUntil || Math.hypot(s.x - player.x, s.y - player.y) < 3.6)
        .map(s => ({ id: s.id, x: r2(s.x), y: r2(s.y), dir: r2(s.dir || 0) })),
      result: this.result || null,
    };
  }
}
function r2(n) { return Math.round(n * 100) / 100; }

module.exports = { Game, MAP_ROWS, W, H, SECTORS, EXTRACTION, ROLES, ROLE_COLORS, MISSIONS, findPath, isSolid };
