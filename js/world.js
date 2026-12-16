// world.js — 加载 ranch.glb，建实体索引（动物 / 静态），支撑动画与拾取
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// 注意：单实例的部件 sculta 不加序号后缀（如 dog_body），所以序号是可选的
const ANIMAL_RE = /^(sheepdog|chicken|horse|sheep|goose|duck|cow|cat|dog)_(.+?)(?:_(\d+))?$/;

/**
 * @returns {Promise<{
 *   animals: Array<any>, materials: Record<string, THREE.Material>,
 *   pickables: Array<{mesh: THREE.InstancedMesh, kind: string, ids: Int32Array}>,
 *   drawCalls: number, applyAnimal: (a:any)=>void, setAnimalYaw: (a:any, yaw:number)=>void
 * }>}
 */
export function loadWorld(scene, onProgress) {
  return new Promise((resolve, reject) => {
    new GLTFLoader().load(
      './assets/ranch_v2.glb',
      (gltf) => resolve(build(gltf, scene)),
      (e) => {
        if (e.total) onProgress?.(Math.round((e.loaded / e.total) * 100));
      },
      (e) => reject(e),
    );
  });
}

function build(gltf, scene) {
  const root = gltf.scene;
  root.updateMatrixWorld(true);

  /* ---------------- 1. 收集节点，分离动物与静态 ---------------- */
  const materials = {};
  const animalEntries = new Map();   // species -> Map(idx -> {parts:{part:[{mesh,iid}]}, ...})
  const animalBuckets = new Map();   // "species|part" -> {geo, mat, list:[{idx, m0}]}
  const staticList = [];

  const tmp = new THREE.Matrix4();
  const srcMeshes = [];
  root.traverse((o) => { if (o.isMesh) srcMeshes.push(o); });

  for (const mesh of srcMeshes) {
    const name = mesh.name || '';
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) if (m?.name && !materials[m.name]) materials[m.name] = m;

    const hit = ANIMAL_RE.exec(name);
    if (hit) {
      const species = hit[1];
      const part = hit[2];
      const idx = hit[3] ? parseInt(hit[3], 10) : 0;
      const key = species + '|' + part;
      let b = animalBuckets.get(key);
      if (!b) animalBuckets.set(key, (b = { geo: mesh.geometry, mat: mesh.material, list: [] }));
      b.list.push({ idx, m0: mesh.matrixWorld.clone() });

      let sp = animalEntries.get(species);
      if (!sp) animalEntries.set(species, (sp = new Map()));
      let ent = sp.get(idx);
      if (!ent) sp.set(idx, (ent = { species, index: idx, parts: [] }));
      ent.parts.push({ bucket: key, part });
    } else {
      staticList.push(mesh);
    }
  }

  /* ---------------- 2. 动物：每 (species,part) 一个 InstancedMesh ---------------- */
  const animals = [];
  const pickables = [];
  const packed = new THREE.Group();
  packed.name = 'packed';
  scene.add(packed);

  const animalPartMeshes = new Map(); // bucketKey -> {mesh, idxList:[]}

  for (const [key, b] of animalBuckets) {
    b.list.sort((p, q) => p.idx - q.idx);          // 保证 instanceId ↔ 动物序号一致
    const im = new THREE.InstancedMesh(b.geo, b.mat, b.list.length);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const ids = new Int32Array(b.list.length);
    b.list.forEach((e, i) => { im.setMatrixAt(i, e.m0); ids[i] = e.idx; });
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = true;
    im.receiveShadow = true;
    im.frustumCulled = false;
    im.name = 'a:' + key;
    packed.add(im);

    animalPartMeshes.set(key, { mesh: im, idxList: b.list.map((e) => e.idx), m0: b.list.map((e) => e.m0) });
    pickables.push({ mesh: im, kind: 'animal', species: key.split('|')[0], ids });
  }

  // 组装动物实体
  for (const [species, sp] of animalEntries) {
    for (const [idx, ent] of sp) {
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      const scl = new THREE.Vector3();
      let A0 = null;
      for (const p of ent.parts) {
        const rec = animalPartMeshes.get(p.bucket);
        const i = rec.idxList.indexOf(idx);
        p.mesh = rec.mesh;
        p.iid = i;
        p.m0 = rec.m0[i];
        if (p.part === 'body' || !A0) A0 = p.m0;
      }
      // 找到 body 的矩阵作为 A0（腿等部件被 dedup 后矩阵不同）
      const bodyPart = ent.parts.find((p) => p.part === 'body');
      A0 = bodyPart ? bodyPart.m0.clone() : ent.parts[0].m0.clone();
      A0.decompose(pos, quat, scl);

      const yaw = new THREE.Euler().setFromQuaternion(quat, 'YXZ').y;
      const a = {
        id: species + '_' + idx,
        species, index: idx,
        parts: ent.parts,
        A0, invA0: new THREE.Matrix4().copy(A0).invert(),
        pos: pos.clone(),
        home: pos.clone(),
        yaw,
        scale: scl.clone(),
        // 运行时状态（由 game.js 填充）
        hunger: 0.25, mood: 0.7, produce: 0, moving: false,
        target: null, bobT: Math.random() * 6.28,
      };
      animals.push(a);
    }
  }
  animals.sort((p, q) => (p.species < q.species ? -1 : p.species > q.species ? 1 : p.index - q.index));

  /* ---------------- 3. 静态：同几何同材质合批 + 同材质合并 ---------------- */
  const staticBuckets = new Map();
  const leftovers = [];
  for (const mesh of staticList) {
    const mk = Array.isArray(mesh.material) ? mesh.material.map((m) => m.uuid).join(',') : mesh.material.uuid;
    const k = mesh.geometry.uuid + '|' + mk;
    let b = staticBuckets.get(k);
    if (!b) staticBuckets.set(k, (b = { geo: mesh.geometry, mat: mesh.material, list: [] }));
    b.list.push(mesh);
  }

  for (const b of staticBuckets.values()) {
    if (b.list.length >= 2) {
      const im = new THREE.InstancedMesh(b.geo, b.mat, b.list.length);
      b.list.forEach((o, i) => im.setMatrixAt(i, o.matrixWorld));
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false;
      packed.add(im);
    } else {
      leftovers.push(b.list[0]);
    }
  }

  // 同材质的独立网格：合并几何，压 draw call
  const byMat = new Map();
  for (const o of leftovers) {
    const mat = o.material;
    const k = Array.isArray(mat) ? 'multi' : mat.uuid;
    let arr = byMat.get(k);
    if (!arr) byMat.set(k, (arr = []));
    arr.push(o);
  }
  const single = [];
  for (const arr of byMat.values()) {
    if (arr.length === 1) { single.push(arr[0]); continue; }
    const geos = [];
    for (const o of arr) {
      const g = o.geometry.clone();
      g.applyMatrix4(o.matrixWorld);
      // 只保留通用属性，避免属性不一致导致合并失败
      const keep = ['position', 'normal', 'uv'];
      for (const k of Object.keys(g.attributes)) if (!keep.includes(k)) g.deleteAttribute(k);
      geos.push(g);
    }
    try {
      const merged = mergeGeometries(geos, false);
      if (!merged) throw new Error('merge failed');
      const m = new THREE.Mesh(merged, arr[0].material);
      m.castShadow = true; m.receiveShadow = true;
      m.name = 'static:' + (arr[0].material?.name || 'mat');
      packed.add(m);
    } catch {
      for (const o of arr) single.push(o);
    }
  }
  for (const o of single) {
    packed.add(o);
    o.castShadow = true; o.receiveShadow = true;
  }

  /* ---------------- 4. 水面材质替换（transmission 在无 IBL 时发黑） ---------------- */
  // 用 Standard 而不是 Physical：clearcoat/transmission 在集显上逐像素太贵
  const waterMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x2b7fae),
    roughness: 0.10, metalness: 0.05,
    transparent: true, opacity: 0.84,
    envMapIntensity: 1.6,
    side: THREE.DoubleSide, depthWrite: false,
  });
  waterMat.name = 'water';
  packed.traverse((o) => {
    if (!o.isMesh) return;
    const m = o.material;
    if (m && m.name === 'water') o.material = waterMat;
  });
  materials.water = waterMat;

  /* ---------------- 4.5 集显优化 ----------------
   * 地面整块 5.8 万面、占满屏幕，是唯一的帧率瓶颈（隐藏地面 28→44fps）。
   * 三件事：① 地面不参与投影 ② 地面换 Lambert（草不需要 PBR 高光/IBL）
   * ③ flatShading，省掉法线 varying，正好是低多边形风格。 */
  const NO_CAST = new Set(['grass', 'water', 'stream', 'soil', 'crop']);
  packed.traverse((o) => {
    if (!o.isMesh) return;
    const n = o.material?.name;
    if (NO_CAST.has(n)) o.castShadow = false;
  });
  if (materials.grass) {
    const lam = new THREE.MeshLambertMaterial({
      color: materials.grass.color.clone(),
      flatShading: true,
    });
    lam.name = 'grass';
    packed.traverse((o) => {
      if (o.isMesh && o.material?.name === 'grass') o.material = lam;
    });
    materials.grass = lam;
  }
  if (materials.stream) {
    materials.stream.flatShading = true;
    materials.stream.needsUpdate = true;
  }

  /* ---------------- 5. 动物矩阵写入 ---------------- */
  const _m = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _e = new THREE.Euler();
  const _p = new THREE.Vector3();
  const _s = new THREE.Vector3();

  function applyAnimal(a) {
    const bob = a.moving ? Math.sin(a.bobT) * 0.045 : Math.sin(a.bobT * 0.4) * 0.012;
    _p.set(a.pos.x, a.pos.y + bob, a.pos.z);
    _e.set(0, a.yaw, 0, 'YXZ');
    _q.setFromEuler(_e);
    _s.copy(a.scale);
    const A = new THREE.Matrix4().compose(_p, _q, _s);
    const delta = A.multiply(a.invA0);
    for (const p of a.parts) {
      _m.multiplyMatrices(delta, p.m0);
      p.mesh.setMatrixAt(p.iid, _m);
    }
    a._dirty = true;
  }

  function flushAnimals() {
    for (const { mesh } of animalPartMeshes.values()) mesh.instanceMatrix.needsUpdate = true;
  }

  return {
    animals, materials, pickables, packed,
    applyAnimal, flushAnimals,
    drawCalls: packed.children.length,
    animalPartMeshes,
  };
}

/* unproject 辅助：把屏幕坐标转成 NDC */
export function screenToNDC(x, y) {
  return new THREE.Vector2(
    (x / innerWidth) * 2 - 1,
    -(y / innerHeight) * 2 + 1,
  );
}
