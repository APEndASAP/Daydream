/* ============================================================
   白日梦 · 轻量粒子/弹性交互动效（纯 JS + CSS，零依赖）
   20261106 新增：点赞/收藏粒子爆炸、未读红点粒子消散、弹性开关、切页过渡。
   统一挂到 window.bmFx，供 app.js / music.js 调用。
   ============================================================ */
(function () {
  'use strict';

  /* ---------- 工具：判断低配机（关闭重粒子，保流畅） ---------- */
  function _lowEnd() {
    try {
      const mem = navigator.deviceMemory || 4;
      const cores = navigator.hardwareConcurrency || 4;
      return mem <= 3 || cores <= 4;
    } catch (e) { return false; }
  }

  /* ---------- 1. 粒子爆炸（点赞/收藏）：图标放大回弹 + 四周散开一圈小粒子 ---------- */
  // opts: { color?, count?, r? }
  function burst(el, opts) {
    if (!el) return;
    opts = opts || {};
    const color = opts.color || '#f472b6';
    const count = _lowEnd() ? 8 : (opts.count || 12);
    // 图标放大回弹
    try {
      el.style.transition = 'transform .12s ease';
      el.style.transform = 'scale(1.35)';
      setTimeout(() => {
        el.style.transition = 'transform .3s cubic-bezier(.2,1.6,.4,1)';
        el.style.transform = 'scale(1)';
      }, 110);
    } catch (e) {}

    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const baseR = opts.r || Math.max(rect.width, rect.height) * 0.55;

    // 统一画布层
    let layer = document.getElementById('bm-fx-layer');
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'bm-fx-layer';
      layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147480000;';
      document.body.appendChild(layer);
    }

    for (let i = 0; i < count; i++) {
      const p = document.createElement('span');
      const r = baseR * (0.28 + Math.random() * 0.5);
      const size = r * 2;
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5; // 向四周均匀散开 + 抖动
      const dist = baseR * (1.6 + Math.random() * 1.4);
      const tx = Math.cos(angle) * dist;
      const ty = Math.sin(angle) * dist;
      const life = 480 + Math.random() * 320;
      p.style.cssText = [
        'position:fixed',
        'left:' + (cx - size / 2) + 'px',
        'top:' + (cy - size / 2) + 'px',
        'width:' + size + 'px',
        'height:' + size + 'px',
        'border-radius:50%',
        'background:' + (Math.random() < 0.3 ? '#fff' : color),
        'opacity:1',
        'transform:translate(0,0) scale(1)',
        'will-change:transform,opacity',
        'transition:transform ' + (life / 1000) + 's cubic-bezier(.16,.8,.3,1), opacity ' + (life / 1000) + 's ease'
      ].join(';');
      layer.appendChild(p);
      // 下一帧才移动，确保 transition 生效
      requestAnimationFrame(() => requestAnimationFrame(() => {
        p.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(0.2)';
        p.style.opacity = '0';
      }));
      setTimeout(() => { if (p.parentNode) p.parentNode.removeChild(p); }, life + 60);
    }
  }

  /* ---------- 2. 未读红点粒子消散（拖动红点 → 粒子化消散） ---------- */
  // el = 红点元素；onDone = 消散完成后回调（清未读）
  function dissolveBadge(el, onDone) {
    if (!el) { if (onDone) onDone(); return; }
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const color = '#f87171';
    const count = _lowEnd() ? 10 : 16;

    let layer = document.getElementById('bm-fx-layer');
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'bm-fx-layer';
      layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147480000;';
      document.body.appendChild(layer);
    }

    // 原红点先缩放消失
    el.style.transition = 'transform .18s ease, opacity .18s ease';
    el.style.transform = 'scale(1.25)';
    el.style.opacity = '0';

    for (let i = 0; i < count; i++) {
      const p = document.createElement('span');
      const size = 5 + Math.random() * 7;
      const angle = Math.random() * Math.PI * 2;
      const dist = 20 + Math.random() * 46;
      const tx = Math.cos(angle) * dist;
      const ty = Math.sin(angle) * dist - 6; // 略向上飘
      const life = 380 + Math.random() * 320;
      p.style.cssText = [
        'position:fixed',
        'left:' + (cx - size / 2) + 'px',
        'top:' + (cy - size / 2) + 'px',
        'width:' + size + 'px',
        'height:' + size + 'px',
        'border-radius:50%',
        'background:' + (Math.random() < 0.25 ? '#fff' : color),
        'opacity:1',
        'will-change:transform,opacity',
        'transition:transform ' + (life / 1000) + 's cubic-bezier(.2,.7,.4,1), opacity ' + (life / 1000) + 's ease'
      ].join(';');
      layer.appendChild(p);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        p.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(0.1)';
        p.style.opacity = '0';
      }));
      setTimeout(() => { if (p.parentNode) p.parentNode.removeChild(p); }, life + 60);
    }

    setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); if (onDone) onDone(); }, 200);
  }

  /* ---------- 3. 弹性开关：旋钮移动时拉长成胶囊 + 到终点回弹 ---------- */
  // 需要开关的旋钮元素传入；type='x'(横向)/'left'(用 left 定位的 knob)
  // 20261204 修复（玩家反馈「开关打开后圆点还在左边，只是变了个色」）：
  //   以前这里收尾硬写 scaleX(1)，而内联样式的优先级高于样式表里的
  //   `#btn-chat-aimode.on svg .ai-knob { transform: translateX(9.4px) }`，
  //   于是点过开关一次之后，旋钮的位移就被这条内联样式永久压死，只剩颜色变紫。
  //   现在把「静止位置」作为 base 一起写进 transform：动到位 + 拉长 + 回弹。
  //   base 不传时行为与旧版一致（只有 scaleX），不影响音乐页那个用 left 定位的旋钮。
  function elasticKnob(knob, dir, base) {
    if (!knob) return;
    const b = base ? base + ' ' : '';
    // 先拉长（向移动方向）
    knob.style.transition = 'none';
    knob.style.transform = b + 'scaleX(1.6)';
    // 下一帧恢复 + 回弹（回到 base 指定的静止位置）
    requestAnimationFrame(() => requestAnimationFrame(() => {
      knob.style.transition = 'transform .3s cubic-bezier(.2,1.6,.4,1)';
      knob.style.transform = b + 'scaleX(1)';
    }));
  }

  /* ---------- 4. 切页过渡（底部导航/视图切换丝滑衔接） ---------- */
  // 给进入的 view 加淡入+轻微上移；可选给离开的 view 淡出
  function viewTransition(inEl) {
    if (!inEl) return;
    try {
      /* 20261206（玩家反馈「切页时卡片和磨砂层交界处闪一帧阴影」）：
         个人主页的 hero 里有一层 backdrop-filter 磨砂卡（.hero-glass，下移 22px 露出下缘）。
         祖先一旦 opacity < 1，浏览器会为这棵子树另建 backdrop root，磨砂层那一帧
         取不到它后面的背景，只剩一层近乎透明的高光 → 压在它下面的白卡投影
         （.player-hero.has-bg 的 box-shadow）透出来，就是玩家看到的那一帧「阴影」。
         所以：带磨砂层的视图（个人主页）整页不做 opacity / transform 过渡，直接定位；
         动效改给不含磨砂层、也不含玻璃卡的下半部分（.player-info 是 hero 的兄弟，
         不会再形成 backdrop root）。别的视图（聊天导航/朋友圈/聊天页）照旧。 */
      const hasGlass = inEl.querySelector && inEl.querySelector('.hero-glass');
      if (hasGlass) {
        inEl.style.transition = 'none';
        inEl.style.opacity = '1';
        inEl.style.transform = 'none';
        const soft = inEl.querySelector('.player-info');
        /* 玻璃拟态模式下 .stat-card / .func-row 自己也有 backdrop-filter，
           给 .player-info 加 opacity 同样会让它们闪，所以那种情况整页静止。 */
        const canFade = soft && !document.body.classList.contains('glass-ui');
        if (canFade) {
          soft.style.transition = 'none';
          soft.style.opacity = '0';
          soft.style.transform = 'translateY(6px)';
          requestAnimationFrame(() => requestAnimationFrame(() => {
            soft.style.transition = 'opacity .22s ease, transform .22s cubic-bezier(.16,1,.3,1)';
            soft.style.opacity = '1';
            soft.style.transform = 'translateY(0)';
          }));
          /* 收尾清掉内联值，别把 translateY(0) 永久留在元素上（会多一层无谓的合成层） */
          setTimeout(() => {
            soft.style.transition = '';
            soft.style.opacity = '';
            soft.style.transform = '';
          }, 340);
        }
        return;
      }
      inEl.style.transition = 'none';
      inEl.style.opacity = '0';
      inEl.style.transform = 'translateY(8px)';
      requestAnimationFrame(() => requestAnimationFrame(() => {
        inEl.style.transition = 'opacity .26s ease, transform .26s cubic-bezier(.16,1,.3,1)';
        inEl.style.opacity = '1';
        inEl.style.transform = 'translateY(0)';
      }));
    } catch (e) {}
  }

  /* ---------- 5. 下拉刷新（聊天导航页） ---------- */
  // el = 滚动容器（scrollTop===0 时下拉触发）；onRefresh = 刷新回调（返回 Promise）
  function bindPullRefresh(el, onRefresh) {
    if (!el) return;
    let startY = 0, pulling = false, armed = false;
    const TH = 62;   // 触发阈值
    let indicator = null;

    function ensureIndicator() {
      if (indicator) return indicator;
      indicator = document.createElement('div');
      indicator.className = 'bm-pull-refresh';
      indicator.innerHTML = '<span class="bm-pr-spinner"></span><span class="bm-pr-text">下拉刷新</span>';
      const parent = el.parentNode;
      if (parent && parent.style && parent.style.position !== 'relative' && parent.style.position !== 'absolute') {
        // 不强制改父定位，指示器用 fixed 定位在列表上方
      }
      document.body.appendChild(indicator);
      return indicator;
    }
    function setIndicator(dist) {
      const ind = ensureIndicator();
      const rect = el.getBoundingClientRect();
      const top = rect.top + Math.min(dist, 90);
      ind.style.top = top + 'px';
      ind.style.opacity = Math.min(1, dist / TH);
      const txt = ind.querySelector('.bm-pr-text');
      if (txt) txt.textContent = dist >= TH ? '松开刷新' : '下拉刷新';
      ind.style.transform = 'translate(-50%,0) scale(' + (1 + Math.min(dist, TH) / TH * 0.15) + ')';
    }
    function resetIndicator(done) {
      if (!indicator) return;
      if (done) {
        const txt = indicator.querySelector('.bm-pr-text');
        if (txt) txt.textContent = '已刷新';
        const sp = indicator.querySelector('.bm-pr-spinner');
        if (sp) sp.style.borderTopColor = '#4cd964';
        setTimeout(() => { if (indicator) { indicator.style.opacity = '0'; } }, 500);
      } else {
        indicator.style.opacity = '0';
      }
    }

    el.addEventListener('touchstart', (e) => {
      if (el.scrollTop > 0) { pulling = false; return; }
      startY = e.touches[0].clientY;
      pulling = true;
      armed = false;
    }, { passive: true });

    el.addEventListener('touchmove', (e) => {
      if (!pulling || el.scrollTop > 0) return;
      const dy = e.touches[0].clientY - startY;
      if (dy > 0) {
        // 顶部继续下拉才拦截
        if (dy > 8 && !armed) { armed = true; }
        if (armed) {
          setIndicator(dy);
          // 阻尼：实际位移随距离衰减，避免拉太远
        }
      }
    }, { passive: true });

    el.addEventListener('touchend', async (e) => {
      if (!pulling) return;
      pulling = false;
      const dy = (e.changedTouches && e.changedTouches[0] ? e.changedTouches[0].clientY : startY) - startY;
      if (dy >= TH && armed) {
        // 触发刷新
        const ind = ensureIndicator();
        const sp = ind.querySelector('.bm-pr-spinner');
        const txt = ind.querySelector('.bm-pr-text');
        if (sp) sp.style.animation = 'bm-pr-spin .6s linear infinite';
        if (txt) txt.textContent = '刷新中…';
        try {
          if (onRefresh) await onRefresh();
        } catch (e) {}
        if (sp) sp.style.animation = '';
        resetIndicator(true);
      } else {
        resetIndicator(false);
      }
      armed = false;
    }, { passive: true });
  }

  window.bmFx = {
    burst: burst,
    dissolveBadge: dissolveBadge,
    elasticKnob: elasticKnob,
    viewTransition: viewTransition,
    bindPullRefresh: bindPullRefresh,
    lowEnd: _lowEnd
  };
})();
