// What one player hears of another. Blocks, and Minecraft's yaw: 0 looks along +z, 90 along -x.

export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const round = (x, n) => Math.round(x * n) / n + 0;

export const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** Loudness 0..1: full within 2 blocks, then as 1/distance, faded to nothing over the last 40%. */
export const loudness = (d, hear) => d >= hear ? 0 : Math.min(1, 2 / d) * (1 - smooth((d - 0.6 * hear) / (0.4 * hear)));

/** -1 left .. 1 right of where `me` looks. Somebody very near, above or below is near the middle. */
export function side(me, them) {
  const x = them.x - me.x, z = them.z - me.z, a = me.yaw * Math.PI / 180;
  return clamp((x * -Math.cos(a) + z * -Math.sin(a)) / (distance(me, them) + 0.5), -1, 1);
}

/** 1 straight ahead .. -1 behind. */
function ahead(me, them) {
  const x = them.x - me.x, z = them.z - me.z, a = me.yaw * Math.PI / 180;
  return clamp((x * -Math.sin(a) + z * Math.cos(a)) / (distance(me, them) + 0.5), -1, 1);
}

/** [gain, pan, muffle] as the listener's browser gets it, or null when there is nothing to hear.
 * Coarse on purpose: smooth to the ear, of little use for working out where somebody is. */
export function hearing(me, them, wall, hear) {
  if (!them.alive) return null;
  const d = distance(me, them);
  let g = loudness(d, hear), m = 0.6 * d / hear + 0.12 * Math.max(0, -ahead(me, them));
  if (wall) { g *= 0.45; m += 0.4; }
  g = round(g, 200);
  return g > 0 ? [g, round(side(me, them), 20), round(clamp(m, 0, 1), 20)] : null;
}
