// Quality tier picked once at startup. Override with ?q=low or ?q=high.

export const LOW = {
  name: 'mobile',
  pixelRatio: 1.5,
  minPixelRatio: 1.0, // adaptive resolution floor
  antialias: false,
  shadowMapSize: 1024,
  shadowExtent: 16, // half-size of the shadow frustum in metres
  shadowRadius: 2,
  terrainSegX: 64, // valley columns (~1.5 m on the track, ~7 m at the rim)
  terrainSegZ: 34, // rows per 64 m chunk (~1.9 m)
  terrainOuterCols: 18, // per side, over the hills beyond the valley rim
  terrainCastShadow: false,
  chunksBehind: 1,
  chunksAhead: 5,
  fogFar: 280, // fully fogged here (must stay inside the chunks ahead)
  forestPerChunk: 36, // small far pines on the mountain sides (world/forest.js)
  treesPerChunk: 26, // split over 3 pine variants (classic / tall / young)
  rocksPerChunk: 9,
  outcropsPerChunk: 4,
  shrubsPerChunk: 8,
  propLod: 0, // 7-sided pines without the underside ring
  particles: 220,
  puffDensity: 0.75, // share of each burst / spray rate that this tier emits
  streaks: 28,
  trailPoints: 160,
  adaptive: true,
};

export const HIGH = {
  name: 'desktop',
  pixelRatio: 2,
  minPixelRatio: 1.0,
  antialias: true,
  shadowMapSize: 2048,
  shadowExtent: 34,
  shadowRadius: 4,
  terrainSegX: 128, // ~0.8 m on the track, ~3.6 m at the rim
  terrainSegZ: 52, // ~1.2 m
  terrainOuterCols: 32,
  terrainCastShadow: true,
  chunksBehind: 1,
  chunksAhead: 6,
  fogFar: 360,
  forestPerChunk: 80,
  treesPerChunk: 40,
  rocksPerChunk: 12,
  outcropsPerChunk: 6,
  shrubsPerChunk: 14,
  propLod: 1,
  particles: 560,
  puffDensity: 1,
  streaks: 60,
  trailPoints: 300,
  adaptive: false,
};

export function detectQuality() {
  const forced = new URLSearchParams(location.search).get('q');
  let mobile;
  if (forced === 'low') mobile = true;
  else if (forced === 'high') mobile = false;
  else {
    const coarse = matchMedia('(pointer: coarse)').matches;
    const touchMac = navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent); // iPadOS
    mobile = coarse || touchMac || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  }
  const q = { ...(mobile ? LOW : HIGH) };
  q.pixelRatio = Math.min(window.devicePixelRatio || 1, q.pixelRatio);
  return q;
}
