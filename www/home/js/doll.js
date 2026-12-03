/* ============================================================
   白日梦 · 捏人内核  doll.js
   2026-11-23 新建。参数化 Q 版像素小人：
     · 画布 64×64（比原来大一倍，能放细节）
     · 脸宽 / 脸长 / 眼大小 / 眼距 / 刘海长度 全部可调
     · 发型 5 种、刘海 4 种、颜色任意
     · 四方向（正 / 左 / 右 / 背）+ 行走 4 帧
   所有形状由参数算出，不写死像素表 —— 调了滑块整个人跟着变。
   ============================================================ */
(function (global) {
  'use strict';

  var W = 64, H = 64, CX = 32;

  /* ---------------- 默认参数 ---------------- */
  var DEFAULTS = {
    faceW: 1.0,        /* 脸宽 0.78 ~ 1.22 */
    faceH: 1.0,        /* 脸长 0.86 ~ 1.14 */
    eyeSize: 1.0,      /* 瞳大小 0.65 ~ 1.35 */
    eyeGap: 1.0,       /* 眼距 0.7 ~ 1.35 */
    fringeLen: 1.0,    /* 刘海长度 0.8 ~ 1.2 */
    fringe: 'straight',/* straight / split / side / curtain */
    hair: 'bob',       /* bob / long / twin / bun / short / wavy */
    skin: '#ffe3d4',
    hairColor: '#4a3c58',
    eyeColor: '#7a63c9',
    cloth: '#7c6bf0',
    pant: '#4a4560',
    shoe: '#332c40',
    outline: '#3d2b3a'
  };

  var FRINGE_NAMES = { straight: '齐刘海', split: '中分', side: '斜刘海', curtain: '帘刘海' };
  var HAIR_NAMES = { bob: '齐肩', long: '长发', twin: '双马尾', bun: '丸子头', short: '短发', wavy: '波浪' };

  /* ---------------- 颜色 ---------------- */
  function hex2rgb(h) {
    h = String(h || '#000').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    return { r: parseInt(h.substr(0, 2), 16) || 0, g: parseInt(h.substr(2, 2), 16) || 0, b: parseInt(h.substr(4, 2), 16) || 0 };
  }
  function cl(v) { return v < 0 ? 0 : v > 255 ? 255 : Math.round(v); }
  function rgb2hex(r, g, b) {
    function p(v) { var s = cl(v).toString(16); return s.length < 2 ? '0' + s : s; }
    return '#' + p(r) + p(g) + p(b);
  }
  function shift(hex, k) {
    var c = hex2rgb(hex), t = k >= 0 ? 255 : 0, p = Math.abs(k);
    return rgb2hex(c.r + (t - c.r) * p, c.g + (t - c.g) * p, c.b + (t - c.b) * p);
  }
  function mix(a, b, p) {
    var x = hex2rgb(a), y = hex2rgb(b);
    return rgb2hex(x.r + (y.r - x.r) * p, x.g + (y.g - x.g) * p, x.b + (y.b - x.b) * p);
  }

  /* ---------------- 画布 ---------------- */
  function mk() {
    var cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    var ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = false;
    return { canvas: cv, ctx: ctx };
  }
  function px(c, x, y, col) {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    c.fillStyle = col; c.fillRect(x, y, 1, 1);
  }
  function hl(c, x1, x2, y, col) {
    x1 = Math.round(x1); x2 = Math.round(x2); y = Math.round(y);
    if (x2 < x1) { var t = x1; x1 = x2; x2 = t; }
    var a = Math.max(0, x1), b = Math.min(W - 1, x2);
    if (b < a || y < 0 || y >= H) return;
    c.fillStyle = col; c.fillRect(a, y, b - a + 1, 1);
  }
  function rect(c, x, y, w, h, col) {
    c.fillStyle = col; c.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  }
  /* 对称画：以 CX 为轴 */
  function sym(c, y, d1, d2, col) {
    hl(c, CX - d2, CX - d1, y, col);
    hl(c, CX + d1, CX + d2, y, col);
  }

  /* 圆角头形：超椭圆，横半轴 A、纵半轴 B、方度 p */
  function headHalf(t, A) {
    /* t ∈ [-1,1]，1 = 头顶/下巴 */
    var a = Math.abs(t);
    if (a > 1) return -1;
    return A * Math.pow(1 - Math.pow(a, 2.8), 1 / 2.6);
  }

  /* ---------------- 布局（由参数算出） ---------------- */
  function layout(p) {
    var headW = 38 * p.faceW;
    var headH = 34 * p.faceH;
    var headTop = 5;
    var headBot = headTop + headH;
    var eyeH = 10 * p.eyeSize;
    var eyeW = 9 * p.eyeSize;
    var eyeCx = (7.5 + 3.2 * p.eyeGap) * Math.min(1, p.faceW);
    var L = {
      headW: headW, headH: headH, headTop: headTop, headBot: headBot,
      halfW: headW / 2,
      eyeW: eyeW, eyeH: eyeH,
      eyeY: headTop + headH * 0.58,
      eyeCx: eyeCx,
      noseY: headTop + headH * 0.74,
      mouthY: headTop + headH * 0.83,
      chinY: headBot,
      bodyTop: headBot - 2,
      bodyBot: 51,
      legBot: 60,
      ground: 61
    };
    L.bodyH = L.bodyBot - L.bodyTop;
    return L;
  }

  /* ---------------- 眼睛 ----------------
     模板 9×10，按 eyeSize 缩放采样。o 外框 / w 眼白 / i 瞳 / l 瞳亮 / H 高光
  ---------------------------------------- */
  var EYE = [
    '..ooooo..',
    '.ooooooo.',
    'oowiiiwoo',
    'owiiiiiwo',
    'oiiiiiilo',
    'oiiiiiilo',
    'oiiiiiilo',
    'oliillilo',
    '.olllllo.',
    '..ooooo..'
  ];

  function drawEye(c, p, ox, oy, w, h, mirror) {
    var pal = {
      o: p.outline,
      w: '#ffffff',
      i: p.eyeColor,
      l: mix(p.eyeColor, '#ffffff', 0.45)
    };
    for (var ry = 0; ry < h; ry++) {
      for (var rx = 0; rx < w; rx++) {
        var tx = Math.floor(rx / w * 9);
        var ty = Math.floor(ry / h * 10);
        var ch = EYE[ty].charAt(tx);
        if (ch === '.') continue;
        var x = mirror ? ox - rx : ox + rx;
        px(c, x, oy + ry, pal[ch] || '#000');
      }
    }
    /* 高光：左上两颗，右下一颗小 */
    var hx = mirror ? ox - Math.round(w * 0.34) : ox + Math.round(w * 0.34);
    var hy = oy + Math.round(h * 0.40);
    px(c, hx, hy, '#ffffff');
    px(c, hx + (mirror ? -1 : 1), hy, '#ffffff');
    px(c, hx, hy + 1, '#ffffff');
    var sx = mirror ? ox - Math.round(w * 0.70) : ox + Math.round(w * 0.70);
    px(c, sx, oy + Math.round(h * 0.74), '#ffffff');
  }

  /* ---------------- 头发 ---------------- */
  function fringeBottom(p, d, L) {
    /* d: 距中线的列数（0 = 中线），返回该列的刘海下沿 y */
    var base = L.headTop + L.headH * 0.42 * p.fringeLen;
    var t = d / Math.max(1, L.halfW);
    switch (p.fringe) {
      case 'split':
        /* 中分：中间高、两侧低 */
        return base + Math.pow(t, 1.5) * L.headH * 0.30;
      case 'side':
        /* 斜刘海：一侧高一侧低 */
        return base + (d / Math.max(1, L.halfW)) * L.headH * 0.20;
      case 'curtain':
        /* 帘刘海：中间低、两侧翘 */
        return base + L.headH * 0.05 - Math.pow(1 - t, 2) * L.headH * 0.10;
      default:
        /* 齐刘海：平直带小锯齿 */
        return base + (d % 3 === 0 ? 1 : 0) + Math.pow(t, 4) * L.headH * 0.10;
    }
  }

  function drawHairBack(c, p, L, dy) {
    var h = p.hairColor;
    var dark = shift(h, -0.24), light = shift(h, 0.24);
    var style = p.hair;
    var bottom;
    if (style === 'short') bottom = L.headBot - 2;
    else if (style === 'bob') bottom = L.headBot + 4;
    else if (style === 'bun') bottom = L.headBot + 1;
    else if (style === 'twin') bottom = L.headBot + 6;
    else if (style === 'wavy') bottom = L.headBot + 12;
    else bottom = L.headBot + 20;

    var y, hw, t;
    for (y = L.headTop - 1 + dy; y <= bottom + dy; y++) {
      if (y < L.headTop - 1 + dy) continue;
      if (y <= L.headBot + dy) {
        t = (y - dy - L.headTop) / L.headH * 2 - 1;
        hw = headHalf(t, L.halfW + 2.2);
        if (hw < 0) {
          /* 头顶以上：只有最上面一行给一小段，别铺成方片 */
          hw = (y <= L.headTop + dy) ? Math.max(0, L.halfW * 0.42) : -1;
        }
      } else {
        /* 垂下来的发尾：逐渐收窄 */
        var k = (y - dy - L.headBot) / Math.max(1, bottom - L.headBot);
        hw = (L.halfW + 2.2) * (1 - k * 0.35);
        if (style === 'twin') hw = (L.halfW + 2.2) * (1 - k * 0.75);
      }
      if (hw < 1) continue;
      sym(c, y, 0, Math.round(hw), h);
      /* 两侧压暗，出体积 */
      sym(c, y, Math.round(hw) - 1, Math.round(hw), dark);
      /* 顶点高光：只在偏左一小段，薄薄一条，不做横贯亮带 */
      if (y === L.headTop + 3 + dy || y === L.headTop + 4 + dy) {
        sym(c, y, Math.round(hw * 0.28), Math.round(hw * 0.55), light);
      }
    }
  }

  function drawFringe(c, p, L, dy) {
    var h = p.hairColor;
    var dark = shift(h, -0.22), light = shift(h, 0.20);
    var y, d, hw, fb;
    for (y = L.headTop + dy; y <= L.headTop + L.headH * 0.62 + dy; y++) {
      var t = (y - dy - L.headTop) / L.headH * 2 - 1;
      hw = headHalf(t, L.halfW);
      if (hw < 0) continue;
      hw = Math.round(hw);
      for (d = 0; d <= hw; d++) {
        fb = fringeBottom(p, d, L) + dy;
        if (y > fb) continue;
        px(c, CX + d, y, h);
        px(c, CX - d, y, h);
      }
    }
    /* 刘海下沿压暗一线 + 高光弧 */
    for (d = 0; d <= Math.round(L.halfW); d++) {
      fb = Math.round(fringeBottom(p, d, L) + dy);
      px(c, CX + d, fb, dark);
      px(c, CX - d, fb, dark);
    }
    for (y = L.headTop + 3 + dy; y <= L.headTop + 4 + dy; y++) {
      var tt = (y - dy - L.headTop) / L.headH * 2 - 1;
      var hh = Math.round(headHalf(tt, L.halfW - 3));
      if (hh > 2) {
        hl(c, CX - Math.round(hh * 0.60), CX - Math.round(hh * 0.20), y, light);
      }
    }
  }

  function drawSideLocks(c, p, L, dy) {
    var h = p.hairColor;
    var y, len;
    len = L.headBot + (p.hair === 'short' ? -3 : p.hair === 'bun' ? -2 : 3);
    for (y = L.headTop + 4 + dy; y <= len + dy; y++) {
      var t = Math.min(1, (y - dy - L.headTop) / L.headH * 2 - 0.2);
      var hw = headHalf(Math.min(1, t), L.halfW);
      if (hw < 2) continue;
      var x = Math.round(hw) - Math.round(L.halfW * 0.10);
      px(c, CX + x, y, h);
      px(c, CX - x, y, h);
    }
  }

  function drawTwin(c, p, L, dy) {
    /* 双马尾：两侧各一束，向下收细 */
    var h = p.hairColor, dark = shift(h, -0.22);
    var y, i;
    for (var s = -1; s <= 1; s += 2) {
      var x0 = L.halfW + 1;
      for (y = L.headTop + 8 + dy; y <= L.headBot + 12 + dy; y++) {
        var k = (y - dy - (L.headTop + 8)) / (L.headBot + 12 - (L.headTop + 8));
        var w = Math.round(5 * (1 - k * 0.55));
        var xc = CX + s * (x0 + Math.round(k * 2));
        hl(c, xc - w, xc + w, y, h);
        px(c, xc + s * w, y, dark);
      }
    }
  }

  function drawBun(c, p, L, dy) {
    var h = p.hairColor, light = shift(h, 0.18);
    var cy = L.headTop - 5 + dy, cx = CX, r = 7;
    for (var yy = -r; yy <= r; yy++) {
      var w = Math.round(Math.sqrt(Math.max(0, r * r - yy * yy)));
      hl(c, cx - w, cx + w, cy + yy, h);
    }
    hl(c, cx - 3, cx + 3, cy - r + 2, light);
  }

  /* ---------------- 身体 ---------------- */
  function drawBody(c, p, L, dy, walk, side) {
    var cMain = p.cloth, cDark = shift(p.cloth, -0.22), cLight = shift(p.cloth, 0.18);
    var half = side ? 7 : 11;
    var y, hw;
    for (y = L.bodyTop + dy; y <= L.bodyBot + dy; y++) {
      var t = (y - dy - L.bodyTop) / Math.max(1, L.bodyH);
      hw = Math.round(half * (0.86 + 0.20 * t));
      hl(c, CX - hw, CX + hw, y, cMain);
      px(c, CX - hw, y, cDark);
      px(c, CX + hw, y, cDark);
      px(c, CX - hw + 1, y, cLight);
    }
    /* 领口 */
    hl(c, CX - 4, CX + 4, L.bodyTop + dy, cDark);
    hl(c, CX - 2, CX + 2, L.bodyTop + dy, shift(p.skin, -0.12));
    hl(c, CX - 1, CX + 1, L.bodyTop + 1 + dy, shift(p.skin, -0.20));
    /* 下摆 */
    hl(c, CX - half - 1, CX + half + 1, L.bodyBot + dy, cDark);

    /* 手臂：Q 版不做外突的胳膊，只在身体内侧压一道线，腋下位置点一只手 */
    var ph = walk ? (walk.phase || 0) : 0;
    for (var s2 = -1; s2 <= 1; s2 += 2) {
      if (side && s2 > 0) continue;          /* 侧面只看见前面那条手臂 */
      var swing = (ph === s2) ? 1 : 0;
      for (y = L.bodyTop + 2 + dy; y <= L.bodyBot + dy - swing; y++) {
        var tt3 = (y - dy - L.bodyTop) / Math.max(1, L.bodyH);
        var bh3 = Math.round(half * (0.86 + 0.20 * tt3));
        px(c, CX + s2 * (bh3 - 2), y, cDark);      /* 手臂内线 */
      }
      var wy = L.bodyBot + dy - swing;
      var bh4 = Math.round(half * 1.06);
      hl(c, CX + s2 * (bh4 - 3), CX + s2 * (bh4 - 1), wy, p.skin);
      px(c, CX + s2 * (bh4 - 1), wy, shift(p.skin, -0.16));
    }
  }

  function drawLegs(c, p, L, dy, walk, side) {
    var pant = p.pant, shoe = p.shoe;
    var lw = side ? 5 : 5;
    var y;
    var liftL = 0, liftR = 0;
    if (walk) {
      if (walk.phase > 0) liftR = 2;
      else if (walk.phase < 0) liftL = 2;
    }
    var pairs = side
      ? [[-3, liftL], [4, liftR]]
      : [[-6, liftL], [2, liftR]];
    pairs.forEach(function (pr) {
      var x0 = CX + pr[0], lift = pr[1];
      for (y = L.bodyBot + 1 + dy; y <= L.legBot - 3 + dy - lift; y++) {
        hl(c, x0, x0 + lw - 1, y, pant);
        px(c, x0, y, shift(pant, -0.18));
      }
      var sy = L.legBot - 2 + dy - lift;
      hl(c, x0 - 1, x0 + lw, sy, shoe);
      hl(c, x0 - 1, x0 + lw, sy + 1, shoe);
      hl(c, x0 - 1, x0 + lw, sy + 2, shift(shoe, -0.28));
    });
  }

  /* ---------------- 正面 / 背面 ---------------- */
  function drawFront(c, p, L, dy, walk, back) {
    drawHairBack(c, p, L, dy);
    if (p.hair === 'twin') drawTwin(c, p, L, dy);
    if (p.hair === 'bun') drawBun(c, p, L, dy);
    drawLegs(c, p, L, dy, walk, false);
    drawBody(c, p, L, dy, walk, false);

    if (!back) {
      /* 脸 */
      var y, hw, t;
      for (y = L.headTop + dy; y <= L.headBot + dy; y++) {
        t = (y - dy - L.headTop) / L.headH * 2 - 1;
        hw = Math.round(headHalf(t, L.halfW));
        if (hw < 0) continue;
        hl(c, CX - hw, CX + hw, y, p.skin);
        px(c, CX - hw, y, shift(p.skin, -0.10));
        px(c, CX + hw, y, shift(p.skin, -0.10));
      }
      /* 眼睛 */
      var ex = Math.round(L.eyeCx), ey = Math.round(L.eyeY - L.eyeH / 2);
      var ew = Math.max(4, Math.round(L.eyeW)), eh = Math.max(5, Math.round(L.eyeH));
      drawEye(c, p, CX - ex - Math.floor(ew / 2), ey, ew, eh, false);
      drawEye(c, p, CX + ex - Math.floor(ew / 2), ey, ew, eh, false);
      /* 腮红 */
      var by = Math.round(L.eyeY + L.eyeH * 0.42);
      var bx = Math.round(L.eyeCx + L.eyeW * 0.30);
      hl(c, CX - bx - 2, CX - bx, by, mix(p.skin, '#f28ba6', 0.55));
      hl(c, CX + bx, CX + bx + 2, by, mix(p.skin, '#f28ba6', 0.55));
      hl(c, CX - bx - 2, CX - bx, by + 1, mix(p.skin, '#f28ba6', 0.38));
      hl(c, CX + bx, CX + bx + 2, by + 1, mix(p.skin, '#f28ba6', 0.38));
      /* 鼻：一格淡影，别抢眼 */
      px(c, CX, Math.round(L.noseY) - 1, shift(p.skin, -0.12));
      /* 嘴 */
      var my = Math.round(L.mouthY);
      hl(c, CX - 1, CX + 1, my, mix(p.skin, '#b8516a', 0.70));
      px(c, CX, my + 1, mix(p.skin, '#b8516a', 0.45));
      /* 刘海 + 侧发 */
      drawFringe(c, p, L, dy);
      drawSideLocks(c, p, L, dy);
    } else {
      /* 背面：后脑一整块头发 + 一道中缝 */
      var y2, hw2, t2;
      for (y2 = L.headTop + dy; y2 <= L.headBot + dy; y2++) {
        t2 = (y2 - dy - L.headTop) / L.headH * 2 - 1;
        hw2 = Math.round(headHalf(t2, L.halfW));
        if (hw2 < 0) continue;
        hl(c, CX - hw2, CX + hw2, y2, p.hairColor);
      }
      for (y2 = L.headTop + 4 + dy; y2 <= L.headBot - 4 + dy; y2 += 1) {
        if ((y2 - L.headTop) % 3 !== 0) px(c, CX, y2, shift(p.hairColor, -0.22));
      }
      var lw = Math.round(L.halfW * 0.62);
      for (var yy = L.headTop + 3 + dy; yy <= L.headTop + 7 + dy; yy++) {
        var hh = Math.round(headHalf((yy - dy - L.headTop) / L.headH * 2 - 1, lw));
        if (hh > 1) {
          hl(c, CX - hh, CX - Math.round(hh * 0.4), yy, shift(p.hairColor, 0.20));
          hl(c, CX + Math.round(hh * 0.4), CX + hh, yy, shift(p.hairColor, 0.20));
        }
      }
      drawSideLocks(c, p, L, dy);
    }
  }

  /* ---------------- 侧面 ----------------
     侧脸要点：颅骨后移、脸只占前 55%、发际线在眼睛后面、
     鼻子在轮廓外突 1px、只画一只眼。
  ---------------------------------------- */
  function sideHairBottom(p, L) {
    switch (p.hair) {
      case 'short': return L.headBot - 3;
      case 'bun':   return L.headBot + 1;
      case 'bob':   return L.headBot + 7;
      case 'twin':  return L.headBot + 10;
      case 'wavy':  return L.bodyTop + 10;
      default:      return L.bodyTop + 18;   /* long */
    }
  }

  function drawSide(c, p, L, dy, walk) {
    var skin = p.skin, skinD = shift(skin, -0.12);
    var hair = p.hairColor, hairD = shift(hair, -0.22), hairL = shift(hair, 0.20);
    var hwMax = L.halfW * 0.74;            /* 侧面比正面窄，脸才显得大 */
    var ccx = CX + 2;                      /* 颅骨中心后移 */
    var y, t, hw, hwr;

    /* 1. 后发：先铺在最后面，垂到肩下 */
    var bottom = sideHairBottom(p, L);
    for (y = L.headTop - 1 + dy; y <= bottom + dy; y++) {
      if (y <= L.headBot + dy) {
        t = (y - dy - L.headTop) / L.headH * 2 - 1;
        hw = headHalf(t, hwMax + 2.6);
      } else {
        var k = (y - dy - L.headBot) / Math.max(1, bottom - L.headBot);
        hw = (hwMax + 2.6) * (1 - k * 0.55);
      }
      if (hw < 1) continue;
      hl(c, ccx - Math.round(hw * 0.42), ccx + Math.round(hw), y, hair);
      px(c, ccx + Math.round(hw), y, hairD);
    }

    /* 2. 腿 + 身体 */
    drawLegs(c, p, L, dy, walk, true);
    drawBody(c, p, L, dy, walk, true);

    /* 3. 脸：先整块皮肤 */
    for (y = L.headTop + dy; y <= L.headBot + dy; y++) {
      t = (y - dy - L.headTop) / L.headH * 2 - 1;
      hw = headHalf(t, hwMax);
      if (hw < 0) continue;
      hl(c, ccx - Math.round(hw), ccx + Math.round(hw), y, skin);
      px(c, ccx + Math.round(hw), y, skinD);
    }

    /* 4. 头发盖上去：上半截全盖，下半截只盖后半 */
    var fringeEnd = L.headTop + L.headH * 0.46 * p.fringeLen;   /* 刘海垂到眼睛上方一点 */
    var hairX = ccx + Math.round(hwMax * 0.24);       /* 发际线：眼睛之后 */
    for (y = L.headTop + dy; y <= L.headBot + dy; y++) {
      t = (y - dy - L.headTop) / L.headH * 2 - 1;
      hw = headHalf(t, hwMax);
      if (hw < 0) continue;
      hwr = Math.round(hw);
      if (y <= Math.round(fringeEnd + dy)) {
        hl(c, ccx - hwr, ccx + hwr, y, hair);        /* 额头以上：全是刘海 */
      } else {
        hl(c, hairX, ccx + hwr, y, hair);            /* 眼睛以下：只盖后脑 */
        px(c, ccx + hwr, y, hairD);
        /* 发际线过渡：前缘压暗一线 */
        px(c, hairX, y, hairD);
      }
    }
    /* 刘海在额前多垂一撮，做出斜下来的发梢 */
    for (var i = 0; i < 4; i++) {
      var fy = Math.round(fringeEnd + dy) + i;
      var tt = (fy - dy - L.headTop) / L.headH * 2 - 1;
      var fhw = Math.round(headHalf(tt, hwMax));
      hl(c, ccx - fhw, ccx - fhw + 3 - i, fy, hair);
    }
    /* 5. 侧发：发际线前一路垂到下巴 */
    for (y = Math.round(fringeEnd + dy); y <= L.headBot + 4 + dy; y++) {
      px(c, hairX, y, hair);
      px(c, hairX - 1, y, hair);
    }
    /* 6. 头顶高光 */
    for (y = L.headTop + 2 + dy; y <= L.headTop + 6 + dy; y++) {
      t = (y - dy - L.headTop) / L.headH * 2 - 1;
      hw = headHalf(t, hwMax);
      hl(c, ccx + Math.round(hw * 0.10), ccx + Math.round(hw * 0.60), y, hairL);
    }

    /* 7. 鼻尖：轮廓外突 1~2 格 */
    var ny = Math.round(L.noseY);
    var nt = (ny - dy - L.headTop) / L.headH * 2 - 1;
    var nx = ccx - Math.round(headHalf(nt, hwMax));
    px(c, nx - 1, ny - 1, skin);
    px(c, nx - 1, ny, skin);
    px(c, nx - 2, ny, skinD);

    /* 8. 一只眼：贴在脸的前半 */
    var ew = Math.max(4, Math.round(L.eyeW * 0.82));
    var eh = Math.max(5, Math.round(L.eyeH * 0.96));
    var ex = nx + 4;
    var ey = Math.round(L.eyeY - L.eyeH / 2);
    drawEye(c, p, ex, ey, ew, eh, false);

    /* 9. 腮红 + 嘴 */
    hl(c, ex - 2, ex + ew, Math.round(L.eyeY + L.eyeH * 0.52), mix(skin, '#f28ba6', 0.45));
    var my2 = Math.round(L.mouthY);
    hl(c, nx + 2, nx + 4, my2, mix(skin, '#b8516a', 0.72));
  }

  /* ---------------- 主入口 ---------------- */
  function draw(opt) {
    opt = opt || {};
    var p = {};
    for (var k in DEFAULTS) p[k] = DEFAULTS[k];
    if (opt.p) for (var j in opt.p) if (opt.p[j] !== undefined && opt.p[j] !== null) p[j] = opt.p[j];

    var L = layout(p);
    var lc = mk(), c = lc.ctx;
    var dir = opt.dir || 'down';
    var dy = opt.dy || 0;
    var walk = opt.walk || null;

    if (dir === 'up') drawFront(c, p, L, dy, walk, true);
    else if (dir === 'left') drawSide(c, p, L, dy, walk);
    else if (dir === 'right') {
      /* 右向：画左向，再整体镜像 */
      var tmp = mk();
      drawSide(tmp.ctx, p, L, dy, walk);
      c.save();
      c.translate(W, 0); c.scale(-1, 1);
      c.drawImage(tmp.canvas, 0, 0);
      c.restore();
    } else drawFront(c, p, L, dy, walk, false);

    /* 描边：按 alpha 邻域跑一遍 —— 换任何颜色都不会破边 */
    outline(c, p.outline, 1);
    return lc.canvas;
  }

  function outline(c, color, passes) {
    var n = passes || 1;
    var cv = c.canvas, w = cv.width, h = cv.height;
    var rgb = hex2rgb(color);
    for (var k = 0; k < n; k++) {
      var img = c.getImageData(0, 0, w, h);
      var d = img.data;
      var src = new Uint8ClampedArray(d);
      function solid(x, y) {
        if (x < 0 || y < 0 || x >= w || y >= h) return false;
        return src[(y * w + x) * 4 + 3] >= 200;
      }
      for (var y = 0; y < h; y++) {
        for (var x = 0; x < w; x++) {
          var i = (y * w + x) * 4;
          if (src[i + 3] >= 200) continue;
          if (solid(x - 1, y) || solid(x + 1, y) || solid(x, y - 1) || solid(x, y + 1)) {
            d[i] = rgb.r; d[i + 1] = rgb.g; d[i + 2] = rgb.b; d[i + 3] = 255;
          }
        }
      }
      c.putImageData(img, 0, 0);
    }
  }

  /* ---------------- 行走帧 ---------------- */
  var WALK = [
    { phase: 0, dy: 0 },
    { phase: 1, dy: -1 },
    { phase: 0, dy: 0 },
    { phase: -1, dy: -1 }
  ];
  var IDLE = [{ phase: 0, dy: 0 }, { phase: 0, dy: 0 }, { phase: 0, dy: 1 }, { phase: 0, dy: 0 }];

  global.DOLL = {
    W: W, H: H, CX: CX,
    DEFAULTS: DEFAULTS,
    FRINGE_NAMES: FRINGE_NAMES,
    HAIR_NAMES: HAIR_NAMES,
    draw: draw,
    WALK: WALK,
    IDLE: IDLE,
    shift: shift, mix: mix
  };
})(typeof window !== 'undefined' ? window : this);
