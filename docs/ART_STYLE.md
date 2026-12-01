# Downhill — Art Style (stand-in)

> **Note:** this file is a stand-in. The original ART_STYLE.md was not included in
> the first-session brief, so these values were chosen to match its outline
> (palette, lighting, materials, file structure, update loop). Replace this file
> with the real doc and reconcile `src/art/palette.js` and `src/art/lighting.js`:
> every colour and light value in the game comes from those two files.

## Look

Stylized low-poly alpine morning. Clean, readable shapes, flat-shaded props on
smooth-shaded snow, cold blue shadows against warm sunlight, one saturated
accent colour (the rider). No image textures: all surface variation comes from
vertex colours, lighting and geometry.

## Palette (`src/art/palette.js`)

| Token          | Hex       | Use                                   |
| -------------- | --------- | ------------------------------------- |
| skyZenith      | `#3d6fb6` | top of the sky dome                   |
| skyHorizon     | `#cfe3f3` | horizon band, fog, clear colour       |
| sunGlow        | `#fff1d6` | sun disc and halo in the sky dome     |
| snowLit        | `#f4f8fc` | flat, sunlit snow                     |
| snowGroomed    | `#ffffff` | groomed corridor lane                 |
| snowShade      | `#b9cde4` | steep faces, gully walls              |
| kicker         | `#a9c6ea` | packed, icy snow on kickers (must read from far away) |
| rock           | `#5d6270` | rocks, exposed cliff bands            |
| pineDark       | `#1f4a3c` | lower tree tiers                      |
| pineLight      | `#2f6b4f` | upper tree tiers                      |
| trunk          | `#5a3d2b` | tree trunks                           |
| snowCap        | `#eef4fa` | snow on tree tops                     |
| riderJacket    | `#ff5a36` | accent: the rider is always the most saturated thing on screen |
| riderPants     | `#2b2f45` | pants, gloves                         |
| board          | `#ffd23f` | snowboard                             |
| helmet         | `#f4f4f4` | helmet                                |
| goggles        | `#1b1d26` | goggle lens                           |
| trail          | `#9fbbdc` | carve trail                           |
| puff           | `#ffffff` | snow spray particles, wind streaks    |

## Lighting (`src/art/lighting.js`)

- **Hemisphere light**: sky `#cfe3ff`, ground `#e8eef6` (snow bounce), intensity 0.95.
  Provides the blue fill so shadowed snow reads cold, not grey.
- **Sun**: directional, warm `#fff3e0`, intensity 1.55, coming from behind-right of
  the rider and high, so the rider's shadow falls ahead-left where the camera sees it.
- **Shadows**: only the sun casts. The shadow camera follows the rider in a tight
  orthographic frustum and is snapped to shadow-map texels to stop shimmering.
- **Fog**: linear, colour = skyHorizon, so terrain dissolves into the sky dome.
- No tone mapping: keeps snow whites white and saves per-fragment work.

## Materials (`src/art/materials.js`)

- One shared instance per material, created once at startup.
- Terrain: `MeshLambertMaterial`, vertex colours, smooth normals (analytic from the heightfield).
- Props (trees, rocks, rider): `MeshLambertMaterial`, `flatShading: true`.
- Sky: custom `ShaderMaterial` gradient dome (horizon → zenith + sun glow), no fog.
- FX: unlit shader / basic materials, transparent, `depthWrite: false`.

Slope colouring on terrain: snowLit on gentle ground → snowShade as steepness
rises → rock on very steep faces; groomed lane brightens the corridor centre;
kickers tinted with `kicker`.

## File structure

```
src/
  art/        palette, materials, sky, lighting, rider mesh, prop geometry
  world/      heightfield (pure math), terrain chunks, obstacles
  player/     state machine + states (ride, air, crash)
  camera/     chase camera (includes speed FOV)
  fx/         carve trail, snow puffs, wind streaks
  input/      keyboard + touch
  ui/         DOM HUD, overlays, storage
```

## Update loop contract

Every visual module is a class with:

```js
constructor(scene, ...deps)
update(dt, playerState)   // called once per rendered frame
reset()                   // optional: clear state on restart
dispose()                 // free GPU resources
```

`playerState` is the read-only snapshot written by `Player` each frame:
`{ state, position, velocity, normal, heading, steer, speed, speedFrac,
grounded, airTime, stateTime, distance, events }` where `events` holds one-frame
flags (`launched`, `landed`, `landImpact`, `ollie`, `crashed`).

Visual modules never write to the player or the physics; they only read the snapshot.

## Build order

1. Scene, sky dome, fog, lighting, terrain material with slope colouring
2. Rider mesh, trees, rocks
3. Carve trail, snow puffs
4. Speed FOV, wind streaks

## Performance rules

- No post-processing passes, no image textures.
- Shared materials and geometries; instanced props.
- Fixed-size pools for everything that spawns (particles, trail, streaks, chunks).
- Dispose anything temporary (e.g. part geometries after merging).
