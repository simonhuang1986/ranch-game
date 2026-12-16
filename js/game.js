// game.js — 游戏状态、时间、季节、作物与动物模拟、路灯、存档
import * as THREE from 'three';
import { heightAt } from './terrain.js';

export const CFG = {
  daySeconds: 40,
  daysPerSeason: 7,
  seasonList: ['春', '夏', '秋', '冬'],
  bounds: { x: 36, z: 25 },
  animalSpeed: 0.85,
  hungerPerDay: 0.17,
  petHungerPerDay: 0.10,
  growDays: 2,
  harvestRice: 6,
  harvestStraw: 3,
  seedPrice: 12, seedPack: 5,
  ricePrice: 8,
};

const SAVE_KEY = 'ranch_game_save_v3';
const PETS = ['cat', 'dog', 'sheepdog'];

export function createGame({ world, plotsApi, sceneCtl, terrain, onLog, onSeason, onNight }) {
  const { animals } = world;
  const { plots } = plotsApi;
  const sheds = terrain?.sheds || {};
  const FIELD = terrain?.field || null;

  // 稻田台地：牲畜不进去（宠物除外），避免踩在田面上
  function inField(x, z, pad = 0.6) {
    if (!FIELD) return false;
    return Math.abs(x - FIELD.cx) < FIELD.hw + pad && Math.abs(z - FIELD.cz) < FIELD.hd + pad;
  }

  /* ---------------- 状态 ---------------- */
  const state = {
    seasonIdx: 0,
    day: 1,
    phase: 0.30,
    speed: 1,
    money: 120,
    rice: 0,
    straw: 0,
    seed: 6,
    lampsOn: true,
    plots: plots.map(() => ({ stage: 0, grown: 0, watered: false })),
    animals: animals.map(() => ({ hunger: 0.25, mood: 0.7, produce: 0 })),
    stats: { harvested: 0, fed: 0, collected: 0, days: 0 },
  };

  function syncCrops() {
    for (let i = 0; i < state.plots.length; i++) plots[i].stage = state.plots[i].stage;
    plotsApi.syncCrops();
  }

  const log = (msg, kind = '') => onLog?.(msg, kind);
  const rng = (a, b) => a + Math.random() * (b - a);
  const isPet = (sp) => PETS.includes(sp);
  const groundY = (x, z) => (terrain ? heightAt(x, z) - 0.06 : 0.94);
  const isNight = () => state.phase > 0.80 || state.phase < 0.14;

  /* ---------------- 初始化动物 ---------------- */
  for (const a of animals) {
    a.pos.set(a.home.x, a.home.y, a.home.z);
    const s = sheds[a.species];
    if (s) {
      a.pos.x = s[0] + rng(-2.0, 2.0);
      a.pos.z = s[1] + rng(-1.4, 1.4);
    } else {
      a.pos.x += rng(-2.5, 2.5);
      a.pos.z += rng(-2.5, 2.5);
    }
    a.pos.y = groundY(a.pos.x, a.pos.z);
    a.target = null;
    a.pauseT = rng(0, 3);
    a.moving = false;
    world.applyAnimal(a);
  }

  /* ---------------- 时间 ---------------- */
  let lastNight = isNight();

  function update(dt) {
    if (state.speed === 0) return;
    const dayLen = CFG.daySeconds / state.speed;
    state.phase += dt / dayLen;
    while (state.phase >= 1) { state.phase -= 1; onNewDay(); }

    const n = isNight();
    if (n !== lastNight) { lastNight = n; onNight?.(n, state.lampsOn); }

    simulateAnimals(dt * state.speed);
  }

  function onNewDay() {
    state.stats.days++;

    // 作物
    for (const p of state.plots) {
      if (p.stage >= 1 && p.stage < 3) {
        if (p.watered) {
          p.grown++;
          if (p.grown >= CFG.growDays) { p.grown = 0; p.stage++; }
        }
        p.watered = false;
      }
    }

    // 动物
    for (let i = 0; i < state.animals.length; i++) {
      const s = state.animals[i];
      const pet = isPet(animals[i].species);
      s.hunger = Math.min(1, s.hunger + (pet ? CFG.petHungerPerDay : CFG.hungerPerDay));
      if (!state.lampsOn) s.mood = Math.max(0, s.mood - 0.06);
      if (s.hunger > 0.75) s.mood = Math.max(0, s.mood - 0.08);
      else if (s.hunger < 0.45) {
        s.mood = Math.min(1, s.mood + 0.04);
        if (!pet && s.produce < 3) s.produce++;
      }
    }
    syncCrops();

    state.day++;
    if (state.day > CFG.daysPerSeason) {
      state.day = 1;
      state.seasonIdx = (state.seasonIdx + 1) % 4;
      const name = CFG.seasonList[state.seasonIdx];
      sceneCtl.applySeason(name, world.materials);
      onSeason?.(name);
      log(`换季了 —— ${name}天`, 'season');
    }
    save();
  }

  /* ---------------- 动物漫游 / 回棚 ---------------- */
  function simulateAnimals(dt) {
    const B = CFG.bounds;
    const night = isNight();
    for (const a of animals) {
      const pet = isPet(a.species);
      const speed = CFG.animalSpeed * (pet ? 1.35 : 1);

      if (a.pauseT > 0) {
        a.pauseT -= dt;
        a.moving = false;
      } else if (!a.target) {
        const home = night ? sheds[a.species] : null;
        if (home) a.target = new THREE.Vector3(home[0] + rng(-2.6, 2.6), 0, home[1] + rng(-1.6, 1.6));
        else if (pet) a.target = new THREE.Vector3(rng(-B.x, B.x), 0, rng(-B.z, B.z));
        else {
          // 牲畜：随机点尽量避开稻田台地
          let tx = 0, tz = 0, tries = 0;
          do { tx = rng(-B.x, B.x); tz = rng(-B.z, B.z); tries++; }
          while (inField(tx, tz, 1.5) && tries < 24);
          a.target = new THREE.Vector3(tx, 0, tz);
        }
        a.moving = true;
      } else {
        const dx = a.target.x - a.pos.x;
        const dz = a.target.z - a.pos.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.8) {
          a.target = null;
          a.moving = false;
          a.pauseT = rng(1.5, night ? 12 : 7);
        } else {
          const step = Math.min(d, speed * dt);
          const nx = a.pos.x + (dx / d) * step;
          const nz = a.pos.z + (dz / d) * step;
          // 已经在田里的（比如出生点）允许走出去，外面的一律不进
          if (!pet && inField(nx, nz, 0.4) && !inField(a.pos.x, a.pos.z, 0.4)) {
            a.target = null;
            a.pauseT = rng(0.6, 2.2);
            a.moving = false;
          } else {
            a.pos.x = nx;
            a.pos.z = nz;
            const want = Math.atan2(-dz, dx);
            let diff = want - a.yaw;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            a.yaw += diff * Math.min(1, dt * 3.5);
            a.moving = true;
          }
        }
      }
      a.pos.x = Math.max(-B.x, Math.min(B.x, a.pos.x));
      a.pos.z = Math.max(-B.z, Math.min(B.z, a.pos.z));
      a.pos.y = groundY(a.pos.x, a.pos.z);
      a.bobT += dt * (a.moving ? 7.5 : 2.0);
      world.applyAnimal(a);
    }
    world.flushAnimals();
  }

  /* ---------------- 玩家动作 ---------------- */
  const actions = {
    plant(i) {
      const p = state.plots[i];
      if (p.stage !== 0) return log('这块地已经有作物了');
      if (state.seed <= 0) return log('没有种子，先去买（农场总览里）');
      state.seed--;
      p.stage = 1; p.grown = 0; p.watered = false;
      syncCrops();
      log(`播下稻种（第 ${i + 1} 号地）`);
      save();
    },
    water(i) {
      const p = state.plots[i];
      if (p.stage < 1 || p.stage >= 3) return log('不需要浇水');
      if (p.watered) return log('已经浇过了');
      p.watered = true;
      log(`给第 ${i + 1} 号地浇水`);
      save();
    },
    harvest(i) {
      const p = state.plots[i];
      if (p.stage < 3) return log('还没成熟');
      state.rice += CFG.harvestRice;
      state.straw += CFG.harvestStraw;
      state.stats.harvested += CFG.harvestRice;
      p.stage = 0; p.grown = 0; p.watered = false;
      syncCrops();
      log(`收割：+${CFG.harvestRice} 稻谷，+${CFG.harvestStraw} 稻草`);
      save();
    },
    feed(ai) {
      const s = state.animals[ai];
      if (state.straw < 1) return log('稻草不够，先种地收割');
      if (s.hunger < 0.12) return log('它不饿');
      state.straw--;
      s.hunger = Math.max(0, s.hunger - 0.45);
      s.mood = Math.min(1, s.mood + 0.06);
      state.stats.fed++;
      log(`喂养 ${animals[ai].id}`);
      save();
    },
    collect(ai) {
      const s = state.animals[ai];
      if (isPet(animals[ai].species)) return log('小猫小狗不产东西，摸摸就好');
      if (s.produce <= 0) return log('暂时没有产出');
      const n = s.produce;
      s.produce = 0;
      const rate = animals[ai].species === 'cow' ? 22 : animals[ai].species === 'sheep' ? 16 : 12;
      state.money += n * rate;
      state.stats.collected += n;
      log(`收获 ${animals[ai].id} 的产物 ×${n}：+${n * rate} 金币`);
      save();
    },
    buySeed() {
      if (state.money < CFG.seedPrice) return log('金币不够');
      state.money -= CFG.seedPrice;
      state.seed += CFG.seedPack;
      log(`买入 ${CFG.seedPack} 袋种子，-${CFG.seedPrice} 金币`);
      save();
    },
    sellRice() {
      if (state.rice <= 0) return log('没有稻谷可卖');
      const gain = state.rice * CFG.ricePrice;
      log(`卖出 ${state.rice} 稻谷，+${gain} 金币`);
      state.money += gain;
      state.rice = 0;
      save();
    },
    toggleLamps() {
      state.lampsOn = !state.lampsOn;
      onNight?.(isNight(), state.lampsOn);
      log(state.lampsOn ? '路灯已打开' : '路灯已关闭，夜里牲畜会掉心情');
      save();
    },
    setSpeed(s) { state.speed = s; },
  };

  /* ---------------- 存档 ---------------- */
  function save() {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify({
        v: 2,
        seasonIdx: state.seasonIdx, day: state.day, phase: state.phase,
        money: state.money, rice: state.rice, straw: state.straw,
        seed: state.seed, lampsOn: state.lampsOn,
        plots: state.plots, stats: state.stats,
        animals: state.animals.map((s, i) => ({
          hunger: s.hunger, mood: s.mood, produce: s.produce,
          x: +animals[i].pos.x.toFixed(2), z: +animals[i].pos.z.toFixed(2),
          yaw: +animals[i].yaw.toFixed(3),
        })),
      }));
    } catch { /* 隐私模式忽略 */ }
  }

  function load() {
    let raw;
    try { raw = localStorage.getItem(SAVE_KEY); } catch { return false; }
    if (!raw) return false;
    let d;
    try { d = JSON.parse(raw); } catch { return false; }
    if (!d || d.v !== 2) return false;
    state.seasonIdx = d.seasonIdx ?? 0;
    state.day = d.day ?? 1;
    state.phase = d.phase ?? 0.30;
    state.money = d.money ?? 120;
    state.rice = d.rice ?? 0;
    state.straw = d.straw ?? 0;
    state.seed = d.seed ?? 6;
    state.lampsOn = d.lampsOn !== false;
    state.stats = d.stats ?? state.stats;
    if (Array.isArray(d.plots) && d.plots.length === state.plots.length) state.plots = d.plots;
    if (Array.isArray(d.animals) && d.animals.length === state.animals.length) {
      d.animals.forEach((s, i) => {
        const a = animals[i];
        if (typeof s.x === 'number') a.pos.set(s.x, groundY(s.x, s.z), s.z);
        if (typeof s.yaw === 'number') a.yaw = s.yaw;
        world.applyAnimal(a);
      });
      state.animals = d.animals.map((s) => ({
        hunger: s.hunger ?? 0.25, mood: s.mood ?? 0.7, produce: s.produce ?? 0,
      }));
    }
    syncCrops();
    return true;
  }

  function reset() {
    try { localStorage.removeItem(SAVE_KEY); } catch { /* ignore */ }
    location.reload();
  }

  return { state, update, actions, save, load, reset, syncCrops, isNight, CFG };
}
