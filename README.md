# Cloudcarver

A calm, endless downhill snowboard ride in Three.js. Carve down a procedural
gully, float off kickers, weave between the pines. There is no way to wipe out:
landings always stick and trees and rocks just nudge you aside. Your best distance
is saved as you ride.

Installable, offline-capable PWA. No image textures, no post-processing, built for
a steady 60 fps on mid-range phones.

## Controls

On phones, Cloudcarver is played in **landscape**. Holding the phone upright shows a
prompt to turn it sideways and pauses the ride.

| Action            | Desktop                 | Touch                                         |
| ----------------- | ----------------------- | --------------------------------------------- |
| Steer / carve     | `A` / `D` or `←` / `→`  | Drag left/right anywhere (relative to touch start) |
| Ollie             | `Space`                 | Short tap, or a second finger while steering  |
| Wingsuit (open / fold; fold high up to dive flat on the board) | `Q` | Wing button, right edge (shows a board while flying) |
| Tuck / brake (board), dive / flare (wingsuit) | `W` / `S` or `↑` / `↓` | Drag up / down |
| Start             | `Space`                 | Short tap                                     |
| Settings          | Gear on the start screen | Gear on the start screen                     |

Settings (show distance and speed, both off by default; sound; music) are only reachable from the start screen,
between rides.

## Run

Requires Node 22.12+.

```bash
npm install
```

```bash
npm run dev
```

Vite prints a `Local` and a `Network` URL. Open the `Network` URL on a phone on
the same Wi-Fi and hold it in landscape to play. (The service worker is not active
in dev mode.)

Useful URL flags:

- `?debug`: FPS, quality tier, draw calls, triangles and chunk build time (bottom left)
- `?q=low` / `?q=high`: force the mobile or desktop quality tier

## Build

```bash
npm run build
```

```bash
npm run preview
```

`dist/` is a static site: `index.html`, hashed assets, `manifest.webmanifest` and a
Workbox service worker (`sw.js`) that precaches every build file. After one online
launch the game works in airplane mode.

To test offline: `npm run preview`, open `http://localhost:4173` once, stop the
server, reload. (Service workers need a secure context, so over the LAN without
HTTPS only `localhost` gets one.)

## Deploy (Vercel)

The repo is ready to deploy as a static site. `vercel.json` sets the Vite preset,
`dist` as the output, and cache headers (no-cache for `sw.js`, `registerSW.js` and the
manifest, so updates roll out; immutable for hashed `/assets`).

Either import the Git repo in the Vercel dashboard (no settings to change), or use
the CLI:

```bash
npm i -g vercel
```

```bash
vercel deploy --prod
```

## Deploy (GitHub Pages)

`.github/workflows/pages.yml` builds the game and publishes `dist/` on every push to
`main`. In the repo, Settings → Pages → Source must be **GitHub Actions**: "Deploy from a
branch" uploads the raw source, which shows an unstyled page and never starts the game.

Pages serves from a subfolder, so the workflow passes it to Vite as `BASE_PATH`. To try
that build locally:

```bash
BASE_PATH=/cloudcarver npm run build && BASE_PATH=/cloudcarver npm run preview
```

## Other scripts

- `npm run sim`: headless physics check. An autopilot rides 12 seeds through the real
  props and reports top speed, the slowest speed after the start (must never reach
  0: the run must never stall), air time, landing impacts and prop bumps. Run it
  after touching `src/config.js` or kicker shapes in `src/world/heightfield.js`.
- `npm run icons`: regenerates the PWA icons in `public/` (dependency-free PNG encoder).

## Project layout

See [docs/ART_STYLE.md](docs/ART_STYLE.md) for the art direction, and
[docs/DEV.md](docs/DEV.md) for architecture notes, the module contract, deviations
from the art spec and the plan for the next sessions.
