/* ============================================================
   白日梦 · 像素内核  pixel-core.js  v2
   2026-11-23 全部重写（旧版「圆 + 公式推算」方案彻底废弃）

   设计原则：
     1) 逻辑画布 43 × 48，1 逻辑像素 = 1 canvas 像素
     2) 显示时用整数倍放大（4/6/8/12×）+ imageSmoothingEnabled=false
     3) 造型全部写成「逐行宽度表」，靠中心镜像保证左右绝对对称
     4) 描边在绘制完成后由 alpha 邻域检测自动生成，跑 2 遍 = 2px
     5) 染色只给一个基色，深/中/亮/暗四档全部程序派生
   ============================================================ */
(function (global) {
  'use strict';

  var W = 43, H = 48;               /* 头宽大于头高：参考图脸是扁圆的，所以画布必须够宽 */
  var CX = 21;                      /* 中心列（43 宽，正中） */

  /* ---------------- 颜色工具 ---------------- */

  function hex2rgb(h) {
    h = String(h || '#000').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    return {
      r: parseInt(h.substr(0, 2), 16) || 0,
      g: parseInt(h.substr(2, 2), 16) || 0,
      b: parseInt(h.substr(4, 2), 16) || 0
    };
  }
  function clamp255(v) { return v < 0 ? 0 : (v > 255 ? 255 : Math.round(v)); }
  function rgb2hex(r, g, b) {
    function p(v) { var s = clamp255(v).toString(16); return s.length < 2 ? '0' + s : s; }
    return '#' + p(r) + p(g) + p(b);
  }

  /* k > 0 提亮，k < 0 压暗，k ∈ [-1, 1] */
  function shift(hex, k) {
    var c = hex2rgb(hex), t = k >= 0 ? 255 : 0, p = Math.abs(k);
    return rgb2hex(c.r + (t - c.r) * p, c.g + (t - c.g) * p, c.b + (t - c.b) * p);
  }
  /* 两色按比例混合 */
  function mix(a, b, p) {
    var x = hex2rgb(a), y = hex2rgb(b);
    return rgb2hex(x.r + (y.r - x.r) * p, x.g + (y.g - x.g) * p, x.b + (y.b - x.b) * p);
  }

  /* 派生四档：main / dark / darker / light */
  function ramp(base) {
    return {
      main: base,
      dark: shift(base, -0.20),
      darker: shift(base, -0.40),
      light: shift(base, 0.30)
    };
  }

  /* ---------------- 默认调色板（取自参考图） ---------------- */
  var DEFAULT_PALETTE = {
    skin: '#f6dad2',        /* 皮肤：浅粉白 */
    blush: '#f4b9c2',       /* 腮红 */
    outline: '#5e3341',     /* 描边：深紫褐（参考图实测 #6d3d4b，压深一档更耐看） */
    hair: '#2f2833',        /* 头发：近黑带紫 */
    eye: '#9d87c5',         /* 瞳色：淡紫（2026-11-23 参考图实测 #9d87c5） */
    white: '#ffffff',
    outfit: '#7c6bf0',      /* 上衣 */
    pant: '#5f5a78',        /* 裤子：比鞋亮，否则腿和鞋糊成一块 */
    shoe: '#332c40',        /* 鞋 */
    shadow: 'rgba(94,51,65,.22)'
  };

  /* ---------------- 绘制原语 ---------------- */

  /* 单点 */
  function px(ctx, x, y, color) {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    ctx.fillStyle = color;
    ctx.fillRect(x | 0, y | 0, 1, 1);
  }

  /* 水平线段（含两端） */
  function hline(ctx, x1, x2, y, color) {
    x1 = Math.round(x1); x2 = Math.round(x2); y = Math.round(y);
    if (x2 < x1) { var t = x1; x1 = x2; x2 = t; }
    var a = Math.max(0, x1), b = Math.min(W - 1, x2);
    if (b < a || y < 0 || y >= H) return;
    ctx.fillStyle = color;
    ctx.fillRect(a, y, b - a + 1, 1);
  }

  /* 垂直线段 */
  function vline(ctx, x, y1, y2, color) {
    y1 = Math.round(y1); y2 = Math.round(y2); x = Math.round(x);
    if (y2 < y1) { var t = y1; y1 = y2; y2 = t; }
    var a = Math.max(0, y1), b = Math.min(H - 1, y2);
    if (b < a || x < 0 || x >= W) return;
    ctx.fillStyle = color;
    ctx.fillRect(x, a, 1, b - a + 1);
  }

  /* 以中心为轴左右对称画一条线 */
  function sym(ctx, y, w1, w2, color) {
    hline(ctx, CX - w2, CX - w1, y, color);
    hline(ctx, CX + w1, CX + w2, y, color);
  }

  /* 实心矩形 */
  function rect(ctx, x, y, w, h, color) {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  }

  /* ---------------- 描边 ----------------
     读 alpha，对每个透明像素检查 4 邻域，
     邻域有不透明像素（alpha >= th）就涂描边色（画在本体外侧）。
     passes=2 即得 2px 粗描边。
     半透明像素（地面阴影 alpha < th）不会被描边。
  ------------------------------------------ */
  function outline(ctx, color, passes, th) {
    th = th || 200;
    var n = passes || 1;
    var c = ctx.canvas, w = c.width, h = c.height;
    var rgb = hex2rgb(color);
    for (var k = 0; k < n; k++) {
      var img = ctx.getImageData(0, 0, w, h);
      var d = img.data;
      var src = new Uint8ClampedArray(d);

      function solid(x, y) {
        if (x < 0 || y < 0 || x >= w || y >= h) return false;
        return src[(y * w + x) * 4 + 3] >= th;
      }
      for (var y = 0; y < h; y++) {
        for (var x = 0; x < w; x++) {
          var i = (y * w + x) * 4;
          if (src[i + 3] >= th) continue;
          if (solid(x - 1, y) || solid(x + 1, y) || solid(x, y - 1) || solid(x, y + 1)) {
            d[i] = rgb.r; d[i + 1] = rgb.g; d[i + 2] = rgb.b; d[i + 3] = 255;
          }
        }
      }
      ctx.putImageData(img, 0, 0);
    }
  }

  /* ---------------- 画布 ---------------- */
  function makeLogical() {
    var cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    var ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = false;
    return { canvas: cv, ctx: ctx };
  }

  /* 整数倍贴到大画布 */
  function blit(dstCtx, srcCanvas, scale, ox, oy) {
    dstCtx.imageSmoothingEnabled = false;
    dstCtx.drawImage(srcCanvas, 0, 0, srcCanvas.width, srcCanvas.height,
      ox | 0, oy | 0, srcCanvas.width * scale, srcCanvas.height * scale);
  }

  global.PXC = {
    W: W, H: H, CX: CX,
    hex2rgb: hex2rgb, rgb2hex: rgb2hex, shift: shift, mix: mix, ramp: ramp,
    px: px, hline: hline, vline: vline, rect: rect, sym: sym,
    outline: outline, makeLogical: makeLogical, blit: blit,
    DEFAULT_PALETTE: DEFAULT_PALETTE,
    SWATCHES: {
      hair: ['#2f2833', '#5c4468', '#8a6a4a', '#c9a06a', '#d9d2c4', '#e28aa2', '#6f8fd6', '#b06a8c'],
      eye: ['#9d87c5', '#c94f7c', '#5a7fd0', '#3f9d7a', '#c99a3a', '#7a5a3a', '#8a3a4a'],
      skin: ['#f6dad2', '#efc9bb', '#dfa98d', '#b9805f', '#8a5a3e'],
      outfit: ['#7c6bf0', '#e2726f', '#5d9c86', '#d9a24a', '#4a4560', '#f2efe6', '#8fa4c4'],
      pant: ['#4a4560', '#33405c', '#5a4a3a', '#2e2838', '#6b6b7a'],
      shoe: ['#2e2838', '#4a3a2e', '#6b5a4a', '#20202a']
    }
  };
})(typeof window !== 'undefined' ? window : this);
