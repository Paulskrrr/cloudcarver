# Art Style & Visual Architecture Specification

## 1. Visual Direction & Core Philosophy
* **Reference Aesthetic:** Inspired by *Astroneer*—calm, tactile, optimistic, and smoothly sculpted low-poly 3D.
* **Core Principles:**
  * **No Photographic Textures:** Rely entirely on smooth PBR shaders, vertex colors, slope/height gradients, and procedural geometry.
  * **Tactile Matte Surfaces:** Primary world surfaces (snow, terrain, foliage, clothing) should feel like smooth molded clay or soft matte vinyl.
  * **Clean Silhouettes & High Readability:** Forms must be chunky, gently beveled, and readable at high downhill speeds without high-frequency visual noise.
  * **Performance Target:** Smooth 60 FPS in WebGL / Three.js using shared materials, geometry instancing, and minimal post-processing.

---

## 2. Color Palette & Material System

### Primary Palette
| Role | Color Name | Hex Code | Material Finish |
| :--- | :--- | :--- | :--- |
| **Snow (Lit)** | Soft Cream White | `#F7F8FC` | Matte (`roughness: 0.82`, `metalness: 0.0`) |
| **Snow (Shaded / Crevices)** | Calm Periwinkle | `#94A3E8` | Matte (`roughness: 0.82`, `metalness: 0.0`) |
| **Steep Rock / Cliffs** | Warm Terracotta | `#C86D51` | Matte Flat-Shaded (`roughness: 0.88`) |
| **Secondary Rock / Boulders** | Muted Slate-Violet | `#6D6A8A` | Matte Flat-Shaded (`roughness: 0.88`) |
| **Alpine Foliage (Dark)** | Deep Teal-Sage | `#4E8C87` | Matte (`roughness: 0.80`) |
| **Alpine Foliage (Light)** | Soft Mint-Sage | `#6BA89E` | Matte (`roughness: 0.80`) |
| **Accent / Rails & Markers** | Mustard Yellow | `#F2B84B` | Semi-Matte (`roughness: 0.45`) |
| **Accent / Ramps & Trim** | Warm Coral | `#EE6C5B` | Semi-Matte (`roughness: 0.45`) |
| **Accent / Boost & Emissives** | Bright Cyan | `#5CC8D7` | Emissive (`emissiveIntensity: 1.2`) |

### Sky & Atmosphere Gradient
* **Sky Zenith (Top):** Calm Cerulean (`#6C9BE0`)
* **Sky Mid-Tone:** Soft Lilac (`#C5B9E8`)
* **Sky Horizon & Distance Fog:** Warm Apricot / Peach (`#FBD1B7`)

### Material Rules
* **Shared Palette Materials:** Instantiate a centralized `materials.js` dictionary rather than creating unique materials per mesh.
* **Contrast via Specular Separation:** Keep 90% of the scene matte (`roughness: 0.80–0.90`). Reserve glossy reflections (`roughness: 0.12–0.20`) exclusively for the rider's goggle visor, snowboard base, and ice patches.
* **Subtle Fresnel Rim:** Apply a soft, low-intensity Fresnel rim tint to snow and terrain shaders to give rolling hills a velvety, sunlit sheen.

---

## 3. Lighting, Atmosphere & Renderer Settings
* **Renderer:** `THREE.WebGLRenderer` with `antialias: true`, `outputColorSpace = THREE.SRGBColorSpace`, `toneMapping = THREE.ACESFilmicToneMapping`, `toneMappingExposure = 1.05`, and `PCFSoftShadowMap`.
* **Sky Dome:** Large back-side `SphereGeometry` rendered with a custom 3-stop vertical gradient shader (`#FBD1B7` → `#C5B9E8` → `#6C9BE0`) with `depthWrite: false`.
* **Distance Fog:** `THREE.FogExp2(0xFBD1B7, density)` matched to the sky horizon color so distant mountains and tree lines dissolve seamlessly into pastel silhouettes.
* **Lighting Rig:**
  * **Fill Light:** `THREE.HemisphereLight(0xB8D0F5, 0xF5E6DC, 0.9)` for soft, pastel global illumination.
  * **Key Light:** Single `THREE.DirectionalLight(0xFFF3E0, 1.4)` angled low across the slope to sculpt terrain undulations with soft, cool-tinted shadows (`2048x2048` shadow map, frustum tightly fitted around the player camera).

---

## 4. Environment, Props & Character Modeling Rules

### Terrain & Slopes
* Flowing, organic rolling hills, natural half-pipe gullies, and smooth rollers with smoothly interpolated vertex normals.
* Color blending driven by world-space surface normal `Y` (slope angle): gentle slopes render in snow (`#F7F8FC` / `#94A3E8`), transitioning smoothly into exposed terracotta (`#C86D51`) or slate-violet (`#6D6A8A`) rock on steep cliff faces (`normal.y < 0.65`).

### Props (Instanced via `THREE.InstancedMesh`)
* **Alpine Pines:** Built from 3–4 stacked, softly beveled cones (`#4E8C87` / `#6BA89E`), crowned with rounded, thick snow caps (`#F7F8FC`) that look like smooth frosting.
* **Boulders & Outcrops:** Chunky low-poly icosahedrons/dodecahedrons with subtle vertex displacement and `flatShading: true` to contrast crisp rock planes against smooth snow.
* **Park Features (Rails, Kickers, Gates):** Thick, rounded tubular geometry and clean curved ramps in mustard (`#F2B84B`) and coral (`#EE6C5B`) with thin emissive cyan (`#5CC8D7`) edge strips for clear trajectory telegraphing.

### Snowboarder Character
* Chunky, toy-like silhouette with rounded forms (puffy jacket, rounded helmet, oversized goggles, twin-tip snowboard).
* Articulated or tilt-driven body lean synced to carving angle, jump tuck, and landing compression.

---

## 5. Motion VFX & Camera Feel
* **Carve Ribbon Trail:** Ground-hugging semi-transparent ribbon mesh (`#C5D1F5`, `opacity: 0.45`) emitted from the board's active edge while grounded, fading smoothly behind the rider.
* **Snow Puff Particles:** Lightweight instanced low-poly spheres (`IcosahedronGeometry`, detail `1`, `#F7F8FC`) spawned on hard carves and landings; animate outward velocity while scaling smoothly down to `0`.
* **Dynamic Camera:** Smooth spring-damped third-person follow camera with subtle horizontal carve sway and a gentle FOV expansion (`+5°` to `+8°`) proportional to speed.