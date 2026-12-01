# Downhill

Endless downhill snowboarding in Three.js. Carve down a procedural gully, hit
kickers, dodge trees and rocks, and see how far you get.

Installable, offline-capable PWA. No image textures, no post-processing, built for
a steady 60 fps on mid-range phones.

## Controls

| Action            | Desktop                 | Touch                                         |
| ----------------- | ----------------------- | --------------------------------------------- |
| Steer / carve     | `A` / `D` or `←` / `→`  | Drag left/right anywhere (relative to touch start) |
| Ollie             | `Space`                 | Short tap                                     |
| Start / restart   | `Space`                 | Short tap                                     |

## Run

Requires Node 22.12+.

```bash
npm install
```

```bash
npm run dev
```

Vite prints a `Local` and a `Network` URL. Open the `Network` URL on a phone on
the same Wi-Fi to play there. (The service worker is not active in dev mode.)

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

## Other scripts

- `npm run sim`: headless physics check. An autopilot rides 12 seeds and reports top
  speed, air time, landing impacts and crashes. Run it after touching
  `src/config.js` or kicker shapes in `src/world/heightfield.js`.
- `npm run icons`: regenerates the PWA icons in `public/` (dependency-free PNG encoder).

## Project layout

See [docs/ART_STYLE.md](docs/ART_STYLE.md) for the art direction and module
contract, and [docs/DEV.md](docs/DEV.md) for the architecture notes and the plan for
the next sessions.
