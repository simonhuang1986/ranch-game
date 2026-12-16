// crops.js — 地块与稻谷（运行时用 three 程序化生成，不依赖新资产）
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const PLOT = { cols: 4, rows: 4, size: 5, step: 7.5, ox: -32, oz: -20, y: 1.05 };
export const PLANTS_PER_PLOT = 9;      // 3x3
export const STAGE_COLOR = [0x000000, 0x8fd35a, 0x6aa83a, 0xd9b34a];
export const STAGE_SCALE = [0, 0.30, 0.62, 1.0];

function makeSoilGeometry() {
  const g = new THREE.BoxGeometry(PLOT.size, 0.10, PLOT.size);
  return g;
}

function makeRiceGeometry() {
  // 一株稻：3 片斜的细四棱锥（低多边形）
  const blades = [];
  for (let i = 0; i < 3; i++) {
    const c = new THREE.ConeGeometry(0.085, 1.0, 4, 1, false);
    c.translate(0, 0.5, 0);
    const m = new THREE.Matrix4();
    const ang = (i / 3) * Math.PI * 2;
    m.makeRotationFromEuler(new THREE.Euler(0.16 * Math.cos(ang), ang, 0.16 * Math.sin(ang)));
    c.applyMatrix4(m);
    blades.push(c);
  }
  return mergeGeometries(blades, false) || blades[0];
}

export function createPlots(scene, pickables, terrain) {
  const n = PLOT.cols * PLOT.rows;
  const heights = terrain?.plots?.map((p) => p.h) ?? [];
  const plots = [];
  for (let r = 0; r < PLOT.rows; r++) {
    for (let c = 0; c < PLOT.cols; c++) {
      const id = r * PLOT.cols + c;
      plots.push({
        id,
        row: r, col: c,
        x: PLOT.ox + c * PLOT.step,
        z: PLOT.oz + r * PLOT.step,
        y: heights[id] ?? 1.0,
        stage: 0,
      });
    }
  }

  /* ---- 土块 ---- */
  const soilMat = new THREE.MeshStandardMaterial({
    color: 0x5a4028, roughness: 0.96, metalness: 0,
  });
  soilMat.name = 'soil';
  const soil = new THREE.InstancedMesh(makeSoilGeometry(), soilMat, n);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s1 = new THREE.Vector3(1, 1, 1);
  for (const p of plots) {
    m4.compose(new THREE.Vector3(p.x, p.y - 0.03, p.z), q, s1);
    soil.setMatrixAt(p.id, m4);
  }
  soil.instanceMatrix.needsUpdate = true;
  soil.receiveShadow = true;
  soil.castShadow = false;
  soil.frustumCulled = false;
  soil.name = 'plots:soil';
  scene.add(soil);
  pickables.push({ mesh: soil, kind: 'plot', ids: null });

  /* ---- 稻谷 ---- */
  const cropMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.78, metalness: 0, vertexColors: false,
  });
  cropMat.name = 'crop';
  const total = n * PLANTS_PER_PLOT;
  const crops = new THREE.InstancedMesh(makeRiceGeometry(), cropMat, total);
  crops.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  crops.castShadow = true;
  crops.receiveShadow = true;
  crops.frustumCulled = false;
  crops.name = 'plots:crop';

  const offsets = [];
  for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
    offsets.push([(b - 1) * 1.5, (a - 1) * 1.5]);
  }

  const col = new THREE.Color();
  const tmpM = new THREE.Matrix4();
  const tmpQ = new THREE.Quaternion();
  const tmpP = new THREE.Vector3();
  const tmpS = new THREE.Vector3();

  function syncCrops() {
    for (const p of plots) {
      const sc = STAGE_SCALE[p.stage] ?? 0;
      col.setHex(STAGE_COLOR[p.stage] ?? 0x000000);
      for (let k = 0; k < PLANTS_PER_PLOT; k++) {
        const i = p.id * PLANTS_PER_PLOT + k;
        const [dx, dz] = offsets[k];
        tmpP.set(p.x + dx, p.y + 0.03, p.z + dz);
        tmpQ.setFromEuler(new THREE.Euler(0, (p.id * 37 + k * 71) % 360 * 0.0174533, 0));
        tmpS.set(sc, sc * (0.9 + (k % 3) * 0.09), sc);
        tmpM.compose(tmpP, tmpQ, tmpS);
        crops.setMatrixAt(i, tmpM);
        crops.setColorAt(i, col);
      }
    }
    crops.instanceMatrix.needsUpdate = true;
    if (crops.instanceColor) crops.instanceColor.needsUpdate = true;
  }

  syncCrops();
  scene.add(crops);

  return { plots, soil, crops, syncCrops, n };
}
