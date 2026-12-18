'use strict';
/* ===== スマホ使用統計 =====
   Androidの「使用状況へのアクセス」から、アプリごとの使用時間・起動回数を集計して表示します。
   ブラウザで開くとデモデータで表示されます。 */
const OWN = 'com.example.usagestats';
const DAY = 86400000;
const $app = document.getElementById('app');
const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else if (k === 'checked') e.checked = !!v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c);
  return e;
};

/* ---------- 設定の保存 ---------- */
const KEY = 'usagestats:v1';
const S = { range: 'today', system: false };
try { Object.assign(S, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} };

/* ---------- 状態 ---------- */
const cap = window.Capacitor;
const native = !!(cap && (cap.isNativePlatform ? cap.isNativePlatform() : (cap.getPlatform && cap.getPlatform() !== 'web')));
let plugin = null, state = 'loading', errMsg = '', data = null, names = {}, hasEvents = true, updated = 0;

function findPlugin() {
  const P = (cap && cap.Plugins) || {};
  for (const k of Object.keys(P)) if (/usagestats/i.test(k) && P[k] && typeof P[k].isUsageStatsPermissionGranted === 'function') return P[k];
  for (const n of ['CapacitorUsageStatsManager', 'UsageStatsManager']) {
    try { const p = cap && cap.registerPlugin && cap.registerPlugin(n); if (p && typeof p.isUsageStatsPermissionGranted === 'function') return p; } catch (e) {}
  }
  return null;
}

/* ---------- 集計 ---------- */
const startOfDay = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const norm = e => ({ pkg: e.packageName || e.package || '', type: Number(e.eventType != null ? e.eventType : e.type), t: Number(e.timeStamp != null ? e.timeStamp : (e.timestamp != null ? e.timestamp : e.time)) });
/* イベント（1=前面に出た / 2=背面に回った）から、アプリごとの使用時間と起動回数を数える */
function fromEvents(events, begin, end) {
  const per = {}, MAXS = 8 * 3600000;
  const ev = events.map(norm).filter(e => e.pkg && e.t >= begin && e.t <= end && (e.type === 1 || e.type === 2)).sort((a, b) => a.t - b.t);
  for (const e of ev) {
    const p = per[e.pkg] || (per[e.pkg] = { ms: 0, launches: 0, fg: 0, lastEnd: 0 });
    if (e.type === 1) {
      if (p.fg) continue;
      if (p.lastEnd && e.t - p.lastEnd <= 2000) p.fg = p.lastEnd;   // 同じアプリ内の画面移動は、続きとして数える
      else { p.fg = e.t; p.launches++; }
    } else if (p.fg) { p.ms += Math.min(e.t - p.fg, MAXS); p.lastEnd = e.t; p.fg = 0; }
  }
  for (const p of Object.values(per)) if (p.fg) p.ms += Math.min(end - p.fg, MAXS);
  return Object.entries(per).map(([pkg, p]) => ({ pkg, ms: p.ms, launches: p.launches }));
}
function fromAggregate(obj) {
  return Object.entries(obj || {}).map(([pkg, u]) => ({ pkg, ms: Number(u.totalTimeInForeground) || 0, launches: null }));
}
const SYSTEM_RE = /launcher|systemui|\.home$|^android$|inputmethod|keyboard/i;
function stats() {
  const now = data.now, begin = S.range === 'today' ? startOfDay(now) : startOfDay(now) - 6 * DAY;
  let rows = data.events ? fromEvents(data.events, begin, now) : fromAggregate(S.range === 'today' ? data.aggToday : data.aggWeek);
  rows = rows.filter(r => r.pkg !== OWN && r.ms >= 1000 && (S.system || !SYSTEM_RE.test(r.pkg)));
  rows.sort((a, b) => b.ms - a.ms);
  const total = rows.reduce((a, r) => a + r.ms, 0);
  const launches = data.events ? rows.reduce((a, r) => a + r.launches, 0) : null;
  return { rows, total, launches };
}

/* ---------- 表示用 ---------- */
function fmt(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return s + '秒';
  const m = Math.floor(s / 60);
  if (m < 10) return m + '分' + (s % 60 ? (s % 60) + '秒' : '');
  if (m < 60) return m + '分';
  return Math.floor(m / 60) + '時間' + (m % 60 ? (m % 60) + '分' : '');
}
const label = pkg => names[pkg] || pkg.split('.').slice(-1)[0];
const color = pkg => { let x = 0; for (const c of pkg) x = (x * 31 + c.charCodeAt(0)) >>> 0; return 'hsl(' + (x % 360) + ' 60% 52%)'; };
const hhmm = t => new Date(t).toTimeString().slice(0, 5);

function render() {
  const kids = [];
  const range = h('div', { class: 'seg' }, [['today', '今日'], ['week', '過去7日間']].map(([k, l]) =>
    h('button', { class: k === S.range ? 'on' : '', text: l, onclick: () => { S.range = k; save(); render(); } })));
  const top = h('div', { class: 'top' }, h('div', {}, h('h1', { text: 'スマホ使用統計' }), h('p', { class: 'sub', text: updated ? '更新 ' + hhmm(updated) : '' })),
    state === 'ready' || state === 'error' ? h('button', { class: 'pill', text: '更新', onclick: start }) : null);
  kids.push(top);

  if (state === 'loading') kids.push(h('div', { class: 'empty', text: '読み込み中…' }));
  else if (state === 'nopermission') {
    kids.push(h('div', { class: 'card' }, h('h2', { text: '使用状況へのアクセスを許可してください' }),
      h('p', { text: 'アプリごとの使用時間を調べるには、Androidの特別な許可が必要です。' }),
      h('ol', {}, h('li', { text: '「設定を開く」を押す' }), h('li', { text: '一覧から「スマホ使用統計」を選ぶ' }), h('li', { text: '「使用状況へのアクセスを許可」をオンにして、戻る' })),
      h('button', { class: 'btn', text: '設定を開く', onclick: async () => { try { await plugin.openUsageStatsSettings(); } catch (e) { errMsg = String(e.message || e); } } }),
      h('button', { class: 'btn ghost', text: '許可したので更新', onclick: start })));
  } else if (state === 'error') {
    kids.push(h('div', { class: 'card' }, h('h2', { text: 'うまく読み込めませんでした' }), h('p', { text: errMsg }),
      cap && cap.Plugins ? h('p', {}, '見つかったプラグイン: ', h('code', { text: Object.keys(cap.Plugins).join(', ') || 'なし' })) : null,
      h('button', { class: 'btn', text: 'もう一度', onclick: start })));
  } else {
    if (!native) kids.push(h('div', { class: 'banner', text: 'ブラウザ表示：デモデータです（スマホのアプリでは実際のデータになります）' }));
    kids.push(range);
    const st = stats(), days = S.range === 'today' ? 1 : 7;
    kids.push(h('div', { class: 'hero' }, h('div', { class: 'l', text: S.range === 'today' ? '今日の合計使用時間' : '過去7日間の合計' }),
      h('div', { class: 'v', text: fmt(st.total) }),
      S.range === 'week' ? h('div', { class: 's', text: '1日あたり平均 ' + fmt(st.total / days) }) : null));
    kids.push(h('div', { class: 'mini' },
      h('div', {}, h('div', { class: 'l', text: '起動回数' }), h('div', { class: 'v', text: st.launches == null ? '—' : st.launches + '回' })),
      h('div', {}, h('div', { class: 'l', text: '1回あたりの平均' }), h('div', { class: 'v', text: st.launches ? fmt(st.total / st.launches) : '—' }))));
    if (!hasEvents) kids.push(h('div', { class: 'banner', text: 'このバージョンでは起動回数を取得できないため、時間のみ表示しています。' }));
    kids.push(h('div', { class: 'sec' }, h('span', { text: 'アプリ別' }),
      h('label', {}, h('input', { type: 'checkbox', checked: S.system, onchange: e => { S.system = e.target.checked; save(); render(); } }), 'ホーム画面なども含める')));
    const max = st.rows.length ? st.rows[0].ms : 1;
    kids.push(h('div', { class: 'list' }, st.rows.length ? st.rows.map(r => h('div', { class: 'row' },
      h('div', { class: 'ic', style: 'background:' + color(r.pkg), text: label(r.pkg).charAt(0).toUpperCase() }),
      h('div', { class: 'rb' }, h('div', { class: 'rn', text: label(r.pkg) }),
        h('div', { class: 'rs', text: r.launches == null ? '' : '起動 ' + r.launches + '回' + (r.launches ? ' ・ 平均 ' + fmt(r.ms / r.launches) : '') }),
        h('div', { class: 'bar' }, h('i', { style: 'width:' + Math.max(3, r.ms / max * 100) + '%' }))),
      h('div', { class: 'rt', text: fmt(r.ms) }))) : h('div', { class: 'empty', text: 'まだデータがありません' })));
  }
  $app.replaceChildren(...kids);
}

/* ---------- 読み込み ---------- */
function demoData() {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const apps = [['com.demo.video', '動画', 9], ['com.demo.sns', 'SNS', 22], ['com.demo.browser', 'ブラウザ', 12], ['com.demo.chat', 'チャット', 25], ['com.demo.game', 'ゲーム', 6], ['com.demo.music', '音楽', 5], ['com.demo.maps', '地図', 3], ['com.demo.camera', 'カメラ', 4]];
  const now = Date.now(), ev = []; names = {};
  apps.forEach(([pkg, name, perDay]) => {
    names[pkg] = name;
    for (let d = 6; d >= 0; d--) {
      const base = startOfDay(now) - d * DAY;
      for (let i = 0; i < Math.round(perDay * (0.6 + rnd() * 0.8)); i++) {
        const st = base + (7 + rnd() * 16) * 3600000, len = (20 + rnd() * rnd() * 1500) * 1000;
        if (st + len > now) continue;
        ev.push({ packageName: pkg, eventType: 1, timeStamp: st }, { packageName: pkg, eventType: 2, timeStamp: st + len });
      }
    }
  });
  return { events: ev, now };
}
async function start() {
  state = 'loading'; errMsg = ''; render();
  try {
    if (!native) { data = demoData(); state = 'ready'; updated = Date.now(); return render(); }
    plugin = plugin || findPlugin();
    if (!plugin) throw new Error('使用状況のプラグインが見つかりません。アプリのビルドにプラグインが入っているか確認してください。');
    const { granted } = await plugin.isUsageStatsPermissionGranted();
    if (!granted) { state = 'nopermission'; return render(); }
    const now = Date.now(), begin = startOfDay(now) - 6 * DAY;
    let events = null; hasEvents = true;
    if (typeof plugin.queryEvents === 'function') {
      try { const r = await plugin.queryEvents({ beginTime: begin, endTime: now }); events = Array.isArray(r) ? r : (r && r.events) || []; } catch (e) { events = null; }
    }
    let aggToday, aggWeek;
    if (!events) {
      hasEvents = false;
      aggToday = await plugin.queryAndAggregateUsageStats({ beginTime: startOfDay(now), endTime: now });
      aggWeek = await plugin.queryAndAggregateUsageStats({ beginTime: begin, endTime: now });
    }
    names = {};
    try { const r = await plugin.queryAllPackages(); ((r && r.packages) || []).forEach(p => { names[p.packageName] = p.appName; }); } catch (e) {}
    data = { events, aggToday, aggWeek, now }; state = 'ready'; updated = Date.now(); render();
  } catch (e) { state = 'error'; errMsg = String((e && e.message) || e); render(); }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && (state === 'nopermission' || state === 'ready')) start(); });
start();
