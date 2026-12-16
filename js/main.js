// main.js — 启动、拾取、路灯、牌匾、主循环
import * as THREE from 'three';
import { createScene } from './scene.js';
import { loadWorld, screenToNDC } from './world.js';
import { loadTerrain, heightAt } from './terrain.js';
import { createPlots } from './crops.js';
import { createGame, CFG } from './game.js';
import { createUI } from './ui.js';

const $ = (s) => document.querySelector(s);
const loadingEl = $('#loading');
const barEl = $('.lg-bar i');
const msgEl = $('.lg-msg');
const errEl = $('.lg-err');

async function boot() {
  const sceneCtl = createScene($('#app'));
  const { renderer, scene, camera, controls } = sceneCtl;
  const pickables = [];

  // 高度网格
  let terrain = null;
  try {
    terrain = await loadTerrain();
  } catch (e) {
    errEl.textContent = '加载地形数据失败：' + (e?.message || e);
    msgEl.textContent = '出错了';
    return;
  }

  // 场景几何
  let world;
  try {
    world = await loadWorld(scene, (p) => {
      barEl.style.width = Math.max(15, p) + '%';
      msgEl.textContent = '正在加载牧场… ' + p + '%';
    });
  } catch (e) {
    errEl.textContent = '加载 ranch_v2.glb 失败：' + (e?.message || e) +
      '\n\n请确认 assets/ranch_v2.glb 存在，并且是用 http 打开（不是 file://）。';
    msgEl.textContent = '出错了';
    return;
  }
  pickables.push(...world.pickables);

  const plotsApi = createPlots(scene, pickables, terrain);
  sceneCtl.applySeason('春', world.materials);

  /* ---------------- 路灯 ---------------- */
  const lampLights = [];
  const lampSpots = terrain.lamps || [];
  for (const [x, z] of lampSpots) {
    const y = heightAt(x, z) + 3.0;
    const l = new THREE.PointLight(0xffc774, 0, 22, 2);
    l.position.set(x, y, z);
    scene.add(l);
    lampLights.push(l);
    const halo = new THREE.Mesh(
      new THREE.SphereGeometry(0.55, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xffd79a, transparent: true, opacity: 0, depthWrite: false }),
    );
    halo.position.copy(l.position);
    scene.add(halo);
    l.userData.halo = halo;
  }
  const lampGlass = world.materials.lamp_glass;
  if (lampGlass) {
    lampGlass.emissive = new THREE.Color(0xffc46a);
    lampGlass.emissiveIntensity = 0;
  }

  /* ---------------- 牌匾 ---------------- */
  makeSign();

  function makeSign() {
    const gz = heightAt(0, 28);
    const cv = document.createElement('canvas');
    cv.width = 1400; cv.height = 260;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#4a2f16';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.strokeStyle = '#241405';
    ctx.lineWidth = 14;
    ctx.strokeRect(7, 7, cv.width - 14, cv.height - 14);
    ctx.fillStyle = '#f4d79a';
    ctx.font = 'bold 150px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Simon 的小牧场', cv.width / 2, cv.height / 2 + 6);

    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const mat = new THREE.MeshStandardMaterial({
      map: tex, roughness: 0.72, metalness: 0,
      emissive: new THREE.Color(0x2a1a08), emissiveIntensity: 0.35,
    });
    mat.name = 'sign';
    const geo = new THREE.PlaneGeometry(5.4, 1.0);

    const front = new THREE.Mesh(geo, mat);
    front.position.set(0, gz + 3.28, 28.30);
    front.name = 'sign_front';
    scene.add(front);

    const back = new THREE.Mesh(geo, mat);
    back.position.set(0, gz + 3.28, 27.70);
    back.rotation.y = Math.PI;
    back.name = 'sign_back';
    scene.add(back);
  }

  /* ---------------- 游戏 ---------------- */
  let ui = null;
  const game = createGame({
    world, plotsApi, sceneCtl, terrain,
    onLog: (m, k) => ui?.addLog(m, k),
    onSeason: (name) => ui?.addLog(`进入${name}季`, 'season'),
    onNight: (night, on) => ui?.addLog(night ? (on ? '天黑了，路灯亮起' : '天黑了，路灯没开') : '天亮了'),
  });

  const loaded = game.load();
  sceneCtl.applySeason(CFG.seasonList[game.state.seasonIdx], world.materials);
  sceneCtl.updateSun(game.state.phase);

  let selection = null;
  const selIndexByKey = new Map();
  world.animals.forEach((a, i) => selIndexByKey.set(a.species + ':' + a.index, i));

  ui = createUI({
    game, world, plotsApi,
    onSelect: (s) => { selection = s; updateRing(); },
  });
  ui.setSelection(null);
  ui.addLog(loaded ? '读取存档，继续经营' : '新牧场开张！先去地块播种吧');
  ui.setSpeedUI(game.state.speed);

  /* ---------------- 高亮环 ---------------- */
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x7cc9f5, transparent: true, opacity: 0.85,
    side: THREE.DoubleSide, depthWrite: false,
  });
  const ring = new THREE.Mesh(new THREE.RingGeometry(2.0, 2.45, 40), ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.visible = false;
  scene.add(ring);

  function updateRing() {
    if (!selection) { ring.visible = false; return; }
    ring.visible = true;
    if (selection.kind === 'plot') {
      const p = plotsApi.plots[selection.id];
      ring.position.set(p.x, p.y + 0.10, p.z);
      ring.scale.setScalar(1.35);
      ringMat.color.setHex(0x8fd35a);
    } else if (selection.kind === 'animal') {
      const a = world.animals[selection.id];
      ring.position.set(a.pos.x, a.pos.y + 0.06, a.pos.z);
      ring.scale.setScalar(0.9);
      ringMat.color.setHex(0x7cc9f5);
    }
  }

  /* ---------------- 拾取 ---------------- */
  const raycaster = new THREE.Raycaster();
  const meshes = pickables.map((p) => p.mesh);
  const meshMeta = new Map(pickables.map((p) => [p.mesh, p]));

  let down = { x: 0, y: 0, t: 0 };
  renderer.domElement.addEventListener('pointerdown', (e) => {
    down = { x: e.clientX, y: e.clientY, t: performance.now() };
  });
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (e.button !== 0) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    if (moved > 6 || performance.now() - down.t > 600) return;

    raycaster.setFromCamera(screenToNDC(e.clientX, e.clientY), camera);
    const hits = raycaster.intersectObjects(meshes, false);
    if (!hits.length) { selection = null; ui.setSelection(null); updateRing(); return; }
    const h = hits[0];
    const meta = meshMeta.get(h.object);
    if (!meta) { selection = null; ui.setSelection(null); updateRing(); return; }

    if (meta.kind === 'plot') {
      selection = { kind: 'plot', id: h.instanceId };
    } else if (meta.kind === 'animal') {
      const idx = meta.ids ? meta.ids[h.instanceId] : h.instanceId;
      const gi = selIndexByKey.get(meta.species + ':' + idx);
      if (gi === undefined) { selection = null; return; }
      selection = { kind: 'animal', id: gi };
    }
    ui.setSelection(selection);
    updateRing();
  });

  /* ---------------- 主循环 ---------------- */
  const clock = new THREE.Clock();
  let nightF = 0;

  function animate() {
    const dt = Math.min(clock.getDelta(), 0.1);
    game.update(dt);

    const phase = game.state.phase;
    sceneCtl.updateSun(phase);

    // 夜间系数：0 白天 → 1 深夜
    const dayCurve = Math.sin(Math.PI * phase);
    nightF = Math.min(1, Math.max(0, 1 - dayCurve * 1.55));
    const want = game.state.lampsOn ? nightF : 0;
    for (const l of lampLights) {
      const k = Math.max(0, Math.min(1, want * 1.6 - 0.15));
      l.intensity = 26 * k;
      if (l.userData.halo) {
        l.userData.halo.material.opacity = 0.34 * k;
        l.userData.halo.scale.setScalar(0.7 + 0.5 * k);
      }
    }
    if (lampGlass) lampGlass.emissiveIntensity = 0.15 + 1.5 * Math.max(0, want);

    ui.tick(game.state);
    if (selection?.kind === 'animal') updateRing();
    controls.update();
    renderer.render(scene, camera);
    requestAnimationFrame(animate);
  }

  barEl.style.width = '100%';
  msgEl.textContent = '进入牧场';
  setTimeout(() => loadingEl.classList.add('done'), 200);
  animate();

  /* ---------------- 调试 / 自动化钩子 ---------------- */
  window.__GAME__ = {
    get state() { return game.state; },
    get animals() { return world.animals.length; },
    get draws() { return renderer.info.render.calls; },
    get tris() { return renderer.info.render.triangles; },
    get night() { return nightF; },
    select: (kind, id) => { selection = { kind, id }; ui.setSelection(selection); updateRing(); },
    act: (name, arg) => game.actions[name]?.(arg),
    setSpeed: (s) => { game.actions.setSpeed(s); ui.setSpeedUI(s); },
    sync: () => game.syncCrops(),
    reset: () => game.reset(),
    animalPos: (i) => {
      const a = world.animals[i];
      return [a.pos.x, a.pos.y + 1.0, a.pos.z];
    },
    animalInfo: (i) => {
      const a = world.animals[i];
      return { id: a.id, species: a.species, x: +a.pos.x.toFixed(1), z: +a.pos.z.toFixed(1) };
    },
    ground: (x, z) => heightAt(x, z),
    pick: (cx, cy) => {
      camera.updateMatrixWorld(true);
      raycaster.setFromCamera(screenToNDC(cx, cy), camera);
      return raycaster.intersectObjects(meshes, false).slice(0, 4).map((h) => ({
        name: h.object.name || h.object.type, iid: h.instanceId,
        d: +h.distance.toFixed(1), kind: meshMeta.get(h.object)?.kind,
      }));
    },
    proj: (x, y, z) => {
      camera.updateMatrixWorld(true);
      const v = new THREE.Vector3(x, y, z).project(camera);
      return [(v.x * 0.5 + 0.5) * innerWidth, (-v.y * 0.5 + 0.5) * innerHeight];
    },
    look: (px, py, pz, tx, ty, tz) => {
      camera.position.set(px, py, pz);
      controls.target.set(tx, ty, tz);
      controls.update();
    },
    focusPlot: (i) => {
      const p = plotsApi.plots[i];
      camera.position.set(p.x + 7, p.y + 5.5, p.z + 9);
      controls.target.set(p.x, p.y + 0.6, p.z);
      controls.update();
    },
    scene, camera, renderer, controls,
  };
}

boot();
