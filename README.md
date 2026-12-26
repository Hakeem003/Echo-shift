# ECHO SHIFT

A 2–4 player cooperative multiplayer survival puzzle for the web.
You are rescue engineers trapped on a station caught in a time anomaly.
Every **60 seconds the station reconfigures** — alternate doors reroute,
hazard vents move, and gravity fails in a different sector. Repair
generators, recover energy cores, and get the **whole crew** to extraction
before the station collapses.

The twist: **every player has different information and abilities.**

| Role | Sees | Ability |
|---|---|---|
| 🧭 Navigator | Every objective on the map | **Echo Scan** — reveals hidden passages + all markers to everyone |
| 🔧 Engineer | — (repairs 2× faster) | **Overcharge** — instantly boosts a generator, or patches own suit |
| 👁 Scout | Invisible sentries + hidden cores | **Pulse** — exposes hidden threats to the whole crew |
| 🕹 Controller | — | **Override** — opens every door, freezes sentries |

With fewer than 4 players, unclaimed role abilities are distributed across
the crew, so every mechanic stays accessible in 2- and 3-player games.

## Modes
- **Co-op Campaign** — 5 missions of increasing difficulty.
- **Endless Survival** — escalating waves, team score chase.
- **Solo Training** — you + 2 AI engineers (VEGA and ORIN) who pathfind,
  repair, collect and revive autonomously.

## Features
- Genuine online multiplayer: private rooms, 6-character room codes,
  shareable invite links (`?room=CODE`), lobby with ready states and role
  selection, host-started matches, host migration, seat-hold reconnection
  (refresh or drop connection and you rejoin your exact seat).
- Authoritative server: movement speed, interactions, objectives, damage
  and win/loss are all validated server-side. Clients only send inputs.
  Per-player filtered snapshots enforce the asymmetric information
  (a non-Scout literally never receives invisible sentry positions).
- Desktop (WASD/arrows, E, Q, Shift dash, F ping, Enter chat, Esc pause)
  and mobile (virtual joystick, USE/ABILITY/DASH/PING buttons, responsive
  HUD, landscape-first). Installable PWA (manifest + service worker).
- Synthesized music + SFX (WebAudio, zero audio files), volume/mute,
  particle and screen-shake settings.
- Progression in `localStorage`: XP/levels, 8 unlockable suit colours,
  7 achievements, mission records, best Endless wave/score. No purchases.
- **Zero dependencies.** The WebSocket layer is implemented in-repo
  (`lib/ws.js`), so there is nothing to `npm install` and no API keys,
  accounts or backend configuration of any kind.

## Run locally
```bash
node server.js            # http://localhost:8080
PORT=3000 node server.js  # custom port
```
Open the URL, create a room, and share the code/link. For friends on your
LAN, share `http://<your-lan-ip>:8080`.

## Deploy to a public URL (pick one — all free tiers work)
The game needs **one long-running Node process** with WebSocket support.
Static-only hosting (GitHub Pages, itch.io HTML upload, Netlify static)
cannot run the multiplayer server by itself.

### Render (easiest)
1. Push this folder to a GitHub repo.
2. Render → New → Blueprint → select the repo (`render.yaml` is included),
   or New → Web Service with build command `echo ok` and start command
   `node server.js`.
3. Your game is live at `https://<name>.onrender.com` (HTTPS/WSS automatic).
   Note: free instances sleep when idle; first load after sleep takes ~30s.

### Railway / Fly.io / any Docker host
A `Dockerfile` is included:
```bash
docker build -t echo-shift .
docker run -p 8080:8080 echo-shift
```
On Fly.io: `fly launch` (it detects the Dockerfile), then `fly deploy`.
**Run exactly one instance** — rooms live in server memory (see Limitations).

### Your own VPS
```bash
git clone <your-repo> && cd echo-shift
PORT=8080 node server.js        # or use pm2 / a systemd unit
```
Put Caddy or nginx in front for HTTPS (Caddy: `reverse_proxy localhost:8080`
— WebSocket upgrade is handled automatically). HTTPS matters: browsers
require a secure context for PWA install and some mobile features.

### Publishing on game portals (itch.io, CrazyGames, Poki…)
1. Deploy the server first (above) so you have a public HTTPS URL.
2. **itch.io**: create a project, set kind to HTML, and either embed your
   deployed URL via an iframe in the project description/page, or upload a
   tiny `index.html` that iframes/redirects to it. The game itself cannot
   run from itch's static file hosting because it needs the Node server.
3. **CrazyGames / Poki**: submit the deployed URL through their developer
   portals. Their optional SDKs (ads, accounts) are not integrated; add
   them later if a portal requires it.

## Configuration
| Env var | Default | Purpose |
|---|---|---|
| `PORT` | `8080` | HTTP + WebSocket port |

That is the entire backend configuration. No secrets exist to configure.

## Architecture
```
server.js        HTTP static hosting + rooms/lobby/host migration/reconnect
lib/sim.js       Authoritative simulation (map, roles, objectives, SHIFT,
                 hazards, sentries, AI teammates, per-player snapshots)
lib/ws.js        Minimal RFC 6455 WebSocket server/client (no dependencies)
public/          Client: index.html, style.css, game.js, PWA manifest/SW/icons
test/bot-test.js Automated tests: real bot clients play real matches
```
Server ticks at 20 Hz and broadcasts per-player filtered snapshots.
Protocol is JSON over WebSocket (`create/join/rejoin/ready/role/config/
start/input/ability/dash/ping/chat`).

## Tests
```bash
npm test
```
Spawns the real server and verifies, with real network clients: ability
distribution for 2 players, Echo Shift door toggling, collapse defeat,
solo AI crew, room creation/joining by code, full-room and bad-code
rejection, 4-player lobby + roles + movement sync, Scout-only sentry
visibility, ability events, host migration, token reconnection, a full
2-player Mission 1 played to victory by navigating bots, and solo mode
with autonomous AI. All 19 checks pass (see TESTING notes in repo history).

## Known limitations (honest list)
- **Single server instance**: rooms are in memory. Horizontal scaling
  would need sticky sessions or a shared store (e.g. Redis) — not included.
- **No accounts/cloud saves**: progression is per-browser `localStorage`;
  clearing site data resets it. Team high scores are per-device, not global.
- **One station layout** with randomized objectives/hazards/gravity and
  reconfiguring doors, rather than multiple distinct maps. Mission variety
  comes from objectives, sentry counts, timers and shift pressure.
- **2.5D canvas rendering**, not full 3D — chosen for mobile performance
  and reliability.
- No voice chat (text chat + pings included), no matchmaking queue
  (private rooms by design), no portal SDKs/ads.
- Visual/touch QA was done by code review and automated protocol tests;
  please playtest on real iOS/Android devices before a public launch —
  especially joystick feel and audio unlock behaviour.

## Roadmap ideas
More station layouts, global leaderboards (needs a database), accounts,
spectator mode, seasonal events, portal SDK integration.
