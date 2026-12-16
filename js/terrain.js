// terrain.js — 读取 gen_world.py 导出的高度网格，做双线性采样
let DATA = null;

export async function loadTerrain() {
  const r = await fetch('./assets/terrain.json');
  if (!r.ok) throw new Error('terrain.json 加载失败 ' + r.status);
  DATA = await r.json();
  return DATA;
}

export function terrainData() { return DATA; }

/** three 坐标 (x, z) → 地面高度 y */
export function heightAt(x, z) {
  if (!DATA) return 1.0;
  const { half, step, grid, heights } = DATA;
  let gx = (x + half) / step;
  let gz = (z + half) / step;
  gx = Math.min(Math.max(gx, 0), grid - 1e-6);
  gz = Math.min(Math.max(gz, 0), grid - 1e-6);
  const i = Math.floor(gx), j = Math.floor(gz);
  const fx = gx - i, fz = gz - j;
  const h00 = heights[j][i], h10 = heights[j][i + 1];
  const h01 = heights[j + 1][i], h11 = heights[j + 1][i + 1];
  return (h00 * (1 - fx) * (1 - fz) + h10 * fx * (1 - fz)
        + h01 * (1 - fx) * fz + h11 * fx * fz);
}
