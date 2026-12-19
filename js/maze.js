// Maze on a tile grid: odd/odd tiles are cells, tiles between them are passages, the rest is solid steel.
// Long hallways come from a "keep going straight" bias in the carving.
export function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
export const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]]; // +x, +z, -x, -z

export function makeMaze(N, seed, straight = 0.8, loops = 0.07) {
  const R = rng(seed);
  const W = 2 * N + 1;
  const g = new Uint8Array(W * W);
  const at = (x, y) => y * W + x;
  const c = N >> 1;
  const vis = new Uint8Array(N * N);
  vis[c * N + c] = 1; g[at(2 * c + 1, 2 * c + 1)] = 1;
  const stack = [[c, c, -1]];
  while (stack.length) {
    const [x, y, ld] = stack[stack.length - 1];
    const opts = [];
    for (let d = 0; d < 4; d++) { const nx = x + DIRS[d][0], ny = y + DIRS[d][1]; if (nx >= 0 && ny >= 0 && nx < N && ny < N && !vis[ny * N + nx]) opts.push(d); }
    if (!opts.length) { stack.pop(); continue; }
    const d = (ld >= 0 && opts.includes(ld) && R() < straight) ? ld : opts[Math.floor(R() * opts.length)];
    const nx = x + DIRS[d][0], ny = y + DIRS[d][1];
    vis[ny * N + nx] = 1;
    g[at(2 * x + 1 + DIRS[d][0], 2 * y + 1 + DIRS[d][1])] = 1;
    g[at(2 * nx + 1, 2 * ny + 1)] = 1;
    stack.push([nx, ny, d]);
  }
  // a few loops so you can circle around the thing chasing you
  for (let y = 1; y < W - 1; y++) for (let x = 1; x < W - 1; x++) {
    if (g[at(x, y)] || (x % 2) === (y % 2)) continue;
    const horiz = x % 2 === 0; // wall between left/right cells
    const a = horiz ? g[at(x - 1, y)] && g[at(x + 1, y)] : g[at(x, y - 1)] && g[at(x, y + 1)];
    if (a && R() < loops) g[at(x, y)] = 1;
  }
  const open = (x, y) => x >= 0 && y >= 0 && x < W && y < W && g[at(x, y)] === 1;
  const sx = 2 * c + 1, sy = 2 * c + 1;
  // exit = border cell farthest (by walking) from the start
  const dStart = bfs(g, W, sx, sy);
  let best = -1, ex = 0, ey = 0, ox = 0, oy = 0;
  for (let i = 0; i < N; i++) {
    for (const [cx, cy, bx, by] of [[2 * i + 1, 1, 2 * i + 1, 0], [2 * i + 1, W - 2, 2 * i + 1, W - 1], [1, 2 * i + 1, 0, 2 * i + 1], [W - 2, 2 * i + 1, W - 1, 2 * i + 1]]) {
      const d = dStart[at(cx, cy)];
      if (d > best) { best = d; ex = bx; ey = by; ox = cx; oy = cy; }
    }
  }
  g[at(ex, ey)] = 1;
  const exitDir = [ex - ox, ey - oy]; // points out of the maze
  const dExit = bfs(g, W, ex, ey);
  return { N, W, g, at, open, sx, sy, ex, ey, exitDir, dExit, dStart, R };
}

export function bfs(g, W, sx, sy) {
  const d = new Int32Array(W * W).fill(-1);
  const q = new Int32Array(W * W); let h = 0, t = 0;
  d[sy * W + sx] = 0; q[t++] = sy * W + sx;
  while (h < t) {
    const i = q[h++], x = i % W, y = (i / W) | 0;
    for (const [dx, dy] of DIRS) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= W) continue;
      const j = ny * W + nx;
      if (g[j] && d[j] < 0) { d[j] = d[i] + 1; q[t++] = j; }
    }
  }
  return d;
}

// is there a clear line between two world points (in tile units)? Walks the grid.
export function lineClear(m, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const steps = Math.ceil(Math.hypot(dx, dy) * 4) + 1;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const x = Math.floor(ax + dx * t), y = Math.floor(ay + dy * t);
    if (!m.open(x, y)) return false;
  }
  return true;
}
