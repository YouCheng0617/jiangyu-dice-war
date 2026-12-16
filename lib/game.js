// 規則引擎：伺服器用它結算行動，瀏覽器用同一份函式算出可點的目標與勝率。
import { getMap } from './mapgen.js';

export const NATIONS = {
  JP: { name: '日本', color: 'var(--n-JP)', skill: '天皇', desc: '每 2 回合可免費（不算行動）把首都遷到任意自有領土；目的地原有標記清空，但舊首都身上的標記會跟著帶過去。皇居防守：攻打日本首都時，攻方修正 −1。' },
  UK: { name: '英國', color: 'var(--n-UK)', skill: '日不落', desc: '跨海戰鬥修正 +2（抵銷跨海 −1 後淨 +1，成功率略高於失敗率）。第一回合可連續開墾兩塊地。' },
  US: { name: '美國', color: 'var(--n-US)', skill: '空運專家', desc: '進攻修正 +1。機場只要 5 礦（其他國家 10 礦）；有可用機場的領土可以空運到任何無主的空地開墾，擲 1 顆骰，只有出 1 失敗。' },
  IT: { name: '義大利', color: 'var(--n-IT)', skill: '美食家', desc: '領土需 2 層標記才失守（首都 4 層）；每 3 回合可免費清除一塊領土 1 層標記。' },
  FR: { name: '法國', color: 'var(--n-FR)', skill: '馬奇諾防線', desc: '進攻修正 +1。敵人從陸路進攻時，首都與首都相鄰的領土修正 −2，其他領土 −1；跨海進攻不受影響。' },
  DE: { name: '德國', color: 'var(--n-DE)', skill: '閃電戰', desc: '德國領土即使有標記也能出兵。進攻成功（含大成功）後可再進攻一次，本回合最多連續進攻 2 次；額外的那次進攻修正 −1，失敗仍進入冷卻。' },
  SU: { name: '蘇聯', color: 'var(--n-SU)', skill: '冬將軍', desc: '敵人奪下蘇聯領土時，該地附帶焦土：佔領方 3 回合內不能從該地出兵或開墾。攻打蘇聯領土時攻方 −1（凍土防禦）。' },
};
NATIONS.KR = { name: '韓國', color: 'var(--n-KR)', skill: '仁川奇襲', desc: '每回合額外 +1 礦。有佔領標記的領土可以出兵；從有佔領標記的領土出兵時，攻擊 +1。' };
NATIONS.TW = { name: '台灣', color: 'var(--n-TW)', skill: '刺蝟防線', desc: '台灣擁有 2 塊以上沿海領土時，防禦 +1；擁有山地領土時，防禦 +1（兩者各上限 +1）。開墾山地的判定 +1（出 1 或 6 才失敗的骰點視為 +1 後判定）。' };
export const NATION_KEYS = Object.keys(NATIONS);
export const RES_LABEL = { CS: '大成功', S: '成功', F: '失敗', CF: '大失敗' };
export const MAP_TYPES = { continent: '大陸', islands: '群島', mixed: '混合' };
export const MAP_SIZES = { small: '小', medium: '中', large: '大' };
// 各地圖大小的回合上限：超過就結算，國力高者勝，同分平局
export const ROUNDS_BY_SIZE = { small: 25, medium: 32, large: 40 };
export const roundCap = (st) => ROUNDS_BY_SIZE[st.mapSize] || ROUNDS_BY_SIZE.small;
export const MAX_PLAYERS = 4;
export const MIN_PLAYERS = 2;
// 4 人對戰一定要用大圖
export const sizeOk = (n, size) => n < 4 || size === 'large';
export const CAP_LIVES = 2; // 首都被攻陷幾次才滅國
export const PORT_COST = 5; // 第一座港口要花的礦
export const PORT_STEP = 2; // 每多一座港口，費用再 +2
export const AIRPORT_COST = 10; // 機場要花的礦
export const US_AIRPORT_COST = 5; // 美國（空運專家）的機場費用
export const airportCost = (st, s) => (st.players[s]?.nation === 'US' ? US_AIRPORT_COST : AIRPORT_COST);
export const ORE_CAP = 25; // 礦庫上限
export const CAP_ORE = 1; // 首都每回合額外產的礦

const roll = (n) => 1 + Math.floor(Math.random() * n);
const randSeed = () => Math.floor(Math.random() * 2147483647);

export function newRoom(code) {
  return {
    code, phase: 'lobby', mapType: 'mixed', mapSize: 'small', seed: randSeed(), why: null,
    players: [], round: 0, cur: 0, capPicks: 0,
    t: [], cd: {}, chain: null, devLeft: 0, usedExtra: false,
    log: [], ev: null, evId: 0, winner: -1, ver: 0,
  };
}
export function newPlayer(name) {
  return { name: (name || '玩家').slice(0, 12), nation: null, online: true, alive: true, cap: -1, capLost: 0, last: -99, first: true, ore: 0 };
}

// 房主收到新玩家時呼叫：湊滿 4 人就自動換成大圖
export function addPlayer(st, name) {
  st.players.push(newPlayer(name));
  if (!sizeOk(st.players.length, st.mapSize)) { st.mapSize = 'large'; st.seed = randSeed(); }
}

export const mapOf = (st) => getMap(st.mapType, st.seed, st.mapSize);
export const natOf = (st, s) => NATIONS[st.players[s]?.nation] || { name: '？', color: '#888888' };
const tn = (st, t) => mapOf(st).T[t].name;

// ── 查詢 ─────────────────────────────────────────
export function cnt(st, s) { let c = 0; for (const x of st.t) if (x.o === s) c++; return c; }
// 國力：領土數，加上港口與機場（權重 0.5）；用於國力差修正與時間到的勝負
export const POWER_FACILITY_W = 0.5;
export function power(st, s) {
  let f = 0;
  for (const x of st.t) if (x.o === s && (x.port || x.airport)) f++;
  return cnt(st, s) + POWER_FACILITY_W * f;
}
export function isCap(st, t) { const o = st.t[t].o; return o >= 0 && st.players[o].cap === t; }
export function need(st, t) {
  const o = st.t[t].o;
  // 一般領土 2 層、首都 3 層；義大利的一般領土也是 2 層，首都 4 層（美食家）
  let n = isCap(st, t) ? 3 : 2;
  if (o >= 0 && st.players[o].nation === 'IT' && isCap(st, t)) n++;
  return n;
}
export function scorched(st, t) { return st.t[t].sc >= st.round; }
// 礦：每回合開始時，把自己所有領土的礦產（首都額外 +1）加進礦庫
export function income(st, s) {
  const M = mapOf(st); let n = 0;
  for (let t = 0; t < st.t.length; t++) if (st.t[t].o === s) n += M.T[t].ore || 0;
  const c = st.players[s].cap;
  if (c >= 0 && st.t[c].o === s) n += CAP_ORE; // 首都不論土地，每回合固定多 1 礦
  if (st.players[s].nation === 'KR') n += 1; // 韓國：漢江奇蹟，每回合額外 +1 礦
  return n;
}
// 沿海：領土有任何一格與海相接（內陸不能蓋港口）
export function isCoastal(st, t) {
  const M = mapOf(st);
  return M.T[t].cells.some((c) => {
    const x = c % M.W, y = (c / M.W) | 0;
    return [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
      const nx = x + dx, ny = y + dy;
      return nx < 0 || ny < 0 || nx >= M.W || ny >= M.H || !M.land[ny * M.W + nx];
    });
  });
}
export const portsOf = (st, s) => st.t.reduce((n, x) => n + (x.o === s && x.port ? 1 : 0), 0);
export const portCost = (st, s) => PORT_COST + PORT_STEP * portsOf(st, s);
// 港口：沿海、沒有標記、沒有其他設施的自有領土；費用隨已有港口數遞增，有港口的領土才能跨海出兵或開墾
export function canBuildPort(st, s, t) {
  return (st.players[s].ore || 0) >= portCost(st, s) && usable(st, t, s) && !st.t[t].port && !st.t[t].airport && isCoastal(st, t);
}
export function portOptions(st, s) {
  const out = [];
  for (let t = 0; t < st.t.length; t++) if (canBuildPort(st, s, t)) out.push(t);
  return out;
}
// 機場：任何沒有標記、沒有其他設施的自有領土都能蓋；兩座機場之間可以空運（視同跨海）
export function canBuildAirport(st, s, t) {
  return (st.players[s].ore || 0) >= airportCost(st, s) && usable(st, t, s) && !st.t[t].port && !st.t[t].airport;
}
export function airportOptions(st, s) {
  const out = [];
  for (let t = 0; t < st.t.length; t++) if (canBuildAirport(st, s, t)) out.push(t);
  return out;
}
// 出兵路線：陸路相鄰、有港口的海路，或雙方都有機場的空運；沒有路線回傳 null
export function linkKind(st, src, t) {
  const M = mapOf(st), a = st.t[src], b = st.t[t];
  if (M.landAdj[src].has(t)) return 'land';
  if (a.port && M.seaAdj[src].has(t)) return 'sea';
  if (a.airport && b.airport) return 'air';
  return null;
}
export function usable(st, t, s) { const x = st.t[t]; return x.o === s && x.m === 0 && x.sc < st.round; }
// 能否出兵：一般領土需無標記；德國的領土即使有標記也能出兵（閃電戰）
export function canSend(st, t, s) {
  const x = st.t[t];
  const n = st.players[s].nation;
  return x.o === s && x.sc < st.round && (x.m === 0 || n === 'DE' || n === 'KR');
}
export function cooldown(st, s, t) {
  if (isCap(st, t)) return 0;
  const v = st.cd[s + '_' + t];
  return v !== undefined && v >= st.round ? v : 0;
}
export function skillEvery(nation) { return nation === 'JP' ? 2 : nation === 'IT' ? 3 : 0; }
export function skillReady(st, s) {
  const p = st.players[s]; const k = skillEvery(p.nation);
  return k > 0 && st.round - p.last >= k;
}

// d12：1 = 大失敗、12 = 大成功（各 1/12）。2–11 加修正值 ≥ 7 為成功。
// 修正值：國力差 (敵方國力 − 我方國力) ÷ 3（上限 ±1）、跨海 −1、國家技能；總和限制在 ±4。國力 = 領土數 + 0.5 × 港口與機場。
export function odds(st, s, src, t) {
  const M = mapOf(st);
  const a = st.players[s], di = st.t[t].o, d = st.players[di];
  let mod = 0; const notes = [];
  const diff = power(st, di) - power(st, s);
  const sm = Math.max(-1, Math.min(1, Math.trunc(diff / 3)));
  if (sm) { mod += sm; notes.push(['國力差', sm]); }
  const sea = !M.landAdj[src].has(t);
  if (sea) {
    mod -= 1; notes.push(['跨海', -1]);
    if (a.nation === 'UK') { mod += 2; notes.push(['日不落', 2]); }
  }
  if (sea && d.nation === 'TW') { mod -= 1; notes.push(['海峽屏障', -1]); }
  if (M.T[t].mtn) { mod -= 1; notes.push(['山脈防守', -1]); }
  if (M.T[src].mtn) { mod -= 1; notes.push(['山脈出兵', -1]); }
  if (d.nation === 'FR' && !sea && d.cap >= 0) {
    // 陸路攻擊：首都與首都相鄰的領土 −2，其他領土 −1；跨海不受影響
    const near = t === d.cap || M.landAdj[t].has(d.cap);
    const v = near ? -2 : -1;
    mod += v; notes.push(['馬奇諾防線', v]);
  }
  mod = Math.max(-4, Math.min(4, mod));
  const tCap = t === d.cap, sCap = src === a.cap;
  if (a.nation === 'US') { mod += 1; notes.push(['美國進攻', 1]); }
  if (a.nation === 'FR') { mod += 1; notes.push(['法國進攻', 1]); }
  if (a.nation === 'DE' && st.chain === 'atk') { mod -= 1; notes.push(['閃電戰第二擊', -1]); }
  if (a.nation === 'KR' && st.t[src].m > 0) { mod += 1; notes.push(['仁川奇襲', 1]); }
  if (d.nation === 'TW') {
    // 刺蝟防線：台灣擁有 2 塊以上沿海領土 → 防禦 +1；擁有山地領土 → 防禦 +1（各上限 +1）
    let coast = 0, mtnOwned = 0;
    for (let i = 0; i < M.n; i++) if (st.t[i].o === di) { if (isCoastal(st, i)) coast++; if (M.T[i].mtn) mtnOwned++; }
    if (coast >= 2) { mod -= 1; notes.push(['刺蝟防線·沿海', -1]); }
    if (mtnOwned >= 1) { mod -= 1; notes.push(['刺蝟防線·山地', -1]); }
  }
  if (d.nation === 'SU') { mod -= 1; notes.push(['凍土防禦', -1]); }
  if (tCap && d.nation === 'JP') { mod -= 1; notes.push(['皇居防守', -1]); }
  const strip = [];
  for (let r = 1; r <= 12; r++) strip.push(rollRes(r, mod, tCap, sCap));
  const c = { CS: 0, S: 0, F: 0, CF: 0 };
  for (const x of strip) c[x]++;
  return { mod, notes, strip, c, sea, tCap, sCap, src, need: need(st, t) };
}
function rollRes(r, mod, tCap, sCap) {
  if (r === 12) return tCap ? 'S' : 'CS'; // 首都沒有大成功
  if (r === 1) return sCap ? 'F' : 'CF'; // 從首都出兵沒有大失敗
  return r + mod >= 7 ? 'S' : 'F';
}

export function devOptions(st, s) {
  const M = mapOf(st), out = new Map();
  // 美國（空運專家）：有可用的機場，就能空運到任何無主的空地（視同跨海）
  const airOK = st.players[s].nation === 'US' && [...Array(M.n).keys()].some((i) => st.t[i].airport && usable(st, i, s));
  for (let t = 0; t < M.n; t++) {
    if (st.t[t].o !== -1) continue;
    let land = false, sea = false;
    for (const n of M.landAdj[t]) if (usable(st, n, s)) { land = true; break; }
    if (!land) for (const n of M.seaAdj[t]) if (usable(st, n, s) && st.t[n].port) { sea = true; break; }
    // 空運開墾：擲 1 顆 d6，只有出 1 失敗（失敗率 1/6）
    const air = !land && !sea && airOK;
    if (!land && !sea && !air) continue;
    const mtn = !!M.T[t].mtn;
    // 需擲 d6 的次數：港口跨海一次、山脈一次，疊加上限 3；空運只擲 1 顆
    const dice = air ? 1 : Math.min(3, (sea ? 1 : 0) + (mtn ? 1 : 0));
    // 台灣的山地開墾判定 +1：擲骰點數加 1 後再判斷失敗
    const bonus = mtn && st.players[s].nation === 'TW' ? 1 : 0;
    out.set(t, { sea, air, mtn, dice, failOn: air ? [1] : [1, 6], bonus });
  }
  return out;
}
export function atkOptions(st, s) {
  const M = mapOf(st), out = [];
  for (let src = 0; src < M.n; src++) {
    if (!canSend(st, src, s)) continue;
    const cands = new Set(M.adj[src]);
    if (st.t[src].airport) for (let t = 0; t < M.n; t++) if (st.t[t].airport) cands.add(t);
    for (const t of cands) {
      const o = st.t[t].o;
      if (o < 0 || o === s || !st.players[o].alive) continue;
      if (!linkKind(st, src, t)) continue; // 跨海需要港口，空運需要雙方機場
      if (cooldown(st, s, t)) continue;
      out.push({ src, t });
    }
  }
  return out;
}
export function bestSrc(st, s, t) {
  const M = mapOf(st); let b = -1, bv = -1e9;
  const cands = new Set(M.adj[t]);
  if (st.t[t].airport) for (let x = 0; x < M.n; x++) if (st.t[x].airport) cands.add(x);
  for (const src of cands) {
    if (!canSend(st, src, s)) continue;
    if (!linkKind(st, src, t)) continue;
    const o = odds(st, s, src, t);
    const v = o.c.CS * 1.2 + o.c.S - o.c.CF * 0.5;
    if (v > bv) { bv = v; b = src; }
  }
  return b;
}
export function moveOptions(st, s) {
  const M = mapOf(st), p = st.players[s], out = [];
  if (p.cap < 0) return out;
  for (const t of M.landAdj[p.cap]) if (st.t[t].o === s && st.t[t].m === 0) out.push(t);
  return out;
}
// 日本「天皇」：免費遷都到任意自有領土
export function emperorOptions(st, s) {
  const p = st.players[s], out = [];
  if (p.nation !== 'JP' || p.cap < 0 || !skillReady(st, s)) return out;
  for (let t = 0; t < st.t.length; t++) if (st.t[t].o === s && t !== p.cap) out.push(t);
  return out;
}
// 首都被攻陷後，要重新選的首都
export function needsCapital(st, s) { const p = st.players[s]; return !!p && p.alive && p.cap < 0; }
export function recapOptions(st, s) {
  const out = [];
  for (let t = 0; t < st.t.length; t++) if (st.t[t].o === s) out.push(t);
  return out;
}
export function clearOptions(st, s) {
  const p = st.players[s];
  if (p.nation !== 'IT' || !skillReady(st, s)) return [];
  const out = [];
  for (let t = 0; t < st.t.length; t++) if (st.t[t].o === s && st.t[t].m > 0) out.push(t);
  return out;
}
export function capOptions(st) {
  const M = mapOf(st), out = [];
  const caps = st.players.map((p) => p.cap).filter((c) => c >= 0);
  for (let t = 0; t < M.n; t++) {
    if (st.t[t].o !== -1) continue;
    if (caps.some((c) => M.adj[c].includes(t))) continue;
    out.push(t);
  }
  return out;
}

// ── 結算 ─────────────────────────────────────────
function log(st, s, text) {
  st.log.push({ r: st.round, s, text });
  if (st.log.length > 80) st.log.splice(0, st.log.length - 80);
}
function setEv(st, ev) { st.evId++; st.ev = { id: st.evId, ...ev }; }

export const RECOVER = 3; // 連續幾回合沒被加標記，就自動消除 1 層
function startTurn(st) {
  const p = st.players[st.cur];
  st.chain = null; st.usedExtra = false;
  const healed = [];
  for (let t = 0; t < st.t.length; t++) {
    const x = st.t[t];
    if (x.o === st.cur && x.m > 0 && st.round - x.mt >= RECOVER) {
      x.m--; x.mt = st.round; if (x.m === 0) x.mb = -1;
      healed.push(tn(st, t));
    }
  }
  if (healed.length) log(st, st.cur, `駐軍整頓：${healed.join('、')} 標記 −1`);
  p.ore = Math.min(ORE_CAP, (p.ore || 0) + income(st, st.cur));
  st.devLeft = p.first && p.nation === 'UK' ? 2 : 1;
}
function endTurn(st) {
  if (st.phase !== 'play') return;
  st.players[st.cur].first = false;
  const n = st.players.length; let i = st.cur;
  for (let k = 0; k < n; k++) {
    i = (i + 1) % n;
    if (i === 0) st.round++;
    if (st.players[i].alive) break;
  }
  if (st.round > roundCap(st)) { endByTime(st); return; }
  st.cur = i;
  startTurn(st);
}
function checkWin(st) {
  const alive = st.players.map((p, i) => (p.alive ? i : -1)).filter((i) => i >= 0);
  if (alive.length === 1) {
    st.phase = 'over'; st.winner = alive[0]; st.chain = null; st.why = 'war';
    log(st, alive[0], `${natOf(st, alive[0]).name} 統一了這片土地！`);
  }
}
// 時間到：比國力，高者勝；同分為平局（winner = -1）
function endByTime(st) {
  const cs = st.players.map((_, i) => power(st, i));
  const best = Math.max(...cs);
  const top = cs.map((c, i) => (c === best ? i : -1)).filter((i) => i >= 0);
  st.phase = 'over'; st.chain = null; st.why = 'time';
  if (top.length === 1) {
    st.winner = top[0];
    log(st, top[0], `第 ${roundCap(st)} 回合結束，${natOf(st, top[0]).name} 國力最高（${best} 分）`);
  } else {
    st.winner = -1;
    const who = top.map((i) => natOf(st, i).name).join('、');
    log(st, -1, `第 ${roundCap(st)} 回合結束，${who} 國力同為 ${best} 分，平局`);
  }
}
// keepPort：以大成功拿下時，港口完整保留給攻方；其他情況港口隨領土失守而消失
function capture(st, t, by, keepPort = false) {
  const prev = st.t[t].o, P = st.players[prev], nameT = tn(st, t);
  const hadPort = st.t[t].port;
  st.t[t].port = !!(keepPort && hadPort);
  st.t[t].airport = false; // 機場不會被大成功保留
  if (P.cap === t && P.capLost + 1 < CAP_LIVES) {
    P.capLost++; P.cap = -1;
    st.t[t].o = by; st.t[t].m = 0; st.t[t].mb = -1;
    if (cnt(st, prev) === 0) {
      P.alive = false;
      log(st, by, `攻陷首都 ${nameT}！${NATIONS[P.nation].name} 已無領土，滅亡`);
    } else {
      log(st, by, `攻陷首都 ${nameT}！${NATIONS[P.nation].name} 必須另立首都（再失守一次就滅國）`);
    }
  } else if (P.cap === t) {
    P.capLost++;
    for (let i = 0; i < st.t.length; i++) {
      const x = st.t[i];
      if (x.o === prev) { x.o = by; x.m = 0; x.mb = -1; x.port = false; x.airport = false; }
      else if (x.mb === prev) { x.m = 0; x.mb = -1; }
    }
    P.alive = false; P.cap = -1;
    log(st, by, `再次攻陷首都 ${nameT}！${NATIONS[P.nation].name} 滅亡，全部領土歸 ${natOf(st, by).name}`);
  } else {
    st.t[t].o = by; st.t[t].m = 0; st.t[t].mb = -1;
    log(st, by, `拿下 ${nameT}`);
  }
  if (hadPort) log(st, by, st.t[t].port ? `大成功！${nameT} 的港口完整保留` : `${nameT} 的港口在戰火中毀損`);
  if (P.nation === 'SU') {
    st.t[t].sc = st.round + 3;
    log(st, prev, `冬將軍：${nameT} 成為焦土，${natOf(st, by).name} 3 回合內無法從此出兵`);
  }
  checkWin(st);
}
function checkCapture(st, t, keepPort = false) {
  const x = st.t[t];
  if (x.o >= 0 && x.mb >= 0 && x.mb !== x.o && x.m >= need(st, t)) capture(st, t, x.mb, keepPort);
}

function doDevelop(st, s, t) {
  const opt = devOptions(st, s).get(t);
  if (!opt) return '這塊地無法開墾';
  const nm = natOf(st, s).name;
  const why = [opt.air && '空運', opt.sea && '跨海', opt.mtn && '山脈'].filter(Boolean).join('・');
  const kind = why ? `${why}開墾` : '開墾';
  let ok = true; const rolls = [];
  const b = opt.bonus || 0;
  for (let k = 0; k < opt.dice; k++) {
    const r = roll(6); rolls.push(r);
    if (opt.failOn.includes(r + b)) ok = false;
  }
  if (opt.dice) {
    const failTxt = opt.failOn.map((x) => x - b).filter((x) => x >= 1 && x <= 6).join(' 或 ');
    setEv(st, {
      seat: s, sides: 6, r: rolls.find((r) => opt.failOn.includes(r + b)) ?? rolls[0], res: ok ? 'S' : 'F',
      strip: [1, 2, 3, 4, 5, 6].map((v) => (opt.failOn.includes(v + b) ? 'F' : 'S')),
      title: `${nm} ${kind} ${tn(st, t)}`,
      sub: `擲 d6 ×${opt.dice}：${rolls.join('、')}，出 ${failTxt} 失敗`,
    });
  }
  if (ok) { st.t[t].o = s; log(st, s, `${kind} ${tn(st, t)}`); }
  else log(st, s, `${kind} ${tn(st, t)} 失敗`);
  st.devLeft--;
  if (st.devLeft > 0 && devOptions(st, s).size > 0) { st.chain = 'dev'; return null; }
  endTurn(st);
  return null;
}

function doAttack(st, s, src, t) {
  const M = mapOf(st);
  if (src === undefined || src < 0) src = bestSrc(st, s, t);
  if (src < 0 || !canSend(st, src, s)) return '這塊領土目前不能出兵';
  if (!linkKind(st, src, t)) return M.adj[src].includes(t) ? '沒有港口或機場不能跨海出兵' : '出兵地與目標不相鄰';
  const di = st.t[t].o;
  if (di < 0 || di === s) return '只能進攻敵方領土';
  if (cooldown(st, s, t)) return '上次進攻失敗，這塊地還在冷卻';
  const a = st.players[s], o = odds(st, s, src, t);
  const r = roll(12), res = o.strip[r - 1];
  setEv(st, {
    seat: s, sides: 12, r, res, strip: o.strip, from: src, to: t, kind: 'atk',
    title: `${natOf(st, s).name} 進攻 ${tn(st, t)}${o.tCap ? '（首都）' : ''}`,
    sub: `從 ${tn(st, src)} 出兵${o.sea ? '・跨海' : ''}・修正 ${o.mod >= 0 ? '+' : ''}${o.mod}`,
  });
  if (res === 'CS' || res === 'S') {
    const add = res === 'CS' ? 2 : 1;
    st.t[t].m += add; st.t[t].mb = s; st.t[t].mt = st.round;
    log(st, s, `${RES_LABEL[res]}！${tn(st, t)} 標記 ${Math.min(st.t[t].m, need(st, t))}/${need(st, t)}`);
    checkCapture(st, t, res === 'CS');
  } else if (res === 'F') {
    const cool = !o.tCap;
    if (cool) st.cd[s + '_' + t] = st.round + 1;
    log(st, s, `進攻 ${tn(st, t)} 失敗${cool ? '，下回合不能再打這塊地' : ''}`);
  } else {
    if (!o.tCap) st.cd[s + '_' + t] = st.round + 1;
    st.t[src].m += 1; st.t[src].mb = di; st.t[src].mt = st.round;
    log(st, s, `大失敗！進攻 ${tn(st, t)} 潰敗，${tn(st, src)} 被反標記`);
    checkCapture(st, src);
  }
  if (st.phase !== 'play') return null;
  // 閃電戰：進攻成功後可再進攻一次，本回合最多連續 2 次
  if ((res === 'CS' || res === 'S') && a.nation === 'DE' && !st.usedExtra && atkOptions(st, s).length) {
    st.usedExtra = true; st.chain = 'atk';
    log(st, s, '閃電戰：本回合可再進攻一次');
    return null;
  }
  endTurn(st);
  return null;
}

function doMove(st, s, t) {
  if (!moveOptions(st, s).includes(t)) return '無法遷都到這裡';
  const p = st.players[s], old = p.cap;
  p.cap = t;
  log(st, s, `首都遷往 ${tn(st, t)}`);
  checkCapture(st, old);
  if (st.phase === 'play') endTurn(st);
  return null;
}

function doEmperor(st, s, t) {
  if (!emperorOptions(st, s).includes(t)) return '目前無法用天皇遷都到這裡';
  const p = st.players[s], old = p.cap;
  p.cap = t; p.last = st.round;
  st.t[t].m = st.t[old].m; st.t[t].mb = st.t[old].mb; st.t[t].mt = st.t[old].mt; st.t[t].sc = -99;
  st.t[old].m = 0; st.t[old].mb = -1;
  log(st, s, `天皇：首都遷往 ${tn(st, t)}（不耗行動）`);
  checkCapture(st, old);
  return null;
}

function doRecap(st, s, t) {
  if (!needsCapital(st, s)) return '你的首都還在';
  if (!recapOptions(st, s).includes(t)) return '新首都必須是自己的領土';
  st.players[s].cap = t;
  log(st, s, `另立首都於 ${tn(st, t)}`);
  checkCapture(st, t);
  return null;
}

function doPort(st, s, t) {
  const cost = portCost(st, s);
  if ((st.players[s].ore || 0) < cost) return `礦不夠，第 ${portsOf(st, s) + 1} 座港口需要 ${cost} 礦`;
  if (!canBuildPort(st, s, t)) return '這塊地不能蓋港口（需要沿海、沒有標記，且沒有其他設施的自有領土）';
  st.players[s].ore -= cost;
  st.t[t].port = true;
  log(st, s, `花 ${cost} 礦在 ${tn(st, t)} 建成港口，可以跨海出兵`);
  endTurn(st);
  return null;
}
function doAirport(st, s, t) {
  const ac = airportCost(st, s);
  if ((st.players[s].ore || 0) < ac) return `礦不夠，機場需要 ${ac} 礦`;
  if (!canBuildAirport(st, s, t)) return '這塊地不能蓋機場（需要沒有標記、沒有其他設施的自有領土）';
  st.players[s].ore -= ac;
  st.t[t].airport = true;
  log(st, s, `花 ${ac} 礦在 ${tn(st, t)} 建成機場，可以與其他機場空運`);
  endTurn(st);
  return null;
}

function doClear(st, s, t) {
  if (!clearOptions(st, s).includes(t)) return '目前無法清除這塊地的標記';
  st.t[t].m--; if (st.t[t].m === 0) st.t[t].mb = -1;
  st.players[s].last = st.round;
  log(st, s, `美食家：${tn(st, t)} 清除 1 層標記`);
  return null;
}

// 支援：目標是自己有佔領標記的領土，出兵地必須是陸路相鄰、可出兵的自有領土（不能跨海）。
// 擲 d6：1–3 成功，消除目標 1 層標記；4–6 失敗，什麼都不變。沒有國家修正。
export function supportOptions(st, s) {
  const M = mapOf(st), out = new Map();
  if (st.chain) return out;
  for (let t = 0; t < st.t.length; t++) {
    if (st.t[t].o !== s || st.t[t].m <= 0) continue;
    const srcs = [...M.landAdj[t]].filter((n) => usable(st, n, s));
    if (srcs.length) out.set(t, srcs);
  }
  return out;
}
function doSupport(st, s, src, t) {
  if (st.chain) return '現在不能支援';
  const M = mapOf(st);
  if (st.t[t].o !== s || st.t[t].m <= 0) return '只能支援有佔領標記的自有領土';
  if (src === undefined || !usable(st, src, s) || !M.landAdj[t].has(src)) return '出兵地必須是陸路相鄰、可出兵的自有領土';
  const r = roll(6), ok = r <= 3;
  setEv(st, {
    seat: s, sides: 6, r, res: ok ? 'S' : 'F', from: src, to: t, kind: 'sup',
    strip: [1, 2, 3, 4, 5, 6].map((v) => (v <= 3 ? 'S' : 'F')),
    title: `${natOf(st, s).name} 支援 ${tn(st, t)}`,
    sub: `從 ${tn(st, src)} 支援・擲 d6：1–3 成功，消除 1 層標記`,
  });
  if (ok) {
    st.t[t].m--; if (st.t[t].m === 0) st.t[t].mb = -1;
    log(st, s, `支援成功！${tn(st, t)} 消除 1 層標記`);
  } else log(st, s, `支援 ${tn(st, t)} 失敗`);
  endTurn(st);
  return null;
}

// ── 對外入口 ─────────────────────────────────────
export function applyAction(st, s, a) {
  const err = dispatch(st, s, a);
  if (!err) st.ver++;
  return err;
}
function dispatch(st, s, a) {
  const P = st.players[s];
  if (!P) return '你是觀戰者，無法行動';
  const host = s === 0;
  if (st.phase === 'lobby') {
    if (a.type === 'mapType') {
      if (!host) return '只有房主能改地圖';
      if (!MAP_TYPES[a.mapType]) return '未知的地形';
      st.mapType = a.mapType; st.seed = randSeed(); return null;
    }
    if (a.type === 'mapSize') {
      if (!host) return '只有房主能改地圖';
      if (!MAP_SIZES[a.mapSize]) return '未知的地圖大小';
      if (!sizeOk(st.players.length, a.mapSize)) return '4 人對戰必須使用大圖';
      st.mapSize = a.mapSize; st.seed = randSeed(); return null;
    }
    if (a.type === 'reroll') { if (!host) return '只有房主能改地圖'; st.seed = randSeed(); return null; }
    if (a.type === 'nation') {
      if (!NATIONS[a.nation]) return '未知的國家';
      if (st.players.some((p, i) => i !== s && p.nation === a.nation)) return '其他玩家已選了這個國家';
      P.nation = a.nation; return null;
    }
    if (a.type === 'start') {
      if (!host) return '只有房主能開始';
      if (st.players.length < MIN_PLAYERS) return '還在等其他玩家加入';
      if (!sizeOk(st.players.length, st.mapSize)) return '4 人對戰必須使用大圖';
      if (st.players.some((p) => !p.nation)) return '每位玩家都要先選國家';
      const M = mapOf(st);
      st.t = M.T.map(() => ({ o: -1, m: 0, mb: -1, mt: 0, sc: -99, port: false, airport: false }));
      st.players.forEach((p) => Object.assign(p, { alive: true, cap: -1, capLost: 0, last: -99, first: true, ore: 0 }));
      st.cd = {}; st.log = []; st.ev = null; st.winner = -1; st.why = null; st.chain = null;
      st.round = 0; st.capPicks = 0;
      st.cur = Math.floor(Math.random() * st.players.length);
      st.phase = 'capital';
      log(st, -1, `開戰！由 ${natOf(st, st.cur).name} 先選首都`);
      return null;
    }
    return '大廳中無法進行這個動作';
  }
  if (st.phase === 'capital') {
    if (a.type !== 'capital') return '請先選擇首都';
    if (s !== st.cur) return '還沒輪到你選首都';
    if (!capOptions(st).includes(a.t)) return '首都不能選在已有人的土地或其他首都旁';
    st.t[a.t].o = s; P.cap = a.t;
    log(st, s, `定都於 ${tn(st, a.t)}`);
    st.capPicks++;
    const first = st.cur;
    st.cur = (st.cur + 1) % st.players.length;
    if (st.capPicks >= st.players.length) {
      // 後選首都的一方先行動
      st.phase = 'play'; st.round = 1; st.cur = first;
      startTurn(st);
      log(st, -1, `第 1 回合開始，${natOf(st, st.cur).name} 先手`);
    }
    return null;
  }
  if (st.phase === 'play') {
    if (s !== st.cur) return '還沒輪到你';
    if (!P.alive) return '你已經滅亡了';
    if (a.type === 'recap') return doRecap(st, s, a.t);
    if (needsCapital(st, s)) return '首都已失守，請先選一塊領土當新首都';
    switch (a.type) {
      case 'develop': if (st.chain && st.chain !== 'dev') return '現在只能進攻或結束回合'; return doDevelop(st, s, a.t);
      case 'attack': if (st.chain && st.chain !== 'atk') return '現在只能開墾或結束回合'; return doAttack(st, s, a.src, a.t);
      case 'move': if (st.chain) return '現在不能遷都'; return doMove(st, s, a.t);
      case 'clear': return doClear(st, s, a.t);
      case 'support': return doSupport(st, s, a.src, a.t);
      case 'port': if (st.chain) return '現在不能蓋港口'; return doPort(st, s, a.t);
      case 'airport': if (st.chain) return '現在不能蓋機場'; return doAirport(st, s, a.t);
      case 'emperor': return doEmperor(st, s, a.t);
      case 'end':
        log(st, s, st.chain ? '結束回合' : '按兵不動');
        endTurn(st); return null;
      default: return '未知的行動';
    }
  }
  if (st.phase === 'over') {
    if (a.type === 'rematch') {
      if (!host) return '只有房主能開新局';
      st.phase = 'lobby'; st.seed = randSeed(); st.t = []; st.log = []; st.ev = null; st.winner = -1; st.why = null;
      return null;
    }
  }
  return '現在無法這麼做';
}
