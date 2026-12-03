/* ============================================================
   白日梦 · 宠物：猫  pet-cat.js
   2026-11-23 新建。照参考图（黑猫）的构造画，不生成图片。

   设计原则与角色一致：
     1) 逻辑画布 33 × 34，1 逻辑像素 = 1 canvas 像素
     2) 造型写成逐行宽度表，靠中心镜像保证左右对称
     3) 描边由 alpha 邻域检测自动生成（1 遍 = 1px，小尺寸够了）
     4) 毛色只给一个基色，深浅由程序派生
     5) 动画帧只给「偏移量」，不为每帧画一套图
     6) 睡觉是另一套姿态（横躺团成球），不是把坐姿的头往下压
   ============================================================ */
(function (global) {
  'use strict';

  var W = 33, H = 34, CX = 16;
  var GROUND = 31;
  var EYE_Y = 12;

  /* 坐姿头：y=7..20，最宽 23（比身体宽，才有猫的呆萌感） */
  var HEAD_Y0 = 7;
  var HEAD_HW = [3, 5, 7, 9, 10, 11, 11, 11, 11, 11, 10, 9, 8, 6];
  var HEAD_Y1 = HEAD_Y0 + HEAD_HW.length - 1;

  /* 身体：y=19..29，肩膀收、底部收圆 */
  var BODY_Y0 = 19;
  var BODY_HW = [7, 8, 9, 9, 9, 9, 9, 8, 7, 6, 4];
  var BODY_Y1 = BODY_Y0 + BODY_HW.length - 1;

  /* 睡姿：身体横躺的椭圆 + 头枕在左侧 */
  var SLEEP_BODY = [6, 8, 9, 10, 10, 10, 10, 9, 7];    /* y=22..30 */
  var SLEEP_BODY_Y = 22;
  var SLEEP_HEAD = [2, 4, 6, 7, 8, 8, 8, 8, 7, 6, 4];  /* y=17..27 */
  var SLEEP_HEAD_Y = 17;
  var SLEEP_HX = -4;                                   /* 头中心相对中线左移 */

  /* 毛色预设：body 主毛 / belly 肚皮·嘴套·爪 / shade 耳朵·尾尖·四肢 / 五官色 */
  var VARIANTS = {
    black:  { name: '黑猫',  body: '#3b3a45', belly: '#585765', shade: '#26252e', eye: '#e8bb58', nose: '#e59ab0', cheek: '#8e5a72' },
    white:  { name: '白猫',  body: '#f2ece2', belly: '#fdfaf4', shade: '#d8d0c2', eye: '#e0b658', nose: '#f0a8b8', cheek: '#f5bcc8' },
    orange: { name: '橘猫',  body: '#dd8f4e', belly: '#f2c69a', shade: '#bd6f34', eye: '#f0d070', nose: '#e58ea0', cheek: '#e8b08c' },
    gray:   { name: '蓝灰猫', body: '#8b8fa2', belly: '#b4b8c8', shade: '#6d7182', eye: '#e8c058', nose: '#d79aad', cheek: '#a88d9c' },
    cream:  { name: '奶油猫', body: '#e6d2b4', belly: '#f7ecd9', shade: '#c8b090', eye: '#d9a850', nose: '#e09aab', cheek: '#eec3ba' },
    siamese:{ name: '暹罗猫', body: '#e8dccb', belly: '#f6efe3', shade: '#4a3a34', eye: '#7fb2d8', nose: '#d79aad', cheek: '#e3bcbd' }
  };

  function mk() {
    var cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    var ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = false;
    return { canvas: cv, ctx: ctx };
  }
  function px(ctx, x, y, c) {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    ctx.fillStyle = c; ctx.fillRect(x, y, 1, 1);
  }
  function hline(ctx, x1, x2, y, c) {
    x1 = Math.round(x1); x2 = Math.round(x2); y = Math.round(y);
    if (x2 < x1) { var t = x1; x1 = x2; x2 = t; }
    var a = Math.max(0, x1), b = Math.min(W - 1, x2);
    if (b < a || y < 0 || y >= H) return;
    ctx.fillStyle = c; ctx.fillRect(a, y, b - a + 1, 1);
  }
  function rect(ctx, x, y, w, hh, c) {
    ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(hh));
  }

  /* ---------------- 部件 ---------------- */

  function shadow(ctx) {
    hline(ctx, CX - 11, CX + 11, GROUND, 'rgba(70,50,60,.13)');
    hline(ctx, CX - 8, CX + 8, GROUND + 1, 'rgba(70,50,60,.08)');
  }

  /* 尾巴：沿路径逐格铺 2×2，相邻格重叠 → 连续的一条 */
  function tailPath(ctx, v, pts) {
    for (var i = 0; i < pts.length - 1; i++) {
      var a = pts[i], b = pts[i + 1];
      var steps = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) || 1;
      for (var k = 0; k <= steps; k++) {
        var x = Math.round(a[0] + (b[0] - a[0]) * k / steps);
        var y = Math.round(a[1] + (b[1] - a[1]) * k / steps);
        rect(ctx, x, y, 2, 2, v.body);
      }
    }
    var tp = pts[pts.length - 1];
    rect(ctx, tp[0], tp[1], 2, 2, v.shade);
  }

  function tail(ctx, v, st) {
    var tp = st.tail || 0;
    tailPath(ctx, v, [
      [CX + 8, BODY_Y1 - 2],
      [CX + 11, BODY_Y1 - 4],
      [CX + 13, BODY_Y1 - 7],
      [CX + 14, BODY_Y1 - 10],
      [CX + 14 + tp, BODY_Y1 - 13]
    ]);
  }

  function body(ctx, v, st) {
    var dy = (st.bodyDy || 0);
    var i, y, hw;
    for (i = 0; i < BODY_HW.length; i++) {
      y = BODY_Y0 + i + dy;
      hw = BODY_HW[i];
      hline(ctx, CX - hw, CX + hw, y, v.body);
      px(ctx, CX - hw, y, v.shade);
      px(ctx, CX + hw, y, v.shade);
    }
    /* 肚皮：比主毛亮，靠它把前腿衬出来 */
    var belly = [[21, 4], [22, 5], [23, 5], [24, 5], [25, 5], [26, 4], [27, 3]];
    for (i = 0; i < belly.length; i++) {
      hline(ctx, CX - belly[i][1], CX + belly[i][1], belly[i][0] + dy, v.belly);
    }
  }

  /* 前腿：只画下面一小段，短腿 + 浅色爪子 */
  function legs(ctx, v, st, dy) {
    var lp = st.leg || 0;
    var liftL = lp > 0 ? 1 : 0;
    var liftR = lp < 0 ? 1 : 0;
    var y, i;
    for (i = 0; i < 2; i++) {
      var sgn = i === 0 ? -1 : 1;
      var lift = i === 0 ? liftL : liftR;
      var xA = CX + sgn * 2, xB = CX + sgn * 5;
      var lo = Math.min(xA, xB), hi = Math.max(xA, xB);
      for (y = 25 + dy; y <= 27 + dy - lift; y++) {
        hline(ctx, lo, hi, y, v.body);
        px(ctx, xA, y, v.shade);
      }
      var py = 28 + dy - lift;
      hline(ctx, lo - 1, hi + 1, py, v.belly);
      hline(ctx, lo - 1, hi + 1, py + 1, v.belly);
    }
  }

  function ears(ctx, v, st, hy) {
    var tw = (st.ear || 0);
    for (var s = -1; s <= 1; s += 2) {
      (function (s) {
        function X(d) { return CX + s * (d + tw); }
        function row(y, d1, d2, c) {
          var a = X(d1), b = X(d2);
          hline(ctx, Math.min(a, b), Math.max(a, b), y + hy, c);
        }
        row(3, 9, 9, v.body);
        row(4, 9, 8, v.body);
        row(5, 10, 8, v.body);
        row(6, 10, 7, v.body);
        row(7, 11, 7, v.body);
        /* 内耳 */
        row(5, 9, 9, v.nose);
        row(6, 9, 8, v.nose);
        row(7, 10, 9, v.nose);
      })(s);
    }
  }

  function head(ctx, v, st) {
    var hy = (st.headDy || 0);
    var i, y, hw;
    for (i = 0; i < HEAD_HW.length; i++) {
      y = HEAD_Y0 + i + hy;
      hw = HEAD_HW[i];
      hline(ctx, CX - hw, CX + hw, y, v.body);
      px(ctx, CX - hw, y, v.shade);
      px(ctx, CX + hw, y, v.shade);
    }
    /* 暹罗：脸中间一块深色面罩 */
    if (v.name === '暹罗猫') {
      var mask = [[13, 6], [14, 7], [15, 7], [16, 6], [17, 6], [18, 5]];
      for (i = 0; i < mask.length; i++) hline(ctx, CX - mask[i][1], CX + mask[i][1], mask[i][0] + hy, v.shade);
    }
    /* 嘴套：浅色 */
    var muz = [[15, 4], [16, 5], [17, 5], [18, 4], [19, 3]];
    for (i = 0; i < muz.length; i++) hline(ctx, CX - muz[i][1], CX + muz[i][1], muz[i][0] + hy, v.belly);
    return hy;
  }

  function face(ctx, v, st, hy) {
    var ey = EYE_Y + hy;
    var gold = PXC.ramp(v.eye);
    var dk = PXC.shift(v.eye, -0.55);

    function eyeAt(x0) {
      if (st.happy) {
        px(ctx, x0, ey + 3, gold.main); px(ctx, x0 + 1, ey + 2, gold.main); px(ctx, x0 + 2, ey + 3, gold.main);
        px(ctx, x0, ey + 4, gold.dark); px(ctx, x0 + 2, ey + 4, gold.dark);
        return;
      }
      if (st.blink) {
        px(ctx, x0, ey + 2, dk); px(ctx, x0 + 1, ey + 3, dk); px(ctx, x0 + 2, ey + 2, dk);
        return;
      }
      hline(ctx, x0, x0 + 2, ey + 1, dk);
      hline(ctx, x0, x0 + 2, ey + 2, gold.main);
      hline(ctx, x0, x0 + 2, ey + 3, gold.main);
      hline(ctx, x0, x0 + 2, ey + 4, gold.dark);
      px(ctx, x0, ey + 2, '#ffffff');
    }

    eyeAt(CX - 8);
    eyeAt(CX + 6);

    /* 腮红 */
    px(ctx, CX - 9, ey + 4, v.cheek);
    px(ctx, CX + 9, ey + 4, v.cheek);
    px(ctx, CX - 9, ey + 5, PXC.shift(v.cheek, -0.12));
    px(ctx, CX + 9, ey + 5, PXC.shift(v.cheek, -0.12));

    /* 鼻子：粉三角 */
    hline(ctx, CX - 1, CX + 1, ey + 4, v.nose);
    px(ctx, CX, ey + 5, PXC.shift(v.nose, -0.3));

    /* 嘴 */
    if (st.mouth === 'open') {
      rect(ctx, CX - 1, ey + 5, 3, 2, PXC.shift(v.nose, -0.6));
    } else {
      var mc = PXC.shift(v.nose, -0.45);
      px(ctx, CX - 1, ey + 6, mc); px(ctx, CX - 2, ey + 6, mc);
      px(ctx, CX + 1, ey + 6, mc); px(ctx, CX + 2, ey + 6, mc);
    }

    /* 胡须：两侧各三点 */
    var wh = PXC.shift(v.belly, -0.05);
    px(ctx, CX - 7, ey + 5, wh); px(ctx, CX - 9, ey + 4, wh); px(ctx, CX - 10, ey + 6, wh);
    px(ctx, CX + 7, ey + 5, wh); px(ctx, CX + 9, ey + 4, wh); px(ctx, CX + 10, ey + 6, wh);
  }

  /* 舔爪：把一只前爪抬到脸颊旁（爪子自带深色边，否则和嘴套同色糊在一起） */
  function lickPaw(ctx, v, hy) {
    var i, y;
    /* 前臂：贴着身体左缘竖起来 */
    for (y = 26 + hy; y <= 29 + hy; y++) {
      hline(ctx, CX - 8, CX - 6, y, v.body);
      px(ctx, CX - 6, y, v.shade);
    }
    /* 爪子：深色底一圈 + 浅色内芯 + 一点高光 */
    var x0 = CX - 9, y0 = 22 + hy;
    rect(ctx, x0, y0, 5, 5, v.shade);
    rect(ctx, x0 + 1, y0 + 1, 3, 3, v.belly);
    px(ctx, x0 + 1, y0 + 1, '#ffffff');
    /* 舌尖 */
    px(ctx, CX - 3, 26 + hy, v.nose);
  }

  /* 饭盆 */
  function bowl(ctx, st) {
    var y = 28 + (st.bodyDy || 0);
    hline(ctx, CX - 4, CX + 4, y, '#8f8574');
    hline(ctx, CX - 5, CX + 5, y + 1, '#e8e1d2');
    hline(ctx, CX - 4, CX + 4, y + 2, '#b9ae9c');
    px(ctx, CX - 3, y - 1, '#a8743a'); px(ctx, CX - 1, y - 1, '#bd8443');
    px(ctx, CX + 1, y - 1, '#a8743a'); px(ctx, CX + 3, y - 1, '#bd8443');
  }

  function zzz(ctx, n) {
    var zs = [[CX + 9, 6], [CX + 11, 3], [CX + 13, 0]];
    for (var i = 0; i < Math.min(n, 3); i++) {
      var x = zs[i][0], y = zs[i][1];
      hline(ctx, x, x + 2, y, '#8d7ba8');
      px(ctx, x + 1, y + 1, '#8d7ba8');
      hline(ctx, x, x + 2, y + 2, '#8d7ba8');
    }
  }

  function heart(ctx, x, y, c) {
    px(ctx, x, y, c); px(ctx, x + 2, y, c);
    px(ctx, x, y + 1, c); px(ctx, x + 1, y + 1, c); px(ctx, x + 2, y + 1, c);
    px(ctx, x + 1, y + 2, c);
  }

  /* ---------------- 睡姿（另一套姿态） ---------------- */

  function sleepPose(ctx, v, st) {
    var i, y, hw;

    /* 身体：横躺的椭圆 */
    for (i = 0; i < SLEEP_BODY.length; i++) {
      y = SLEEP_BODY_Y + i;
      hw = SLEEP_BODY[i];
      hline(ctx, CX - hw + 2, CX + hw + 2, y, v.body);
      px(ctx, CX - hw + 2, y, v.shade);
      px(ctx, CX + hw + 2, y, v.shade);
    }

    /* 尾巴：从身后绕到身前抱住身子 */
    tailPath(ctx, v, [
      [CX + 11, 27], [CX + 13, 29], [CX + 8, 30], [CX + 1, 30]
    ]);

    /* 头：枕在左侧 */
    var hx = CX + SLEEP_HX;
    for (i = 0; i < SLEEP_HEAD.length; i++) {
      y = SLEEP_HEAD_Y + i;
      hw = SLEEP_HEAD[i];
      hline(ctx, hx - hw, hx + hw, y, v.body);
      px(ctx, hx - hw, y, v.shade);
      px(ctx, hx + hw, y, v.shade);
    }

    /* 耳朵：两只都落在头顶上，别有一只跑到身体上 */
    for (var s = -1; s <= 1; s += 2) {
      var ex = hx + s * 4;
      px(ctx, ex, 14, v.body);
      hline(ctx, ex - 1, ex + 1, 15, v.body);
      hline(ctx, ex - 1, ex + 1, 16, v.body);
      px(ctx, ex, 15, v.nose);
    }

    /* 嘴套：窄一点，只占下半张脸 */
    hline(ctx, hx - 4, hx + 4, 24, v.belly);
    hline(ctx, hx - 3, hx + 3, 25, v.belly);
    /* 闭眼：两道向下弯的弧，画在嘴套上方 */
    px(ctx, hx - 6, 20, v.shade); px(ctx, hx - 5, 21, v.shade); px(ctx, hx - 4, 20, v.shade);
    px(ctx, hx + 2, 20, v.shade); px(ctx, hx + 3, 21, v.shade); px(ctx, hx + 4, 20, v.shade);
    /* 鼻子 + 腮红 */
    hline(ctx, hx - 1, hx + 1, 22, v.nose);
    px(ctx, hx - 6, 22, v.cheek);
    px(ctx, hx + 6, 22, v.cheek);
  }

  /* ---------------- 主绘制 ---------------- */

  function draw(opt) {
    opt = opt || {};
    var v = VARIANTS[opt.variant] || VARIANTS.black;
    var st = opt.st || {};
    var lc = mk(), ctx = lc.ctx;

    shadow(ctx);

    if (st.sleep) {
      sleepPose(ctx, v, st);
      if (st.zzz) zzz(ctx, st.zzz);
    } else {
      tail(ctx, v, st);
      body(ctx, v, st);
      legs(ctx, v, st, st.bodyDy || 0);
      if (st.eat) bowl(ctx, st);
      ears(ctx, v, st, st.headDy || 0);
      var hy = head(ctx, v, st);
      face(ctx, v, st, hy);
      if (st.lick) lickPaw(ctx, v, hy);
      if (st.heart) {
        heart(ctx, CX - 13, 8 + (st.bodyDy || 0), '#e0708e');
        if (st.heart > 1) heart(ctx, CX + 11, 3 + (st.bodyDy || 0), '#e890a6');
      }
    }

    /* 描边：1 遍 = 1px */
    PXC.outline(ctx, opt.outline || '#241b26', 1, 200);
    return lc.canvas;
  }

  /* ---------------- 动画帧数据 ---------------- */
  var ANIMS = {
    idle: {
      fps: 4, name: '待机',
      frames: [
        { bodyDy: 0, tail: 0 },
        { bodyDy: 0, tail: 1 },
        { bodyDy: 1, tail: 2 },
        { bodyDy: 0, tail: 1, blink: 1 }
      ]
    },
    walk: {
      fps: 8, name: '走动',
      frames: [
        { leg: 0, bodyDy: 0, tail: 2 },
        { leg: 1, bodyDy: -1, tail: 1 },
        { leg: 0, bodyDy: 0, tail: 2, blink: 1 },
        { leg: -1, bodyDy: -1, tail: 1 }
      ]
    },
    sleep: {
      fps: 3, name: '睡觉',
      frames: [
        { sleep: 1, zzz: 1 },
        { sleep: 1, zzz: 2 },
        { sleep: 1, zzz: 3 },
        { sleep: 1, zzz: 2 }
      ]
    },
    eat: {
      fps: 5, name: '吃饭',
      frames: [
        { eat: 1, headDy: 2, mouth: 'open' },
        { eat: 1, headDy: 3, mouth: 'open' },
        { eat: 1, headDy: 3, blink: 1 },
        { eat: 1, headDy: 2, mouth: 'open' }
      ]
    },
    happy: {
      fps: 6, name: '被摸',
      frames: [
        { happy: 1, bodyDy: 0, heart: 1, tail: 1 },
        { happy: 1, bodyDy: -1, heart: 2, tail: 2 },
        { happy: 1, bodyDy: 0, heart: 2, tail: 1 },
        { happy: 1, bodyDy: -1, heart: 1, tail: 2 }
      ]
    },
    clean: {
      fps: 5, name: '舔爪',
      frames: [
        { lick: 1, headDy: 1, blink: 1 },
        { lick: 1, headDy: 2, blink: 1, tail: 1 },
        { lick: 1, headDy: 1, blink: 1, tail: 2 },
        { lick: 1, headDy: 2, blink: 1, tail: 1 }
      ]
    }
  };

  global.CAT = {
    W: W, H: H, CX: CX,
    draw: draw,
    ANIMS: ANIMS,
    VARIANTS: VARIANTS,
    NAMES: Object.keys(VARIANTS).map(function (k) { return [k, VARIANTS[k].name]; })
  };
})(typeof window !== 'undefined' ? window : this);
