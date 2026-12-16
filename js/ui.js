// ui.js — DOM 面板（时间条 / 资源 / 检视面板 / 日志）
import { CFG } from './game.js';
import { STAGE_COLOR } from './crops.js';

const SPECIES_CN = { cow: '牛', horse: '马', sheep: '羊', cat: '猫', dog: '狗', chicken: '鸡', duck: '鸭', goose: '鹅', sheepdog: '牧羊犬' };
const PETS = ['cat', 'dog', 'sheepdog'];
const STAGE_CN = ['空地', '幼苗', '生长中', '成熟'];

export function createUI({ game, world, plotsApi, onSelect }) {
  const $ = (s) => document.querySelector(s);
  const el = {
    seasonName: $('#seasonName'), seasonBadge: $('#seasonBadge'),
    dayNum: $('#dayNum'), phaseFill: $('#phaseFill'),
    money: $('#resMoney'), rice: $('#resRice'), straw: $('#resStraw'), seed: $('#resSeed'),
    inspect: $('#inspect'), insTitle: $('#insTitle'), insBody: $('#insBody'),
    insClose: $('#insClose'), log: $('#log'), help: $('#help'),
  };

  let selection = null;
  let dirtyPanel = false;
  const cache = {};
  const logs = [];

  /* ---------------- 日志 ---------------- */
  function addLog(msg, kind) {
    const t = kind === 'season' ? '★' : '';
    logs.unshift({ msg, t, time: Date.now() });
    if (logs.length > 6) logs.pop();
    el.log.innerHTML = logs
      .map((l, i) => `<div class="l${i === 0 ? ' new' : ''}"><span class="t">${l.t}</span>${escapeHtml(l.msg)}</div>`)
      .join('');
  }
  const escapeHtml = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

  /* ---------------- 顶部 / 资源 ---------------- */
  function tick(state) {
    const season = CFG.seasonList[state.seasonIdx];
    if (cache.season !== season) {
      cache.season = season;
      el.seasonName.textContent = season;
      el.seasonBadge.dataset.s = season;
    }
    if (cache.day !== state.day) {
      cache.day = state.day;
      el.dayNum.textContent = state.day;
      dirtyPanel = true;          // 跨天刷新一次检视面板（不要每帧重建 DOM）
    }
    const w = Math.round(state.phase * 1000) / 10;
    if (cache.phase !== w) { cache.phase = w; el.phaseFill.style.width = w + '%'; }

    const set = (k, v) => {
      if (cache[k] !== v) { cache[k] = v; el[k].textContent = v; }
    };
    set('money', state.money);
    set('rice', state.rice);
    set('straw', state.straw);
    set('seed', state.seed);

    if (selection && dirtyPanel) { dirtyPanel = false; renderInspect(); }
  }

  /* ---------------- 速度按钮 ---------------- */
  document.querySelectorAll('.speed button').forEach((b) => {
    b.onclick = () => {
      const s = Number(b.dataset.speed);
      game.actions.setSpeed(s);
      document.querySelectorAll('.speed button').forEach((x) => x.classList.toggle('on', x === b));
      cache.speed = s;
    };
  });

  function setSpeedUI(s) {
    document.querySelectorAll('.speed button').forEach((x) => {
      x.classList.toggle('on', Number(x.dataset.speed) === s);
    });
  }

  /* ---------------- 检视面板 ---------------- */
  function bar(cls, v, color) {
    return `<div class="bar ${cls}"><i style="width:${Math.round(v * 100)}%;background:${color}"></i></div>`;
  }

  function renderInspect() {
    if (!selection) {
      el.inspect.classList.remove('hidden');
      el.insTitle.textContent = '农场总览';
      const st = game.state;
      el.insBody.innerHTML = `
        <div class="kv"><span>季节</span><b>${CFG.seasonList[st.seasonIdx]} · 第 ${st.day}/${CFG.daysPerSeason} 天</b></div>
        <div class="kv"><span>已获稻谷</span><b>${st.stats.harvested}</b></div>
        <div class="kv"><span>喂养次数</span><b>${st.stats.fed}</b></div>
        <div class="kv"><span>收产次数</span><b>${st.stats.collected}</b></div>
        <div class="acts">
          <button data-act="buySeed" ${st.money < CFG.seedPrice ? 'disabled' : ''}>买种子 ${CFG.seedPrice}金/${CFG.seedPack}袋</button>
          <button data-act="sellRice" ${st.rice <= 0 ? 'disabled' : ''}>卖稻谷 ${CFG.ricePrice}金/个</button>
          <button data-act="lamps" class="${st.lampsOn ? 'primary' : ''}">路灯：${st.lampsOn ? '开' : '关'}</button>
          <button data-act="reset">重置存档</button>
        </div>`;
      bindActs(el.insBody.querySelectorAll('button[data-act]'));
      return;
    }

    el.inspect.classList.remove('hidden');

    if (selection.kind === 'plot') {
      const p = game.state.plots[selection.id];
      const plot = plotsApi.plots[selection.id];
      const need = CFG.growDays;
      el.insTitle.textContent = `地块 #${selection.id + 1}`;
      const stage = p.stage;
      const growTxt = stage >= 1 && stage < 3 ? `${p.grown}/${need} 天` : '—';
      el.insBody.innerHTML = `
        <div class="kv"><span>状态</span><b style="color:#${(STAGE_COLOR[stage] || 0).toString(16).padStart(6, '0')}">${STAGE_CN[stage]}</b></div>
        <div class="kv"><span>生长</span><b>${growTxt}</b></div>
        <div class="kv"><span>今日浇水</span><b>${p.watered ? '已浇' : '未浇'}</b></div>
        <div class="acts">
          <button class="primary" data-act="plant" ${stage !== 0 || game.state.seed <= 0 ? 'disabled' : ''}>播种</button>
          <button data-act="water" ${stage < 1 || stage >= 3 || p.watered ? 'disabled' : ''}>浇水</button>
          <button class="primary" data-act="harvest" ${stage < 3 ? 'disabled' : ''}>收割</button>
        </div>`;
      bindActs(el.insBody.querySelectorAll('button[data-act]'));
      return;
    }

    if (selection.kind === 'animal') {
      const a = world.animals[selection.id];
      const s = game.state.animals[selection.id];
      const pet = PETS.includes(a.species);
      el.insTitle.textContent = `${SPECIES_CN[a.species] || a.species} · ${a.id}`;
      el.insBody.innerHTML = `
        <div class="kv"><span>饥饱度</span><b style="color:#e8a13a">${Math.round(s.hunger * 100)}%</b></div>
        ${bar('hunger', s.hunger, '#e8a13a')}
        <div class="kv" style="margin-top:6px"><span>心情</span><b style="color:#8fd35a">${Math.round(s.mood * 100)}%</b></div>
        ${bar('health', s.mood, '#8fd35a')}
        ${pet ? '' : `<div class="kv" style="margin-top:6px"><span>待收产物</span><b>${s.produce}</b></div>`}
        <div class="acts">
          <button class="primary" data-act="feed" ${game.state.straw < 1 || s.hunger < 0.12 ? 'disabled' : ''}>喂稻草</button>
          ${pet ? '' : `<button class="primary" data-act="collect" ${s.produce <= 0 ? 'disabled' : ''}>收产物</button>`}
        </div>`;
      bindActs(el.insBody.querySelectorAll('button[data-act]'));
    }
  }

  function bindActs(btns) {
    btns.forEach((b) => {
      b.onclick = (ev) => {
        ev.stopPropagation();
        const act = b.dataset.act;
        if (act === 'reset') { game.reset(); return; }
        if (act === 'lamps') game.actions.toggleLamps();
        else if (act === 'buySeed') game.actions.buySeed();
        else if (act === 'sellRice') game.actions.sellRice();
        else if (act === 'plant') game.actions.plant(selection.id);
        else if (act === 'water') game.actions.water(selection.id);
        else if (act === 'harvest') game.actions.harvest(selection.id);
        else if (act === 'feed') game.actions.feed(selection.id);
        else if (act === 'collect') game.actions.collect(selection.id);
        renderInspect();
        tick(game.state);
      };
    });
  }

  el.insClose.onclick = () => { selection = null; onSelect?.(null); renderInspect(); };

  function setSelection(sel) {
    selection = sel;
    dirtyPanel = false;
    renderInspect();
  }

  addEventListener('keydown', (ev) => {
    if (ev.code === 'KeyH') el.help.classList.toggle('hidden');
    if (ev.code === 'Space') {
      ev.preventDefault();
      const cur = game.state.speed === 0 ? 1 : 0;
      game.actions.setSpeed(cur);
      setSpeedUI(cur);
    }
    if (ev.code === 'Digit1') { game.actions.setSpeed(1); setSpeedUI(1); }
    if (ev.code === 'Digit2') { game.actions.setSpeed(4); setSpeedUI(4); }
    if (ev.code === 'Digit3') { game.actions.setSpeed(16); setSpeedUI(16); }
  });

  return { tick, addLog, setSelection, setSpeedUI, renderInspect };
}
