'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as E from '../lib/game.js';
import { Net, isHostOf, CODE_LEN } from '../lib/net.js';
import MapCanvas from '../components/MapCanvas.js';
import Dice from '../components/Dice.js';

const { NATIONS, NATION_KEYS, MAP_TYPES, RES_LABEL } = E;
// 已完成水墨國徽的國家（public/ink/logo/XX.webp）；其餘國家暫時沒有圖
const LOGO = new Set(['JP', 'UK', 'US', 'IT', 'FR', 'DE', 'SU', 'KR', 'TW']);
const Logo = ({ k }) => (LOGO.has(k) ? <img className="nlogo" src={`/ink/logo/${k}.webp`} alt="" width="400" height="400" loading="lazy" /> : null);

function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { return null; } return null; }
function getToken() {
  let t = store('jy_token');
  if (!t) { t = Math.random().toString(36).slice(2) + Date.now().toString(36); store('jy_token', t); }
  return t;
}
const pct = (n) => Math.round((n / 12) * 100) + '%';
const sign = (n) => (n > 0 ? '+' : n < 0 ? '−' : '±') + Math.abs(n);

export default function Home() {
  const net = useRef(null);
  const [conn, setConn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [hostOn, setHostOn] = useState(true);
  const [view, setView] = useState(null); // { st, you }
  const [dice, setDice] = useState(null);
  const [toast, setToast] = useState('');
  const [name, setName] = useState('');
  const queue = useRef([]);
  const animating = useRef(false);
  const seen = useRef(-1);
  const diceMsg = useRef(null);
  const toastT = useRef(0);

  const flash = useCallback((m) => { setToast(m); clearTimeout(toastT.current); toastT.current = setTimeout(() => setToast(''), 2800); }, []);

  const pump = useCallback(() => {
    if (animating.current) return;
    const m = queue.current.shift();
    if (!m) return;
    const ev = m.st.ev;
    if (seen.current >= 0 && ev && ev.id === m.st.evId && ev.id > seen.current) {
      seen.current = ev.id; animating.current = true;
      diceMsg.current = m;
      setDice({ ev, msg: m });
      return;
    }
    seen.current = Math.max(seen.current, m.st.evId);
    setView(m);
    pump();
  }, []);

  const reset = () => { queue.current = []; seen.current = -1; animating.current = false; diceMsg.current = null; setDice(null); setView(null); };

  const enter = useCallback(async (code, asHost) => {
    setBusy(true);
    const nm = store('jy_name') || '玩家';
    let r;
    try { r = asHost ? await net.current.host(nm, code) : await net.current.join(code, nm); }
    catch { r = { error: '連不上中繼伺服器，請檢查網路' }; }
    if (r.aborted) return;
    setBusy(false);
    if (r.error) { flash(r.error); history.replaceState(null, '', location.pathname); reset(); return; }
    history.replaceState(null, '', '?room=' + r.code);
  }, [flash]);

  useEffect(() => {
    setName(store('jy_name') || '');
    const n = new Net({
      token: getToken(),
      onState: (m) => { queue.current.push(m); pump(); },
      onStatus: setConn,
      onHost: setHostOn,
    });
    net.current = n;
    const code = new URLSearchParams(location.search).get('room');
    if (code) enter(code.toUpperCase(), isHostOf(code));
    return () => n.close();
  }, [pump, enter]);

  const diceDone = useCallback(() => {
    if (diceMsg.current) setView(diceMsg.current);
    diceMsg.current = null;
    setDice(null);
    animating.current = false;
    setTimeout(pump, 0);
  }, [pump]);

  const saveName = (v) => { setName(v); store('jy_name', v); };
  const create = () => { reset(); enter(null, true); };
  const joinCode = (code) => { reset(); enter(code, isHostOf(code)); };
  const leave = () => {
    const dissolve = net.current.role === 'host';
    net.current.close({ dissolve }); setConn(false); setBusy(false);
    history.replaceState(null, '', location.pathname);
    reset();
  };
  const act = useCallback((a) => {
    net.current.act(a).then((r) => { if (r?.error) flash(r.error); });
  }, [flash]);

  const st = view?.st;
  const guest = st && view.you !== 0;
  return (
    <div className="shell">
      <header className="top">
        <div className="brand">
          <span className="mark" aria-hidden="true">疆</span>
          <div>
            <h1>疆域骰戰</h1>
            <p className="tag">兩人連線 · 擲骰定疆界</p>
          </div>
        </div>
        <div className="topr">
          {(st || busy) && <span className={'net ' + (!conn ? 'wait' : guest && !hostOn ? 'down' : 'ok')}>{conn ? (guest && !hostOn ? '房主離線' : '已連線') : '連線中…'}</span>}
          {st && <button className="btn ghost sm" onClick={leave}>{view?.you === 0 ? '解散房間' : '離開房間'}</button>}
        </div>
      </header>

      {st && guest && !hostOn && <p className="hostoff">房主暫時離線。房主重新打開遊戲頁面後就能繼續，進度不會不見。</p>}
      {!st && <Entry name={name} setName={saveName} onCreate={create} onJoin={joinCode} busy={busy} />}
      {st && st.phase === 'lobby' && <Lobby st={st} you={view.you} act={act} flash={flash} />}
      {st && st.phase !== 'lobby' && <Game st={st} you={view.you} act={act} />}

      {dice && (
        <Dice
          ev={dice.ev}
          color={E.natOf(dice.msg.st, dice.ev.seat).color}
          mine={dice.ev.seat === dice.msg.you}
          onDone={diceDone}
        />
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

// ── 入口 ──────────────────────────────────────────
function Entry({ name, setName, onCreate, onJoin, busy }) {
  const [code, setCode] = useState('');
  // 有輸入房號時，主按鈕直接變成「加入房間」
  const typed = code.trim().length > 0;
  const full = code.trim().length >= CODE_LEN;
  const join = () => { if (full) onJoin(code.trim().toUpperCase()); };
  return (
    <main className="entry">
      <section className="hero">
        <h2>畫下國界，擲出天下</h2>
        <p>選一個國家、定下首都，向四周開墾空地。遇到對手就擲 d12：大成功直接拿地，大失敗則賠上自己的出兵地。2–4 人同場，首都被攻陷兩次就滅國，最後存活的一方獲勝。</p>
        <ul className="nlist">
          {NATION_KEYS.map((k) => (
            <li key={k} data-n={k} style={{ '--pc': NATIONS[k].color }}>
              <Logo k={k} />
              <b>{NATIONS[k].name}</b><span>{NATIONS[k].skill}</span>
            </li>
          ))}
        </ul>
      </section>
      <section className="card join">
        <label className="lbl" htmlFor="pname">你的名字</label>
        <input id="pname" className="input" maxLength={12} placeholder="例如：小明" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn primary" disabled={busy || (typed && !full)} onClick={typed ? join : onCreate}>
          {busy ? '連線中…' : !typed ? '建立房間' : full ? `加入房間 ${code.trim()}` : `房號還差 ${CODE_LEN - code.trim().length} 碼`}
        </button>
        <div className="or"><span>或輸入朋友給你的房號</span></div>
        <form className="row" onSubmit={(e) => { e.preventDefault(); join(); }}>
          <input id="rcode" className="input code" maxLength={CODE_LEN} placeholder="ABCDE" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} aria-label="房號" />
        </form>
        <p className="muted small">開房的人就是房主，遊戲在房主的瀏覽器上運算。房主要開著這個頁面，對局才能進行。</p>
      </section>
      <details className="card rules install">
        <summary>安裝到主畫面（可像 App 一樣開啟）</summary>
        <ul>
          <li><b>iPhone／iPad（Safari）</b>：點下方的「分享」圖示 →「加入主畫面」→「加入」。</li>
          <li><b>Android（Chrome）</b>：點右上角的選單 ⋮ →「安裝應用程式」或「新增至主畫面」。</li>
          <li><b>電腦（Chrome／Edge）</b>：點網址列右邊的安裝圖示，或選單裡的「安裝疆域骰戰」。</li>
          <li>裝好後從主畫面開啟，會以全螢幕執行，不會有瀏覽器網址列。</li>
        </ul>
      </details>
    </main>
  );
}

// ── 大廳 ──────────────────────────────────────────
function Lobby({ st, you, act, flash }) {
  const map = E.mapOf(st);
  const host = you === 0;
  const link = typeof window !== 'undefined' ? `${location.origin}${location.pathname}?room=${st.code}` : '';
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); flash('邀請連結已複製'); }
    catch { flash('請手動複製網址列的連結'); }
  };
  const sizeBad = !E.sizeOk(st.players.length, st.mapSize);
  const ready = st.players.length >= E.MIN_PLAYERS && st.players.every((p) => p.nation) && !sizeBad;
  const seatsShown = Math.min(E.MAX_PLAYERS, Math.max(2, st.players.length + 1));
  return (
    <main className="game">
      <section className="board">
        <MapCanvas map={map} st={null} ui={null} />
        <div className="legend">{MAP_TYPES[st.mapType]}・{E.MAP_SIZES[st.mapSize]}圖・{map.n} 個區域・{map.T.filter((t) => t.mtn).length} 座山脈・{map.lanes.length} 條海路</div>
      </section>
      <aside className="side">
        <section className="card">
          <div className="lbl">房號</div>
          <div className="roomcode">{st.code}</div>
          <p className="muted small">把房號或連結傳給朋友，打開就會加入。2–4 人皆可開戰，4 人對戰固定使用大圖。</p>
          <div className="link"><code>{link}</code><button className="btn sm" onClick={copy}>複製</button></div>
        </section>
        <section className="card">
          <div className="lbl">地形</div>
          <div className="seg" role="group" aria-label="地形">
            {Object.entries(MAP_TYPES).map(([k, v]) => (
              <button key={k} className={st.mapType === k ? 'on' : ''} disabled={!host} onClick={() => act({ type: 'mapType', mapType: k })}>{v}</button>
            ))}
          </div>
          <div className="lbl" style={{ marginTop: 4 }}>大小</div>
          <div className="seg" role="group" aria-label="地圖大小">
            {Object.entries(E.MAP_SIZES).map(([k, v]) => (
              <button key={k} className={st.mapSize === k ? 'on' : ''} disabled={!host || !E.sizeOk(st.players.length, k)} onClick={() => act({ type: 'mapSize', mapSize: k })}>{v}</button>
            ))}
          </div>
          {host ? <button className="btn ghost sm wide" onClick={() => act({ type: 'reroll' })}>換一張地圖</button>
            : <p className="muted small">由房主決定地圖。</p>}
        </section>
        <section className="card">
          <div className="lbl">參戰國</div>
          {Array.from({ length: seatsShown }, (_, i) => i).map((i) => {
            const p = st.players[i];
            return (
              <div key={i} className="seat">
                <div className="seathead">
                  <span className="dot" style={{ background: p?.nation ? NATIONS[p.nation].color : 'var(--line)' }} />
                  <b>{p ? p.name : '等待玩家加入…'}</b>
                  {i === 0 && p && <span className="chip">房主</span>}
                  {i === you && <span className="chip you">你</span>}
                  {p && !p.online && <span className="chip off">離線</span>}
                </div>
                {p && i === you && (
                  <div className="ngrid">
                    {NATION_KEYS.map((k) => {
                      const taken = st.players.some((q, j) => j !== i && q.nation === k);
                      return (
                        <button key={k} data-n={k} className={'nbtn' + (p.nation === k ? ' on' : '')} style={{ '--pc': NATIONS[k].color }} disabled={taken} onClick={() => act({ type: 'nation', nation: k })}>
                          <Logo k={k} />
                          <b>{NATIONS[k].name}</b><small>{taken ? '已被選走' : NATIONS[k].skill}</small>
                        </button>
                      );
                    })}
                  </div>
                )}
                {p?.nation && (
                  <p className="skill"><b>{NATIONS[p.nation].name}「{NATIONS[p.nation].skill}」</b>{NATIONS[p.nation].desc}</p>
                )}
                {p && i !== you && !p.nation && <p className="muted small">正在選國家…</p>}
              </div>
            );
          })}
          {host ? (
            <button className="btn primary wide" disabled={!ready} onClick={() => act({ type: 'start' })}>
              {st.players.length < E.MIN_PLAYERS ? '等待其他玩家加入' : sizeBad ? '4 人對戰必須用大圖' : ready ? `開戰（${st.players.length} 人）` : '每位玩家都要選好國家'}
            </button>
          ) : <p className="muted small center">等待房主按下開戰</p>}
        </section>
        <Rules />
      </aside>
    </main>
  );
}

// ── 對局 ──────────────────────────────────────────
function Game({ st, you, act }) {
  const map = E.mapOf(st);
  const [mode, setMode] = useState(null);
  const [src, setSrc] = useState(-1);
  const [focus, setFocus] = useState(-1);
  const [hover, setHover] = useState(-1);
  // 手機：先點選目標，按下方的確認按鈕才執行，避免誤觸（電腦版點一下即執行）
  const [pend, setPend] = useState(null); // { t, label, fn }
  useEffect(() => { setPend(null); }, [st.ver, mode]);
  const myTurn = (st.phase === 'play' || st.phase === 'capital') && st.cur === you;
  // 分頁在背景時，標題也會提示輪到你了
  useEffect(() => {
    const base = '疆域骰戰';
    document.title = myTurn ? `▶ 輪到你 · ${base}` : base;
    return () => { document.title = base; };
  }, [myTurn]);

  useEffect(() => {
    setMode(st.chain || null); setSrc(-1); setPend(null);
  }, [st.ver, st.chain]);

  const opts = useMemo(() => {
    if (st.phase !== 'play' || you < 0) return null;
    return {
      dev: E.devOptions(st, you),
      atk: E.atkOptions(st, you),
      move: E.moveOptions(st, you),
      clear: E.clearOptions(st, you),
      support: E.supportOptions(st, you),
      port: E.portOptions(st, you),
      airport: E.airportOptions(st, you),
      emperor: E.emperorOptions(st, you),
      recap: E.needsCapital(st, you),
    };
  }, [st, you]);

  const sel = useMemo(() => {
    const r = { targets: new Set(), srcs: new Set() };
    if (!myTurn) return r;
    if (st.phase === 'capital') { E.capOptions(st).forEach((t) => r.targets.add(t)); return r; }
    if (!opts) return r;
    if (opts.recap) { E.recapOptions(st, you).forEach((t) => r.targets.add(t)); return r; }
    if (mode === 'dev') for (const t of opts.dev.keys()) r.targets.add(t);
    if (mode === 'atk') for (const a of opts.atk) { r.srcs.add(a.src); if (src < 0 || a.src === src) r.targets.add(a.t); }
    if (mode === 'move') opts.move.forEach((t) => r.targets.add(t));
    if (mode === 'clear') opts.clear.forEach((t) => r.targets.add(t));
    if (mode === 'support') for (const t of opts.support.keys()) r.targets.add(t);
    if (mode === 'port') opts.port.forEach((t) => r.targets.add(t));
    if (mode === 'airport') opts.airport.forEach((t) => r.targets.add(t));
    if (mode === 'emperor') opts.emperor.forEach((t) => r.targets.add(t));
    return r;
  }, [st, myTurn, mode, src, opts]);

  // 進攻時要用的出兵地：自己選的，否則自動挑最好的
  const atkSrcFor = (t) => (src >= 0 && (opts?.atk ?? []).some((a) => a.src === src && a.t === t) ? src : E.bestSrc(st, you, t));
  const info = hover >= 0 ? hover : focus;
  const infoOdds = mode === 'atk' && sel.targets.has(info) ? (() => { const s = atkSrcFor(info); return s >= 0 ? E.odds(st, you, s, info) : null; })() : null;

  const doIt = (t, pointerType, fn, label) => {
    if (pointerType === 'mouse') { setPend(null); fn(); return; }
    setPend({ t, label, fn });
  };
  const onTap = (t, pointerType) => {
    setFocus(t);
    if (t < 0 || !myTurn) { setPend(null); return; }
    if (st.phase === 'capital') {
      if (sel.targets.has(t)) doIt(t, pointerType, () => act({ type: 'capital', t }), `定都於 ${map.T[t].name}`);
      return;
    }
    if (opts?.recap) {
      if (sel.targets.has(t)) doIt(t, pointerType, () => act({ type: 'recap', t }), `另立首都於 ${map.T[t].name}`);
      return;
    }
    if (mode === 'atk' && sel.srcs.has(t) && !sel.targets.has(t)) { setSrc(src === t ? -1 : t); setPend(null); return; }
    if (!sel.targets.has(t)) { setPend(null); return; }
    if (mode === 'dev') doIt(t, pointerType, () => act({ type: 'develop', t }), `開墾 ${map.T[t].name}`);
    else if (mode === 'atk') { const s0 = atkSrcFor(t); doIt(t, pointerType, () => act({ type: 'attack', src: s0, t }), `進攻 ${map.T[t].name}${s0 >= 0 ? `（從 ${map.T[s0].name} 出兵）` : ''}`); }
    else if (mode === 'move') doIt(t, pointerType, () => act({ type: 'move', t }), `遷都到 ${map.T[t].name}`);
    else if (mode === 'clear') doIt(t, pointerType, () => act({ type: 'clear', t }), `清除 ${map.T[t].name} 的標記`);
    else if (mode === 'support') doIt(t, pointerType, () => act({ type: 'support', src: opts.support.get(t)[0], t }), `支援 ${map.T[t].name}`);
    else if (mode === 'emperor') doIt(t, pointerType, () => act({ type: 'emperor', t }), `天皇遷都到 ${map.T[t].name}`);
    else if (mode === 'port') doIt(t, pointerType, () => act({ type: 'port', t }), `蓋港口於 ${map.T[t].name}`);
    else if (mode === 'airport') doIt(t, pointerType, () => act({ type: 'airport', t }), `蓋機場於 ${map.T[t].name}`);
  };

  const pickMode = (m) => { setMode(mode === m ? (st.chain || null) : m); setSrc(-1); setPend(null); };
  const line = mode === 'atk' && sel.targets.has(info) ? [atkSrcFor(info), info] : null;
  const ui = { targets: sel.targets, srcs: sel.srcs, src, focus, hover, line };

  const showActions = st.phase === 'play' && myTurn && opts && !opts.recap;
  const pendBar = pend && (
    <div className="pendbar" role="group" aria-label="確認行動">
      <button className="btn primary" onClick={() => { const f = pend.fn; setPend(null); f(); }}>確認：{pend.label}</button>
      <button className="btn ghost sm" onClick={() => setPend(null)}>取消</button>
    </div>
  );
  const me = st.players[you];
  const curP = st.players[st.cur];
  const curN = E.natOf(st, st.cur);

  let hint = '';
  if (st.phase === 'capital') hint = myTurn ? '點一塊亮起的土地當首都（不能貼著其他首都）。' : `等待 ${curP.name}（${curN.name}）選首都…`;
  else if (st.phase === 'play') {
    if (!myTurn) hint = E.needsCapital(st, st.cur) ? `${curN.name} 首都失守，正在另立首都…` : `${curP.name}（${curN.name}）正在思考…`;
    else if (opts?.recap) hint = '首都失守！點一塊自己的領土當新首都（不耗行動）。再失守一次就滅國。';
    else if (st.chain === 'dev') hint = '日不落：第一回合可再開墾一塊地。';
    else if (st.chain === 'atk') hint = '閃電戰：可以再進攻一次，或結束回合。';
    else if (mode === 'dev') hint = '點亮起的空地。陸路相連必定成功；隔海相連需要從港口出海，並擲 d6。';
    else if (mode === 'port') hint = `港口：花 ${E.portCost(st, you)} 礦，點一塊沿海、沒有標記的自有領土蓋港口（耗用本回合行動）。已有的港口越多，下一座越貴。`;
    else if (mode === 'airport') hint = `機場：花 ${E.airportCost(st, you)} 礦，點一塊沒有標記的自有領土蓋機場（耗用本回合行動，內陸也可以）。兩座機場之間可以空運出兵。`;
    else if (mode === 'atk') hint = src >= 0 ? '點目標進攻；再點一次出兵地可取消選擇。' : '點敵方領土進攻（自動挑勝率最高的出兵地），或先點虛線框的自有領土指定出兵地。';
    else if (mode === 'move') hint = '首都只能遷到相鄰、沒有標記的自有領土（耗用本回合行動）。';
    else if (mode === 'emperor') hint = '天皇：免費遷到任意自有領土。目的地原有標記清空，但舊首都的標記會跟著帶過去。';
    else if (mode === 'clear') hint = '美食家：選一塊有標記的自有領土，清掉 1 層（不耗行動）。';
    else if (mode === 'support') hint = '支援：點一塊有標記的自有領土，從相鄰的自有領土出兵。擲 d6，1–3 成功消除 1 層標記，4–6 無事發生。';
    else hint = '這回合選一件事做：開墾、佔領或遷都。';
  }

  return (
    <main className="game">
      <section className="board">
        <div className={'banner' + (myTurn ? ' mine' : '')} style={{ '--pc': curN.color }} role="status" aria-live="polite">
          {st.phase === 'over' ? '戰爭結束' : st.phase === 'capital' ? '定都階段' : `第 ${st.round} / ${E.roundCap(st)} 回合`}
          <span className="bsep">·</span>
          {st.phase !== 'over' && <b>{myTurn ? '▶ 輪到你行動' : `等待 ${curN.name} 行動`}</b>}
        </div>
        <MapCanvas map={map} st={st} ui={ui} onTap={onTap} onHover={setHover} />
        {st.phase === 'over' && (
          <div className="over">
            <div className="obox" style={{ '--pc': st.winner >= 0 ? E.natOf(st, st.winner).color : 'var(--brass)' }}>
              <div className="lbl">{st.winner < 0 ? '平局' : st.winner === you ? '勝利' : '敗北'}</div>
              {st.why === 'time' ? (
                <>
                  <h2>{st.winner < 0 ? '平手' : `${E.natOf(st, st.winner).name} 國力最高`}</h2>
                  <p>第 {E.roundCap(st)} 回合時間到。{st.winner < 0
                    ? `雙方國力同為 ${Math.max(...st.players.map((_, i) => E.power(st, i)))} 分。`
                    : `${st.players[st.winner].name} 以 ${E.power(st, st.winner)} 分國力獲勝（${E.cnt(st, st.winner)} 塊領土）。`}</p>
                </>
              ) : (
                <>
                  <h2>{E.natOf(st, st.winner).name} 統一天下</h2>
                  <p>{st.players[st.winner].name} 在第 {st.round} 回合攻陷敵方首都。</p>
                </>
              )}
              {you === 0 ? <button className="btn primary" onClick={() => act({ type: 'rematch' })}>回大廳再來一局</button>
                : <p className="muted small">等待房主開新局</p>}
            </div>
          </div>
        )}
      </section>

      <aside className="side">
        <TurnCard st={st} you={you} myTurn={myTurn} />
        {!showActions && pendBar}

        {showActions && (
          <section className="actions" aria-label="行動">
            {pendBar}
            <ActBtn k="dev" label="開墾" n={opts.dev.size} mode={mode} pick={pickMode} off={st.chain === 'atk'} />
            <ActBtn k="atk" label="佔領" n={opts.atk.length ? new Set(opts.atk.map((a) => a.t)).size : 0} mode={mode} pick={pickMode} off={st.chain === 'dev'} />
            <ActBtn k="port" label="蓋港口" cost={`×${E.portCost(st, you)}礦`} n={opts.port.length} mode={mode} pick={pickMode} off={!!st.chain} />
            <ActBtn k="airport" label="蓋機場" cost={`×${E.airportCost(st, you)}礦`} n={opts.airport.length} mode={mode} pick={pickMode} off={!!st.chain} />
            <ActBtn k="support" label="支援" n={opts.support.size} mode={mode} pick={pickMode} off={!!st.chain} />
            <ActBtn k="move" label="遷都" n={opts.move.length} mode={mode} pick={pickMode} off={!!st.chain} />
            {me?.nation === 'JP' && <ActBtn k="emperor" label="天皇遷都" n={opts.emperor.length} mode={mode} pick={pickMode} off={false} free />}
            {me?.nation === 'IT' && <ActBtn k="clear" label="清除標記" n={opts.clear.length} mode={mode} pick={pickMode} off={false} free />}
            <button className="btn end" onClick={() => act({ type: 'end' })}>{st.chain ? '結束回合' : '跳過'}</button>
          </section>
        )}
        {hint && <p className={'hint' + (myTurn ? ' mine' : '')}>{hint}</p>}

        <InfoCard st={st} you={you} map={map} t={info} odds={infoOdds} mode={mode} sel={sel} opts={opts} />
        <Roster st={st} you={you} />
        <Log st={st} />
        <Rules />
      </aside>
    </main>
  );
}

function ActBtn({ k, label, n, mode, pick, off, free, cost }) {
  return (
    <button className={'btn act' + (mode === k ? ' on' : '')} disabled={off || n === 0} onClick={() => pick(k)} aria-pressed={mode === k}>
      <span>{label}</span>
      <small>{free ? '免費・' : ''}{cost ? `${cost}・` : ''}{n} 處</small>
    </button>
  );
}

function TurnCard({ st, you, myTurn }) {
  const me = st.players[you];
  if (!me) return <section className="card"><p className="muted">你正在觀戰。</p></section>;
  const n = NATIONS[me.nation];
  const every = E.skillEvery(me.nation);
  let ready = null;
  if (every && st.phase === 'play') {
    const left = every - (st.round - me.last);
    ready = left <= 0 ? '技能可用' : `技能冷卻：再 ${left} 回合`;
  }
  return (
    <section className={'turn' + (myTurn ? ' active' : '')} data-n={me.nation} style={{ '--pc': n.color }}>
      <div className="flag">
        <b>{n.name}</b>
        <span>{me.name}{!me.alive && '・已滅亡'}</span>
        {myTurn && <em className="yourturn">▶ 輪到你</em>}
      </div>
      <p className="skill"><b>「{n.skill}」</b>{n.desc}</p>
      {st.phase === 'play' && <p className="ready">礦庫 {me.ore || 0}/{E.ORE_CAP}・每回合 +{E.income(st, you)}・下一座港口 {E.portCost(st, you)} 礦</p>}
      {ready && <p className={'ready' + (ready === '技能可用' ? ' ok' : '')}>{ready}</p>}
      {st.phase === 'play' && me.first && me.nation === 'UK' && st.cur === you && <p className="ready ok">第一回合：可開墾兩塊地</p>}
    </section>
  );
}

function InfoCard({ st, you, map, t, odds, mode, sel, opts }) {
  if (t < 0) return <section className="card info"><p className="muted small">點地圖上的區域可查看詳情。手機上點亮起的區域兩次即可確認行動。</p></section>;
  const T = map.T[t], x = st.t[t];
  const owner = x.o >= 0 ? st.players[x.o] : null;
  const n = owner ? NATIONS[owner.nation] : null;
  const cap = E.isCap(st, t);
  const cd = you >= 0 ? E.cooldown(st, you, t) : 0;
  const dev = mode === 'dev' && opts?.dev.get(t);
  return (
    <section className="card info" style={n ? { '--pc': n.color } : undefined}>
      <div className="ihead">
        <span className="dot" style={{ background: n ? n.color : 'var(--parch)' }} />
        <b>{T.name}</b>
        {T.island && <span className="chip">島</span>}
        {cap && <span className="chip cap">★ 首都</span>}
      </div>
      <dl className="facts">
        <dt>歸屬</dt><dd>{owner ? `${n.name}（${owner.name}）` : '無主之地'}</dd>
        <dt>面積</dt><dd>{T.size} 格</dd>
        <dt>礦產</dt><dd>每回合 {(T.ore || 0) + (cap ? E.CAP_ORE : 0)} 礦{T.mtn ? '（山脈）' : ''}{cap ? `（含首都 +${E.CAP_ORE}）` : ''}</dd>
        <dt>鄰接</dt><dd>陸路 {map.landAdj[t].size}・海路 {map.seaAdj[t].size}</dd>
        {x.port && <><dt>設施</dt><dd>港口（可跨海出兵或開墾）</dd></>}
        {x.airport && <><dt>設施</dt><dd>機場（可與其他機場空運）</dd></>}
        {owner && <><dt>佔領標記</dt><dd className={x.m ? 'warn' : ''}>{x.m} / {E.need(st, t)}{x.m ? `（${E.RECOVER} 回合無新標記會 −1）` : ''}</dd></>}
        {x.sc >= st.round && <><dt>焦土</dt><dd className="warn">到第 {x.sc} 回合為止無法出兵</dd></>}
        {cd > 0 && <><dt>冷卻</dt><dd className="warn">你在第 {cd} 回合結束前不能再打這裡</dd></>}
      </dl>
      {dev && (
        <p className="devnote">{dev.dice
          ? `${[dev.sea && '跨海', dev.mtn && '山脈'].filter(Boolean).join('・')}：擲 d6 ×${dev.dice}，出 1 或 6 失敗（成功率 ${Math.round((2 / 3) ** dev.dice * 100)}%）。`
          : (dev.air ? '空運開墾：擲 1 顆骰，出 1 失敗。' : '陸路相連：開墾必定成功。')}</p>
      )}
      {odds && <OddsView o={odds} map={map} />}
    </section>
  );
}

function OddsView({ o, map }) {
  return (
    <div className="odds">
      <div className="ohead">從 <b>{map.T[o.src].name}</b> 出兵{o.sea ? '・跨海' : '・陸路'}<span className="mod">修正 {sign(o.mod)}</span></div>
      <div className="strip" aria-hidden="true">
        {o.strip.map((r, i) => <i key={i} className={r.toLowerCase()}>{i + 1}</i>)}
      </div>
      <div className="pcts">
        {['CS', 'S', 'F', 'CF'].map((k) => (
          <span key={k} className={k.toLowerCase()}><em>{RES_LABEL[k]}</em>{pct(o.c[k])}</span>
        ))}
      </div>
      {o.notes.length > 0 && <div className="notes">{o.notes.map(([k, v]) => <span key={k}>{k} {sign(v)}</span>)}</div>}
      {o.tCap && <div className="notes"><span>目標是首都：需 {o.need} 層標記，沒有大成功，失敗無冷卻</span></div>}
      {o.sCap && <div className="notes"><span>從首都出兵：不會大失敗</span></div>}
    </div>
  );
}

function Roster({ st, you }) {
  const M = E.mapOf(st);
  const total = M.n;
  return (
    <section className="card roster">
      {st.players.map((p, i) => {
        const n = NATIONS[p.nation]; const c = E.cnt(st, i);
        const capM = p.cap >= 0 ? st.t[p.cap].m : 0;
        return (
          <div key={i} data-n={p.nation} className={'rrow' + (st.cur === i && st.phase === 'play' ? ' cur' : '')} style={{ '--pc': n.color }}>
            <div className="rtop">
              <span className="dot" />
              <b>{n.name}</b>
              <span className="muted">{p.name}</span>
              {i === you && <span className="chip you">你</span>}
              {!p.online && <span className="chip off">離線</span>}
              {!p.alive && <span className="chip off">滅亡</span>}
              <span className="num">{c}<small>/{total}</small></span>
            </div>
            <div className="bar"><i style={{ width: (c / total) * 100 + '%' }} /></div>
            {p.alive && p.cap >= 0 && <div className="small muted">首都 {M.T[p.cap].name}・標記 {capM}/{E.need(st, p.cap)}・命 {E.CAP_LIVES - p.capLost}/{E.CAP_LIVES}・礦 {p.ore || 0}</div>}
            {p.alive && p.cap < 0 && <div className="small warn-t">首都失守，等待另立首都・命 {E.CAP_LIVES - p.capLost}/{E.CAP_LIVES}</div>}
          </div>
        );
      })}
    </section>
  );
}

function Log({ st }) {
  const items = [...st.log].reverse().slice(0, 30);
  return (
    <section className="card">
      <div className="lbl">戰報</div>
      <ol className="log">
        {items.map((l, i) => (
          <li key={st.log.length - i}>
            <span className="r">{l.r > 0 ? `R${l.r}` : '—'}</span>
            {l.s >= 0 && <span className="dot" style={{ background: E.natOf(st, l.s).color }} />}
            <span>{l.s >= 0 ? <b>{E.natOf(st, l.s).name}</b> : null} {l.text}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Rules() {
  return (
    <details className="card rules">
      <summary>規則與判定表</summary>
      <ul>
        <li>每回合只能做一件事：<b>開墾</b>、<b>佔領</b>、<b>蓋港口</b>、<b>蓋機場</b>、<b>支援</b>或<b>遷都</b>。</li>
        <li><b>礦</b>：每塊領土每回合產礦，一般領土 0–1、山脈 2–3，首都另外 +{E.CAP_ORE}。輪到你時自動收進礦庫，礦庫上限 {E.ORE_CAP}。</li>
        <li><b>港口</b>：在沿海、沒有標記的自有領土上蓋港口（耗用一回合）。第一座 {E.PORT_COST} 礦，之後每多一座加 {E.PORT_STEP} 礦。<b>沒有港口的領土不能跨海出兵或開墾</b>；港口隨領土失守而消失，但以<b>大成功</b>拿下時港口會完整保留給攻方。</li>
        <li><b>機場</b>：花 {E.AIRPORT_COST} 礦（美國 {E.US_AIRPORT_COST} 礦），在沒有標記的自有領土上蓋機場（內陸也可以）。<b>兩座機場之間可以空運進攻</b>，視同跨海（進攻 −1）。</li>
        <li><b>開墾</b>：與自己可用領土陸路相連的空地必定成功；從港口隔海相連時擲 d6，出 1 或 6 失敗；開墾山脈也要擲 d6，與跨海疊加。</li>
        <li><b>佔領</b>擲 d12：擲 1 為大失敗、擲 12 為大成功（各 8%）；2–11 加修正值 ≥ 7 為成功，否則失敗。</li>
        <li>回合上限到時，國力高者獲勝；同分平局。國力 = 領土數 + 0.5 × 港口與機場。</li>
        <li>修正值：國力差（敵方國力 − 我方國力）÷ 3，上限 ±1，打大國比較容易；跨海 −1；再加國家技能。總和限 ±4。</li>
        <li>山脈：約 15% 的領土。進攻山脈 −1，從山脈出兵 −1；開墾山脈要擲 d6（與跨海疊加，最多 3 次判定）。</li>
        <li><b>成功</b>：目標 +1 層標記。<b>大成功</b>：+2 層。一般領土 2 層即被拿下。</li>
        <li><b>失敗</b>：下一回合不能再打同一塊地。<b>大失敗</b>：同樣冷卻，而且自己的出兵地被加 1 層標記。</li>
        <li>有標記的領土不能出兵、也不能從那裡開墾。連續 {E.RECOVER} 回合沒有新標記，會自動消除 1 層。</li>
        <li><b>首都</b>需 3 層標記；打首都沒有大成功、失敗也不冷卻。從首都出兵不會大失敗。第一次失守：那塊地歸攻方，失守方免費另選一塊自己的領土當新首都；<b>第二次失守即滅國</b>，全部領土歸攻方。</li>
        <li><b>遷都</b>：搬到與首都陸路相鄰、沒有標記的自有領土。</li>
        <li><b>支援</b>：選一塊有標記的自有領土，從陸路相鄰的自有領土出兵。擲 d6，1–3 成功消除 1 層標記，4–6 失敗什麼都不變。</li>
      </ul>
    </details>
  );
}
