'use strict';
/* ECHO SHIFT server — static hosting + authoritative multiplayer.
   Zero dependencies. Run: node server.js   (PORT env var respected) */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { attachWebSocketServer } = require('./lib/ws');
const { Game, MAP_ROWS, W, H, SECTORS, EXTRACTION, ROLES, MISSIONS } = require('./lib/sim');

const PORT = process.env.PORT || 8080;
const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

const httpServer = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/health') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ ok: true, rooms: rooms.size })); }
  let file = url.pathname === '/' ? '/index.html' : url.pathname;
  file = path.normalize(path.join(PUBLIC, file));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) { // SPA fallback
      return fs.readFile(path.join(PUBLIC, 'index.html'), (e2, d2) => {
        if (e2) { res.writeHead(404); return res.end('Not found'); }
        res.writeHead(200, { 'Content-Type': MIME['.html'] }); res.end(d2);
      });
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'public, max-age=300' });
    res.end(data);
  });
});

/* ---------------- Rooms ---------------- */
const rooms = new Map();
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function makeCode() {
  let code;
  do { code = Array.from({ length: 6 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join(''); }
  while (rooms.has(code));
  return code;
}
function cleanName(n) { return String(n || 'Engineer').replace(/[^\w \-]/g, '').trim().slice(0, 16) || 'Engineer'; }

class Room {
  constructor(code) {
    this.code = code;
    this.players = new Map(); // id -> record
    this.hostId = null;
    this.mode = 'campaign';
    this.mission = 1;
    this.game = new Game(this);
    this.createdAt = Date.now();
    this.emptySince = null;
  }
  connectedPlayers() { return [...this.players.values()].filter(p => p.connected); }
  addPlayer(conn, opts) {
    const player = {
      id: crypto.randomBytes(6).toString('hex'),
      token: crypto.randomBytes(16).toString('hex'),
      name: cleanName(opts.name),
      skin: Math.max(0, Math.min(7, opts.skin | 0)),
      rolePref: ROLES.includes(opts.role) ? opts.role : null,
      ready: false, connected: true, conn,
      x: 2.5, y: 19.5, hp: 100, abilities: [], cooldowns: {}, input: { x: 0, y: 0, interact: false },
      lastMsgAt: Date.now(), msgCount: 0,
    };
    this.players.set(player.id, player);
    if (!this.hostId) this.hostId = player.id;
    conn.playerId = player.id;
    conn.roomCode = this.code;
    return player;
  }
  lobbyState() {
    return {
      t: 'lobby', code: this.code, hostId: this.hostId, mode: this.mode, mission: this.mission,
      phase: this.game.phase,
      missions: MISSIONS.slice(1).map((m, i) => ({ n: i + 1, name: m.name, brief: m.brief })),
      players: [...this.players.values()].map(p => ({
        id: p.id, name: p.name, skin: p.skin, rolePref: p.rolePref, ready: p.ready,
        connected: p.connected, isHost: p.id === this.hostId,
      })),
    };
  }
  broadcast(obj) {
    const text = JSON.stringify(obj);
    for (const p of this.players.values()) if (p.connected && p.conn) p.conn.send(text);
  }
  broadcastLobby() { this.broadcast(this.lobbyState()); }
  sendInit(player) {
    player.conn.send(JSON.stringify({
      t: 'init', code: this.code, you: player.id,
      map: { w: W, h: H, rows: MAP_ROWS, sectors: SECTORS, extraction: EXTRACTION },
    }));
  }
  startGame() {
    this.game = new Game(this);
    this.game.start();
    for (const p of this.connectedPlayers()) this.sendInit(p);
    this.broadcastLobby();
  }
}

function sendError(conn, msg) { conn.send(JSON.stringify({ t: 'error', msg })); }

attachWebSocketServer(httpServer, (conn) => {
  conn.on('message', (text) => {
    let msg;
    try { msg = JSON.parse(text); } catch (e) { return; }
    const room = conn.roomCode ? rooms.get(conn.roomCode) : null;
    const player = room && conn.playerId ? room.players.get(conn.playerId) : null;
    // simple flood guard
    if (player) {
      const now = Date.now();
      if (now - player.lastMsgAt > 1000) { player.lastMsgAt = now; player.msgCount = 0; }
      if (++player.msgCount > 90) return;
    }
    switch (msg.t) {
      case 'create': {
        if (rooms.size > 500) return sendError(conn, 'Server is full, try again shortly.');
        const code = makeCode();
        const r = new Room(code);
        if (['campaign', 'endless', 'solo'].includes(msg.mode)) r.mode = msg.mode;
        r.mission = Math.max(1, Math.min(5, msg.mission | 0 || 1));
        rooms.set(code, r);
        const p = r.addPlayer(conn, msg);
        p.ready = true;
        conn.send(JSON.stringify({ t: 'joined', code, you: p.id, token: p.token }));
        r.sendInit(p);
        r.broadcastLobby();
        break;
      }
      case 'join': {
        const code = String(msg.code || '').toUpperCase().trim();
        const r = rooms.get(code);
        if (!r) return sendError(conn, 'Room ' + code + ' not found. Check the code and try again.');
        if (r.connectedPlayers().length >= 4) return sendError(conn, 'That room is full (4 players).');
        if (r.game.phase === 'playing' || r.game.phase === 'countdown') return sendError(conn, 'That match is already in progress. Ask the host to return to the lobby.');
        const p = r.addPlayer(conn, msg);
        conn.send(JSON.stringify({ t: 'joined', code, you: p.id, token: p.token }));
        r.sendInit(p);
        r.broadcast({ t: 'notice', msg: p.name + ' joined the crew.' });
        r.broadcastLobby();
        break;
      }
      case 'rejoin': {
        const code = String(msg.code || '').toUpperCase().trim();
        const r = rooms.get(code);
        if (!r) return sendError(conn, 'That room no longer exists.');
        const p = [...r.players.values()].find(pl => pl.token === msg.token);
        if (!p) return sendError(conn, 'Could not restore your seat in that room.');
        p.connected = true; p.conn = conn;
        conn.playerId = p.id; conn.roomCode = code;
        conn.send(JSON.stringify({ t: 'joined', code, you: p.id, token: p.token, rejoined: true }));
        r.sendInit(p);
        r.broadcast({ t: 'notice', msg: p.name + ' reconnected.' });
        r.broadcastLobby();
        break;
      }
      case 'ready': if (player) { player.ready = !!msg.ready; room.broadcastLobby(); } break;
      case 'role': if (player && ROLES.includes(msg.role)) { player.rolePref = msg.role; room.broadcastLobby(); } break;
      case 'skin': if (player) { player.skin = Math.max(0, Math.min(7, msg.skin | 0)); room.broadcastLobby(); } break;
      case 'config':
        if (player && room.hostId === player.id && room.game.phase === 'lobby') {
          if (['campaign', 'endless', 'solo'].includes(msg.mode)) room.mode = msg.mode;
          if (msg.mission) room.mission = Math.max(1, Math.min(5, msg.mission | 0));
          room.broadcastLobby();
        }
        break;
      case 'start': {
        if (!player || room.hostId !== player.id) return;
        const crew = room.connectedPlayers();
        const min = room.mode === 'solo' ? 1 : 2;
        if (crew.length < min) return sendError(conn, room.mode === 'solo' ? 'You need to be in the room to start.' : 'Co-op needs at least 2 players. Invite a friend with the room code, or switch to Solo Training.');
        if (!crew.every(p => p.ready)) return sendError(conn, 'Everyone must press READY before launch.');
        room.startGame();
        break;
      }
      case 'again': // host: back to lobby after a match
        if (player && room.hostId === player.id) {
          room.game = new Game(room);
          for (const p of room.players.values()) p.ready = p.id === room.hostId;
          room.broadcastLobby();
        }
        break;
      case 'input':
        if (player && room.game.phase === 'playing') {
          const clamp = v => Math.max(-1, Math.min(1, Number(v) || 0));
          player.input = { x: clamp(msg.x), y: clamp(msg.y), interact: !!msg.interact };
        }
        break;
      case 'ability': if (player && ROLES.includes(msg.role)) room.game.useAbility(player, msg.role); break;
      case 'dash': if (player) room.game.dash(player); break;
      case 'ping':
        if (player) room.broadcast({ t: 'ping', from: player.name, x: Number(msg.x) || player.x, y: Number(msg.y) || player.y });
        break;
      case 'chat': {
        if (!player) break;
        const text2 = String(msg.msg || '').slice(0, 140).trim();
        if (text2) room.broadcast({ t: 'chat', from: player.name, msg: text2 });
        break;
      }
      case 'leave': conn.close(); break;
    }
  });

  conn.on('close', () => {
    const room = conn.roomCode ? rooms.get(conn.roomCode) : null;
    if (!room) return;
    const player = room.players.get(conn.playerId);
    if (!player || player.conn !== conn) return;
    player.connected = false;
    player.conn = null;
    player.ready = false;
    player.input = { x: 0, y: 0, interact: false };
    // host migration
    if (room.hostId === player.id) {
      const next = room.connectedPlayers()[0];
      room.hostId = next ? next.id : null;
      if (next) { next.ready = true; room.broadcast({ t: 'notice', msg: next.name + ' is now the host.' }); }
    }
    room.broadcast({ t: 'notice', msg: player.name + ' disconnected (seat held for reconnect).' });
    room.broadcastLobby();
    if (room.connectedPlayers().length === 0) room.emptySince = Date.now();
  });
});

/* Game loop: 20 Hz authoritative tick + per-player filtered snapshots */
setInterval(() => {
  for (const [code, room] of rooms) {
    if (room.connectedPlayers().length === 0) {
      if (room.emptySince && Date.now() - room.emptySince > 180000) rooms.delete(code);
      continue;
    }
    const game = room.game;
    if (game.phase === 'countdown' || game.phase === 'playing') {
      game.tick(0.05);
      const events = game.events.splice(0);
      for (const p of room.connectedPlayers()) {
        const snap = game.snapshotFor(p);
        snap.events = events;
        p.conn.send(JSON.stringify(snap));
      }
      if (game.phase === 'won' || game.phase === 'lost') room.broadcastLobby();
    } else if (game.events.length) {
      game.events.splice(0);
    }
  }
}, 50);

/* Heartbeat so dead connections are detected and seats freed for rejoin */
setInterval(() => {
  for (const room of rooms.values())
    for (const p of room.connectedPlayers()) if (p.conn) p.conn.ping();
}, 25000);

httpServer.listen(PORT, () => console.log('ECHO SHIFT server listening on http://localhost:' + PORT));
