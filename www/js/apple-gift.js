/* ============================================================
   白日梦 · 元旦苹果贺卡（20261219b：新封面 + 四折展开，接入真数据）
   ------------------------------------------------------------
   两处显示，同一套设计：
     ① 聊天里的那条消息     → _agCardHtml(ag, 'chat', { msgId, charId })
        与记忆宫殿收藏       → _agCardHtml(ag, 'pal',  { palId, charId })
        一张横置的「长明」小卡封面：象牙纸、铜金双线框、四角卷草、
        左右干笔烟花、一对小苹果、朱砂「明」印；不露里面是哪颗苹果。
        点一下 → _agPresent() 弹出全屏四折贺卡。
     ② 全屏送达 / 点开贺卡   → apple-card.html?embed=1#<数据>
        iframe 里就是那张能拉开的四折贺卡（窄屏竖版 / 宽屏横版自动切）：
        第一折封面：苹果中文名 + 英文名
        第二折果页：一大一小两颗真苹果 + 属性 + 性格（APPLE_LORE.trait）
        第三折寄语：角色写的那句话（AI / 字卡 / 角色来源标）
        第四折落款：角色名 + 日期 + 「愿」印

   依赖（index.html 里排在本文件之前）：
     js/apple-lore.js    window.APPLE_LORE = { a01: { attr, trait, desc } … }
     js/apple-sketch.js  window.SKETCH_APPLES / makeSketchApple()
   所有颜色纯色，零渐变。
   ============================================================ */

/* 本文件所在目录（用来拼 apple-card.html 的同源地址） */
var _agBaseDir = (function () {
  try {
    var s = (document.currentScript && document.currentScript.src) || '';
    return s ? s.replace(/js\/apple-gift\.js.*$/, '') : '';
  } catch (e) { return ''; }
})();

function _agEsc(v) {
  const s = String(v == null ? '' : v);
  if (typeof escapeHtml === 'function') { try { return escapeHtml(s); } catch (e) {} }
  return s.replace(/[&<>"]/g, function (m) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m];
  });
}

function _agKeyNum(key) {
  const m = /^a(\d+)$/.exec(String(key || ''));
  return m ? (+m[1] || 1) : 0;
}

/* 落款用角色真名；读不到就空着，绝不编假名 */
function _agCharName(charId) {
  try {
    const c = (characters || []).find(function (x) { return x && x.id === charId; });
    return c ? String(c.name || '') : '';
  } catch (e) { return ''; }
}

/* 中文数字：年份逐位读（二〇二七），月日按序数读 */
function _agCnDigits(n) {
  const d = '〇一二三四五六七八九';
  return String(n).split('').map(function (x) { return d[+x] || x; }).join('');
}
function _agCnDate(ts) {
  const M = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];
  const dt = new Date(typeof ts === 'number' ? ts : Date.now());
  return _agCnDigits(dt.getFullYear()) + '年' + (M[dt.getMonth()] || '') + '月' + _agCnDigits(dt.getDate()) + '日';
}

/* 24 颗苹果里按 key 取资料（生产 app.js 的图鉴对象，含 en / name / attr / desc） */
function _agApple(key) {
  try { if (typeof _appleByKey === 'function') return _appleByKey(key); } catch (e) {}
  try {
    if (typeof BM_APPLES !== 'undefined' && BM_APPLES && BM_APPLES.APPLES) {
      return BM_APPLES.APPLES.find(function (a) { return a && a.key === key; }) || null;
    }
  } catch (e) {}
  return null;
}

/* 图鉴文案（属性 / 性格 / 介绍语） */
function _agLore(key) {
  try {
    const L = window.APPLE_LORE || {};
    return L[key] || null;
  } catch (e) { return null; }
}

/* 手绘苹果（apple-sketch.js）：返回 inline SVG，无渐变纯色 */
function _agSketch(key, size, weight) {
  try {
    if (!window.makeSketchApple) return '';
    const list = window.SKETCH_APPLES || [];
    const a = list.find(function (x) { return x && x.k === key; });
    if (!a) return '';
    return window.makeSketchApple(a, { size: size, weight: weight });
  } catch (e) { return ''; }
}

/* ══ 小卡封面（聊天 / 记忆宫殿）══════════════════════════════
   横置 246×154，整张 inline SVG：纸 + 双线框 + 四角卷草 + 左右烟花
   + 一对小苹果 + 「长明」+ 日期 + 朱砂「明」印。纯色，零渐变。 */
function _agMiniCoverHtml(ag, mode, opt) {
  opt = opt || {};
  const uid = 'ag' + Math.random().toString(36).slice(2, 7);
  const ts = (typeof ag.at === 'number') ? ag.at : Date.now();
  const yr = ag.year || new Date(ts).getFullYear();
  const yearTxt = _agCnDigits(yr) + ' · 元旦';
  const ap1 = _agSketch('a17', 22, 2.1);
  const ap2 = _agSketch('a05', 16, 2.7);
  const openAttr = (mode === 'chat' && opt.msgId)
    ? ' data-ag-open="' + _agEsc(opt.msgId) + '" role="button" tabindex="0"'
    : '';
  const palAttr = (mode === 'pal' && opt.palId)
    ? ' data-ag-pal="' + _agEsc(opt.palId) + '" role="button" tabindex="0"'
    : '';

  return `<div class="ag-mini ag-${mode}"${openAttr}${palAttr} aria-label="点开拆封元旦贺卡">
    <svg class="ag-mini-svg" viewBox="0 0 246 154" role="img" aria-label="长明 · 元旦苹果贺卡封面">
      <defs>
        <g id="agCorner-${uid}" fill="none" stroke="#B08B4F" stroke-width=".8" stroke-linecap="round" opacity=".72">
          <path d="M13 24 C13 17 17.5 13 24 13"/>
          <path d="M17.5 21 C17.5 18 19.5 16.5 22 17 C24 17.5 24.5 20 23 21.5 C21.8 22.6 21 20.8 22 20"/>
          <circle cx="27" cy="11.3" r=".9" fill="#B08B4F" stroke="none"/>
          <circle cx="11.3" cy="27" r=".9" fill="#B08B4F" stroke="none"/>
        </g>
        <g id="agFw-${uid}">
          <g fill="none" stroke-linecap="round">
            <path d="M12 77 C20 67 31 59 42 54" stroke="#514F80" stroke-width="1.5" opacity=".78"/>
            <path d="M12 77 C24 71 36 67 49 65" stroke="#CC8FA9" stroke-width="1.4" opacity=".82"/>
            <path d="M12 77 C26 75.5 38 75.5 51 76" stroke="#514F80" stroke-width="1.2" opacity=".7"/>
            <path d="M12 77 C24 83 36 87 49 89" stroke="#CC8FA9" stroke-width="1.4" opacity=".82"/>
            <path d="M12 77 C20 87 31 95 42 100" stroke="#514F80" stroke-width="1.5" opacity=".78"/>
            <path d="M12 77 C16 64 21 51 28 41" stroke="#78749E" stroke-width="1.1" opacity=".7"/>
            <path d="M12 77 C16 90 21 103 28 113" stroke="#78749E" stroke-width="1.1" opacity=".7"/>
          </g>
          <g>
            <path d="M27 63 C31 56 37 51 43 47 C42 54 36 62 30 68 Z" fill="#CC8FA9" opacity=".72"/>
            <path d="M35 69 C41 66 47 64 53 63 C48 69 41 72 35 73 Z" fill="#514F80" opacity=".6"/>
            <path d="M34 84 C40 85 46 87 52 90 C46 94 39 92 33 88 Z" fill="#CC8FA9" opacity=".72"/>
            <path d="M27 92 C31 98 36 103 41 106 C35 106 29 101 24 95 Z" fill="#514F80" opacity=".58"/>
          </g>
          <g>
            <circle cx="47" cy="52" r="1.25" fill="#514F80" opacity=".72"/>
            <circle cx="52" cy="60" r=".9" fill="#CC8FA9" opacity=".82"/>
            <circle cx="57" cy="66" r="1.3" fill="#CC8FA9" opacity=".78"/>
            <circle cx="56" cy="76" r="1" fill="#514F80" opacity=".68"/>
            <circle cx="57" cy="88" r="1.3" fill="#CC8FA9" opacity=".78"/>
            <circle cx="51" cy="96" r="1" fill="#514F80" opacity=".68"/>
            <circle cx="45" cy="103" r="1.25" fill="#CC8FA9" opacity=".72"/>
            <circle cx="32" cy="37" r="1.05" fill="#78749E" opacity=".78"/>
            <circle cx="24" cy="33" r=".7" fill="#CC8FA9" opacity=".7"/>
            <circle cx="32" cy="117" r="1.05" fill="#78749E" opacity=".78"/>
            <circle cx="24" cy="121" r=".7" fill="#CC8FA9" opacity=".7"/>
            <circle cx="19" cy="49" r=".8" fill="#CC8FA9" opacity=".65"/>
            <circle cx="19" cy="105" r=".8" fill="#CC8FA9" opacity=".65"/>
          </g>
        </g>
      </defs>
      <rect x="0" y="0" width="246" height="154" rx="4" fill="#FCFAF4"/>
      <rect x="5.5" y="5.5" width="235" height="143" rx="1.5" fill="none" stroke="#B08B4F" stroke-width=".9" opacity=".8"/>
      <rect x="9.2" y="9.2" width="227.6" height="135.6" fill="none" stroke="#B08B4F" stroke-width=".5" opacity=".42"/>
      <use href="#agCorner-${uid}"/>
      <use href="#agCorner-${uid}" transform="translate(246 0) scale(-1 1)"/>
      <use href="#agCorner-${uid}" transform="translate(0 154) scale(1 -1)"/>
      <use href="#agCorner-${uid}" transform="translate(246 154) scale(-1 -1)"/>
      <use href="#agFw-${uid}"/>
      <use href="#agFw-${uid}" transform="translate(246 0) scale(-1 1)"/>
      <text x="123" y="27" text-anchor="middle" font-family="Georgia,'Times New Roman',serif" font-size="5.6" letter-spacing="1.35" fill="#A08A60">TWO APPLES · ONE WISH</text>
      <g transform="translate(102.5 32.5)">${ap1}</g>
      <g transform="translate(127 36.5) rotate(6 8 7)">${ap2}</g>
      <text x="126" y="90" text-anchor="middle" font-family="'Kaiti SC',KaiTi,STKaiti,'Songti SC',SimSun,serif" font-size="37" letter-spacing="7" fill="#2E271F">长明</text>
      <g stroke="#B08B4F" stroke-width=".7" opacity=".75">
        <line x1="90" y1="101.5" x2="111" y2="101.5"/>
        <line x1="135" y1="101.5" x2="156" y2="101.5"/>
        <path d="M123 98.6 l2.9 2.9 l-2.9 2.9 l-2.9 -2.9 Z" fill="#B4472E" stroke="none"/>
      </g>
      <text x="151" y="121.5" text-anchor="end" font-family="'Songti SC',SimSun,serif" font-size="7.2" letter-spacing="1.9" fill="#7E6C52">${_agEsc(yearTxt)}</text>
      <g transform="rotate(-3 162.8 117)">
        <rect x="156.4" y="110.6" width="12.8" height="12.8" rx="1.6" fill="#C4564A"/>
        <rect x="157.6" y="111.8" width="10.4" height="10.4" rx="1" fill="none" stroke="#FCFAF4" stroke-width=".55" opacity=".62"/>
        <text x="162.8" y="119.6" text-anchor="middle" font-family="KaiTi,STKaiti,SimSun,serif" font-size="8" fill="#FCFAF4">明</text>
      </g>
    </svg>
    <div class="ag-go">点开拆封 ▸</div>
  </div>`;
}

/* 对外仍叫 _agCardHtml（app.js 两处调用不改）：mode 'chat' / 'pal' */
function _agCardHtml(ag, mode, opt) {
  ag = ag || {};
  opt = opt || {};
  return _agMiniCoverHtml(ag, mode, opt);
}

/* 卡片 + 弹层样式：只注入一次。全部纯色，零渐变 */
function _agCssOnce() {
  try {
    const old = document.getElementById('ag-css');
    if (old && old.parentNode) old.parentNode.removeChild(old);
  } catch (e) {}
  if (document.getElementById('ag-css2')) return;
  const st = document.createElement('style');
  st.id = 'ag-css2';
  st.textContent = `
/* —— 小卡封面：聊天里 / 记忆宫殿里同一张 —— */
.ag-mini{position:relative;display:block;width:min(68vw,248px);max-width:100%;flex:none;cursor:pointer;
  transition:transform .16s ease;-webkit-tap-highlight-color:transparent;}
.ag-mini:active{transform:scale(.985)}
.ag-mini .ag-mini-svg{display:block;width:100%;height:auto;border-radius:4px;
  box-shadow:0 10px 24px rgba(0,0,0,.46);pointer-events:none;}
.ag-mini .ag-go{display:block;margin-top:6px;text-align:center;font-size:10px;letter-spacing:.18em;
  text-indent:.18em;color:#c4b5fd;line-height:1.4;}
.ag-mini.ag-pal{width:100%;max-width:260px;margin:0 auto;}

/* —— 全屏送达 / 点开贺卡：iframe 里是四折展开真卡 —— */
#ag-stage{position:fixed;inset:0;z-index:2147483020;background:#0e0c14;
  animation:agFade .28s ease both;}
#ag-stage .ag-stage-wrap{position:absolute;inset:0;}
#ag-stage .ag-stage-frame{position:absolute;left:0;top:0;width:100%;height:calc(100% - 86px);
  border:0;background:transparent;display:block;}
#ag-stage .ag-stage-foot{position:absolute;left:0;right:0;bottom:18px;display:flex;flex-direction:column;
  align-items:center;gap:9px;z-index:2;pointer-events:none;padding:0 24px;}
/* 收下按钮跟 App 自己的 .btn.primary 走（淡紫底/大字距/16px 圆角/按下缩 0.96），
   主题预设与浅色主题对主按钮的改色也一并继承，不再用纸品请柬的描边小方钮 */
#ag-stage .ag-open{pointer-events:auto;min-width:164px;height:44px;padding:0 26px;
  letter-spacing:.3em;text-indent:.3em;}
#ag-stage .ag-tip{font-size:11px;letter-spacing:.08em;color:var(--text-secondary,rgba(246,240,228,.66));
  text-align:center;line-height:1.5;padding:0 16px;}
@keyframes agFade{from{opacity:0}to{opacity:1}}
body.bm-lowfx #ag-stage{background:#0e0c14;}
`;
  document.head.appendChild(st);
}

/* ══ 全屏送达 / 点开贺卡 ═════════════════════════════════════ */
let _agEscBound = false;
let _agCloseCb = null;

function _agCloseStage() {
  const el = document.getElementById('ag-stage');
  if (el) el.remove();
}
function _agRunCloseCb() {
  const cb = _agCloseCb;
  _agCloseCb = null;
  if (typeof cb === 'function') { try { cb(); } catch (e) {} }
}
/* 关闭贺卡整层的唯一出口（收下 / Esc / 点纸外 / 安卓返回键都走它）：
   收掉 stage + 跑关闭回调（送达时标已读、刷列表），避免返回键只关下面的页面把贺卡留在屏上。
   20261219f：暴露给 app.js 的 bmInternalBack()（物理返回键 / 系统侧滑）调用。 */
function _agDismiss() {
  try {
    _agCloseStage();
    _agRunCloseCb();
  } catch (e) {}
}

/* 组织这一张卡的成品数据，交给 apple-card.html 的 ?embed#数据 */
function _agCardData(ag, opt) {
  opt = opt || {};
  const ap = _agApple(ag.key);
  const lore = _agLore(ag.key);
  const pairKey = (ag.pair && (typeof APPLE_PAIR_BUNDLE === 'undefined' || APPLE_PAIR_BUNDLE)) ? ag.pair : '';
  const pairAp = pairKey ? _agApple(pairKey) : null;
  const pairLore = pairKey ? _agLore(pairKey) : null;
  const attr = (lore && lore.attr) || (ap && ap.attr) || [];
  const trait = (lore && lore.trait) || '';
  const ts = (typeof ag.at === 'number') ? ag.at : Date.now();
  return {
    /* 落款日期按「这张贺卡的年份 · 一月一日」写死（元旦贺卡）。
       不拿发送时间戳直接格式化：后台补送 / 跨天宽限 / 补写记忆时时间戳可能不是 1 月 1 日，
       旧逻辑会把落款印成 12 月或别的月份；真数据 year 恒为送礼那年。 */
    key: ag.key || '',
    name: ag.name || (ap && ap.name) || '苹果',
    en: (ap && ap.en) || '',
    attr: attr,
    trait: trait,
    desc: (lore && lore.desc) || (ap && ap.desc) || '',
    note: String(ag.note || '').trim(),
    pair: pairKey,
    pairName: ag.pairName || (pairAp && pairAp.name) || '',
    pairTrait: (pairLore && pairLore.trait) || '',
    charName: opt.charName || _agCharName(opt.charId) || '',
    date: ag.year ? (_agCnDigits(ag.year) + '年一月一日') : _agCnDate(ts),
    by: ag.by || ''
  };
}

function _agPresent(ag, opt) {
  try {
    if (!ag || !ag.key) return;
    opt = opt || {};
    /* WebView 不可见时先不硬弹，等切回前台立刻弹（只等这一次） */
    if (document.visibilityState === 'hidden') {
      const once = function () {
        if (document.visibilityState !== 'visible') return;
        document.removeEventListener('visibilitychange', once);
        _agPresent(ag, opt);
      };
      document.addEventListener('visibilitychange', once);
      return;
    }
    _agCssOnce();
    _agCloseStage();
    const data = _agCardData(ag, opt);
    const charName = data.charName;
    /* 只显示消息里存的角色名（角色已被删就空着） */
    const hash = encodeURIComponent(JSON.stringify(data));
    const src = _agBaseDir + 'apple-card.html?embed=1#' + hash;
    const stage = document.createElement('div');
    stage.id = 'ag-stage';
    stage.innerHTML = `<div class="ag-stage-wrap">
        <iframe class="ag-stage-frame" id="ag-frame" title="元旦苹果贺卡" src="${_agEsc(src)}"></iframe>
        <div class="ag-stage-foot">
          <button class="btn primary ag-open" id="ag-take" type="button">收　下</button>
          <div class="ag-tip">${charName ? _agEsc(charName) + ' 会记得这颗苹果 · ' : ''}聊天里随时能点开再看</div>
        </div>
      </div>`;
    document.body.appendChild(stage);
    _agCloseCb = (typeof opt.onClose === 'function') ? opt.onClose : null;

    const close = function (ev) {
      if (ev && ev.stopPropagation) ev.stopPropagation();
      _agDismiss();
    };
    const take = stage.querySelector('#ag-take');
    if (take) take.onclick = close;
    /* 点遮罩边缘也关；卡片本身在 iframe 里，点纸面不冒泡出来 */
    stage.addEventListener('click', function (ev) { if (ev.target === stage) close(); });
    /* Esc 也能关（外接键盘 / 平板） */
    if (!_agEscBound) {
      _agEscBound = true;
      document.addEventListener('keydown', function (ev) {
        if (ev.key === 'Escape' && document.getElementById('ag-stage')) {
          _agDismiss();
        }
      });
      /* iframe 里点纸外空处 → 通知关掉 */
      window.addEventListener('message', function (ev) {
        if (ev && ev.data && ev.data.type === 'ag-close' && document.getElementById('ag-stage')) {
          _agDismiss();
        }
      });
    }
  } catch (e) {}
}

/* 从聊天消息打开整张卡 */
async function _agOpenByMsg(msgId) {
  try {
    const m = await idbGet('messages', msgId);
    if (!m || m.type !== 'appleGift' || !m.content) return;
    _agPresent(m.content, { charId: m.charId });
  } catch (e) {}
}

/* 从记忆宫殿条目打开整张卡 */
async function _agOpenByPal(palId) {
  try {
    const e = await idbGet('palace', palId);
    if (!e || !e.appleGift) return;
    _agPresent(e.appleGift, { charId: e.charId });
  } catch (e) {}
}

/* 全局委托：聊天里的卡 / 宫殿里的卡，一个监听就够 */
(function _agBindOnce() {
  if (window.__agClickBound) return;
  window.__agClickBound = true;
  document.addEventListener('click', function (ev) {
    const t = ev.target;
    if (!t || !t.closest) return;
    const chatCard = t.closest('[data-ag-open]');
    if (chatCard) { _agOpenByMsg(chatCard.getAttribute('data-ag-open')); return; }
    const palCard = t.closest('[data-ag-pal]');
    if (palCard) { _agOpenByPal(palCard.getAttribute('data-ag-pal')); }
  });
})();

/* 脚本一加载就把卡片样式挂上（聊天卡是渲染时才插 DOM 的） */
try { _agCssOnce(); } catch (e) {}
