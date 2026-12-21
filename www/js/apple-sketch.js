/* 元旦苹果 · 纸笔简笔版（24 颗，按产品的「材质」重做）
   ------------------------------------------------------------
   对照 deploy/www/js/app.js 里 BM_APPLES 的 24 颗材质：
     棱光水晶 / 紫晶之实 / 冰魄 / 星髓黑曜 / 深红富士 / 青玉 / 金箔 / 樱霞 /
     月华银 / 深海珠光 / 极光 / 熔岩晚霞 / 霜糖雪 / 银河 / 花冠 / 蝶翼 /
     日冕 / 月引 / 夜空 / 星子 / 余烬 / 引火 / 冻土 / 春芽
   画风统一为纸上手绘：细线 + 淡彩平涂，无渐变、无投影、无外发光。
   材质差异靠「符号」表达，不靠换颜色：
     水晶＝折角轮廓＋刻面线   冰魄＝冰锥＋裂纹＋气泡   黑曜＝深墨＋金线星座
     青玉＝内絮纹             金箔＝横向亮带           月华＝内嵌弯月
     珠光＝层叠彩带           极光＝S 形光带           熔岩＝发光裂缝
     霜糖＝雪粒＋雪花         银河＝螺旋＋星点         花冠＝顶上一圈小花
     蝶翼＝对称翅纹           日冕＝中心＋放射线       月引＝整颗弯月
     夜空＝深蓝＋缺一颗星     星子＝中心四角星         余烬＝灰烬裂纹
     引火＝小火苗             冻土＝冻裂纹             春芽＝顶上双芽
   API 不变：makeSketchApple(ap, opt) / sketchAppleByKey(key) / SKETCH_APPLES
   ------------------------------------------------------------ */
(function (g) {
  'use strict';

  var CX = 36, CY = 34;
  var UID = 0;

  function n(v, d) { return (v == null ? d : v); }
  function f(v) { return (v * 1).toFixed(2); }

  /* ── 一、轮廓 ───────────────────────────────────────────── */

  /* 圆果：左右对称贝塞尔，参数控制宽、高、顶凹、底尖、左右不对称 */
  function bodyPath(s) {
    var wl = 40 * n(s.wd, 1) * n(s.wdL, 1);
    var wr = 40 * n(s.wd, 1) * n(s.wdR, 1);
    var h  = 40 * n(s.ht, 1);
    var y0 = CY - h / 2, y1 = CY + h / 2;
    var dip = Math.min(n(s.dip, 3.2), 3.2) * 0.78;   /* 凹口深度：封顶后再收一档 */
    var tip = Math.min(n(s.tip, 0.7), 0.70);
    var sy  = 0.46 + 0.16 * (1 - tip);               /* 最宽处的高度位置 */
    var be  = 0.78 + 0.10 * tip;                     /* 底部收拢点 */

    function pt(x, y) { return f(x) + ' ' + f(y); }
    var d = [];
    /* 从凹口左沿出发，绕一整圈回凹口：肩部溜下去，凹口是一段浅 U，不是 V */
    d.push('M' + pt(CX - 0.13 * wl, y0 + 0.020 * h));
    /* 肩窄：先到 0.39 半宽，再向下外扩到最宽处，垂直线不要拉成方肩 */
    d.push('C' + pt(CX - 0.26 * wl, y0 - 0.06 * h) + ' ' + pt(CX - 0.36 * wl, y0 + 0.00 * h) + ' ' + pt(CX - 0.39 * wl, y0 + 0.10 * h));
    d.push('C' + pt(CX - 0.47 * wl, y0 + 0.24 * h) + ' ' + pt(CX - 0.52 * wl, y0 + 0.42 * h) + ' ' + pt(CX - 0.48 * wl, y0 + 0.62 * h));
    d.push('C' + pt(CX - 0.44 * wl, y0 + 0.80 * h) + ' ' + pt(CX - 0.26 * wl, y0 + be * h) + ' ' + pt(CX, y1));
    d.push('C' + pt(CX + 0.26 * wr, y0 + be * h) + ' ' + pt(CX + 0.44 * wr, y0 + 0.80 * h) + ' ' + pt(CX + 0.48 * wr, y0 + 0.62 * h));
    d.push('C' + pt(CX + 0.52 * wr, y0 + 0.42 * h) + ' ' + pt(CX + 0.47 * wr, y0 + 0.24 * h) + ' ' + pt(CX + 0.39 * wr, y0 + 0.10 * h));
    d.push('C' + pt(CX + 0.36 * wr, y0 + 0.00 * h) + ' ' + pt(CX + 0.26 * wr, y0 - 0.06 * h) + ' ' + pt(CX + 0.13 * wr, y0 + 0.020 * h));
    d.push('C' + pt(CX + 0.065 * wr, y0 + dip) + ' ' + pt(CX - 0.065 * wl, y0 + dip) + ' ' + pt(CX - 0.13 * wl, y0 + 0.020 * h));
    d.push('Z');
    return d.join('');
  }

  /* 三种特殊轮廓：直接沿用产品里的路径（200×200 坐标），按包围盒缩放进 72×68 */
  var SHAPE = {
    facet: {
      d: 'M100 58 L84 42 L64 37 L47 55 L37 86 L39 113 L52 141 L71 157 L88 161 '
       + 'L100 157 L112 161 L129 157 L148 141 L161 113 L163 86 L153 55 L136 37 L116 42 Z',
      bb: [37, 163, 37, 161],
      dim: function (s) { return [40 * n(s.wd, 1) * 1.04, 40 * n(s.ht, 1) * 1.04]; }
    },
    shard: {
      d: 'M100 58 C100 48 88 39 73 39 C51 39 38 60 38 90 C38 118 52 142 68 154 '
       + 'L62 174 L83 159 L100 158 L117 159 L138 174 L132 154 '
       + 'C148 142 162 118 162 90 C162 60 149 39 127 39 C112 39 100 48 100 58 Z',
      bb: [38, 162, 39, 174],
      dim: function (s) { return [40 * n(s.wd, 1) * 0.96, 40 * n(s.ht, 1) * 1.06]; }
    },
    lune: {
      d: 'M148 38 C96 48 62 82 62 112 C62 148 96 174 146 170 '
       + 'C118 148 108 128 112 108 C116 84 132 60 148 38 Z',
      bb: [62, 148, 38, 174],
      dim: function () { return [34, 54]; }
    }
  };

  /* 梗：从果沟里出来，朝左右弯 */
  function stemPath(a, topY) {
    var len  = n(a.stem, 11);
    var bend = n(a.bend, 2.5);
    var x0 = CX, y0 = topY + 0.6;
    return 'M' + x0 + ' ' + f(y0) +
           'C' + f(x0 + bend * 0.35) + ' ' + f(y0 - len * 0.36) + ' ' +
                 f(x0 + bend) + ' ' + f(y0 - len * 0.72) + ' ' +
                 f(x0 + bend * 1.15) + ' ' + f(y0 - len);
  }

  var LEAF_D = 'M0 0C3.2-1.5 8.4-3.6 11.6-6.6C10.6-1 6.6 3.4 0 0Z';
  var LEAF_NARROW = 'M0 0C2.6-1.4 6.4-3.4 9.2-7C8.4-2 5.2 3 0 0Z';

  /* ── 二、24 颗数据（key 与产品一致：a01…a24） ───────────── */
  var APPLES = [
    { k:'a01', name:'棱光水晶', mat:'crystal', shape:'facet',
      body:'#E4F1FA', line:'#53799B', hi:'#FFFFFF', leaf:'#BFD6D0', stemCol:'#6E8AA0',
      s:{ wd:1.02, ht:1.00, lean:-2 }, stem:11, bend:3, lf:['r'] },

    { k:'a02', name:'紫晶之实', mat:'amethyst', shape:'facet',
      body:'#E9DBF6', line:'#6E4E96', hi:'#FBF4FF', leaf:'#C0B4D4', stemCol:'#7A6395',
      s:{ wd:0.96, ht:1.04, lean:2 }, stem:12, bend:-4, lf:['l'] },

    { k:'a03', name:'冰魄', mat:'ice', shape:'shard',
      body:'#E7F5FC', line:'#5A87A6', hi:'#FFFFFF', leaf:'#C6DDE6', stemCol:'#7FA6BD',
      s:{ wd:1.00, ht:1.00, lean:0 }, stem:10, bend:2, lf:['r'] },

    { k:'a04', name:'星髓黑曜', mat:'obsidian', shape:'facet',
      body:'#57506B', line:'#332D42', hi:'#EFE9F8', leaf:'#6E6486', stemCol:'#3A3448',
      acc:'#C9A45E',
      s:{ wd:1.04, ht:0.98, lean:3 }, stem:11, bend:-3, lf:['r'] },

    { k:'a05', name:'深红富士', mat:'fruit', shape:'round',
      body:'#E5AEA4', line:'#8C4C42', hi:'#FBEAE6', leaf:'#B9CB9B', stemCol:'#6E5A38',
      s:{ wd:1.02, ht:0.98, dip:2.8, tip:0.60, lean:-1 }, stem:10, bend:2, lf:['r'], dots:11 },

    { k:'a06', name:'青玉', mat:'jade', shape:'round',
      body:'#D8E5C3', line:'#587451', hi:'#EEF6E4', leaf:'#9DC47A', stemCol:'#6B5A35',
      s:{ wd:1.04, ht:0.96, dip:2.6, tip:0.50, lean:2 }, stem:11, bend:4, lf:['r'] },

    { k:'a07', name:'金箔', mat:'metal', shape:'round',
      body:'#EFDCA5', line:'#87682F', hi:'#FFF8DE', leaf:'#C9BC72', stemCol:'#8A6A1E',
      s:{ wd:1.08, ht:0.94, dip:2.4, tip:0.55, lean:-3 }, stem:12, bend:-4, lf:['l'] },

    { k:'a08', name:'樱霞', mat:'pink', shape:'round',
      body:'#F6DAE0', line:'#94566B', hi:'#FFF2F5', leaf:'#BCCB9C', stemCol:'#8A6A46',
      s:{ wd:0.98, ht:1.02, dip:3.4, tip:0.72, lean:3 }, stem:11, bend:3, lf:['r','l'], dots:8 },

    { k:'a09', name:'月华银', mat:'moon', shape:'round',
      body:'#E2E9F2', line:'#566A80', hi:'#FFFFFF', leaf:'#C2D2DF', stemCol:'#7A8A9E',
      s:{ wd:1.00, ht:1.00, dip:3.0, tip:0.62, lean:0 }, stem:10, bend:1, lf:['r'] },

    { k:'a10', name:'深海珠光', mat:'pearl', shape:'round',
      body:'#CFE7EF', line:'#3D6B7E', hi:'#F2FBFD', leaf:'#9BC9CE', stemCol:'#5D8A96',
      s:{ wd:1.06, ht:0.94, dip:2.2, tip:0.48, lean:-2 }, stem:9, bend:2, lf:['r'] },

    { k:'a11', name:'极光', mat:'aurora', shape:'round',
      body:'#CBE8DA', line:'#3E7A70', hi:'#F2FCF7', leaf:'#A8DEC2', stemCol:'#5D8E7C',
      s:{ wd:0.96, ht:1.04, dip:3.6, tip:0.78, lean:4 }, stem:12, bend:5, lf:['r'] },

    { k:'a12', name:'熔岩晚霞', mat:'lava', shape:'round',
      body:'#E9A473', line:'#86421E', hi:'#FFE0BC', leaf:'#C07A45', stemCol:'#6A3A1E',
      acc:'#E2591B',
      s:{ wd:1.08, ht:0.92, dip:2.4, tip:0.60, lean:-4 }, stem:10, bend:-3, lf:['l'] },

    { k:'a13', name:'霜糖雪', mat:'frost', shape:'round',
      body:'#EFF7FB', line:'#7993A4', hi:'#FFFFFF', leaf:'#C6DAE4', stemCol:'#94AEBC',
      s:{ wd:1.02, ht:0.98, dip:2.8, tip:0.55, lean:1 }, stem:9, bend:1, lf:['r'] },

    { k:'a14', name:'银河', mat:'galaxy', shape:'round',
      body:'#4A3E72', line:'#2B2344', hi:'#E8E0FF', leaf:'#7E72AC', stemCol:'#3B3256',
      acc:'#FFFFFF',
      s:{ wd:1.04, ht:1.00, dip:3.2, tip:0.68, lean:-2 }, stem:11, bend:3, lf:['r'] },

    { k:'a15', name:'花冠', mat:'petal', shape:'round',
      body:'#F8EEF4', line:'#8A6E86', hi:'#FFFFFF', leaf:'#B6C98F', stemCol:'#8AA45C',
      s:{ wd:0.98, ht:0.98, dip:3.0, tip:0.58, lean:0 }, stem:11, bend:2, lf:['r'] },

    { k:'a16', name:'蝶翼', mat:'wing', shape:'round',
      body:'#DCEFEA', line:'#4E7D80', hi:'#F4FCFA', leaf:'#A6D8CB', stemCol:'#6B98A0',
      s:{ wd:1.10, ht:0.92, dip:2.2, tip:0.50, lean:2 }, stem:9, bend:1, lf:[] },

    { k:'a17', name:'日冕', mat:'sun', shape:'round',
      body:'#F7DCA6', line:'#9A5A22', hi:'#FFF3D2', leaf:'#D0B06A', stemCol:'#8A5A2A',
      acc:'#E08A2E',
      s:{ wd:1.00, ht:1.00, dip:2.6, tip:0.55, lean:0 }, stem:10, bend:2, lf:['r'] },

    { k:'a18', name:'月引', mat:'lune', shape:'lune', noStem:true,
      body:'#DCE8F4', line:'#6B7F98', hi:'#FFFFFF', leaf:'#C2D2DF', stemCol:'#7A8A9E',
      s:{ lean:0 } },

    { k:'a19', name:'夜空', mat:'night', shape:'round',
      body:'#3E4C7C', line:'#242C4C', hi:'#EAEFFF', leaf:'#7C88B8', stemCol:'#333B60',
      acc:'#FFFFFF',
      s:{ wd:0.96, ht:1.04, dip:3.6, tip:0.76, lean:-3 }, stem:12, bend:-4, lf:['r'] },

    { k:'a20', name:'星子', mat:'starlet', shape:'round', scale:0.62,
      body:'#DCEFFA', line:'#5E8CA8', hi:'#FFFFFF', leaf:'#CBE3F0', stemCol:'#7FA6BD',
      s:{ wd:0.94, ht:0.94, dip:2.8, tip:0.60, lean:0 }, stem:8, bend:1, lf:[] },

    { k:'a21', name:'余烬', mat:'ember', shape:'round',
      body:'#5E4A42', line:'#33261F', hi:'#EAD9CE', leaf:'#7C5638', stemCol:'#3A2A20',
      acc:'#D96A2A',
      s:{ wd:1.04, ht:0.96, dip:2.6, tip:0.58, lean:2 }, stem:9, bend:-2, lf:['r'] },

    { k:'a22', name:'引火', mat:'taper', shape:'round', scale:0.60,
      body:'#FBE9BC', line:'#9A7232', hi:'#FFF8E0', leaf:'#DCC98C', stemCol:'#B08C42',
      acc:'#E88C2A',
      s:{ wd:0.92, ht:0.96, dip:3.0, tip:0.62, lean:0 }, stem:8, bend:1, lf:[] },

    { k:'a23', name:'冻土', mat:'soil', shape:'round',
      body:'#C3B39C', line:'#6B5947', hi:'#EFE6D8', leaf:'#8C7A52', stemCol:'#5A4636',
      s:{ wd:1.06, ht:0.94, dip:2.4, tip:0.52, lean:-2 }, stem:9, bend:1, lf:['r'] },

    { k:'a24', name:'春芽', mat:'sprout', shape:'round', scale:0.68, noStem:true,
      body:'#DFF0CE', line:'#4F7638', hi:'#F3FBEA', leaf:'#8FBE62', stemCol:'#7A9C56',
      s:{ wd:0.94, ht:1.00, dip:4.6, tip:0.72, lean:0 } }
  ];

  function byKey(k) {
    var key = String(k || '');
    if (!/^a\d\d$/.test(key)) key = 'a' + ('0' + key).slice(-2);   /* 兼容旧的 '01' 写法 */
    for (var i = 0; i < APPLES.length; i++) { if (APPLES[i].k === key) return APPLES[i]; }
    return APPLES[0];
  }

  /* ── 三、材质符号（全部画在果身内部） ──────────────────── */

  var DOTS = [[0.33,0.28],[0.52,0.20],[0.69,0.30],[0.44,0.42],[0.63,0.44],[0.27,0.46],
              [0.73,0.55],[0.39,0.60],[0.58,0.64],[0.30,0.69],[0.67,0.73],[0.48,0.79]];

  function deco(a, P, opt) {
    var W = P.W, H = P.H, v0 = P.v0, v1 = P.v1;
    var cx = CX, cy = CY;
    var out = [];
    var mat = a.mat;
    var line = a.line, hi = a.hi, acc = a.acc || a.line;

    /* 内缘暗：左侧压一点，果身才鼓（不是渐变，是一条淡弧） */
    if (mat !== 'crystal' && mat !== 'amethyst' && mat !== 'obsidian' && opt.hi !== false) {
      out.push('<path d="M' + f(cx - 0.62*W) + ' ' + f(v0 + 0.32*2*H) +
               'C' + f(cx - 0.92*W) + ' ' + f(v0 + 0.55*2*H) + ' ' +
                     f(cx - 0.64*W) + ' ' + f(v0 + 0.76*2*H) + ' ' +
                     f(cx - 0.28*W) + ' ' + f(v0 + 0.88*2*H) +
               '" stroke="' + line + '" stroke-width="3" stroke-linecap="round" opacity=".06"/>');
    }

    /* 通用高光：果沟旁一道宽弧 */
    function wideHi() {
      if (opt.hi === false) return;
      out.push('<path d="M' + f(cx + 0.18*W) + ' ' + f(v0 + 0.24*2*H) +
               'C' + f(cx + 0.38*W) + ' ' + f(v0 + 0.42*2*H) + ' ' +
                     f(cx + 0.34*W) + ' ' + f(v0 + 0.62*2*H) + ' ' +
                     f(cx + 0.10*W) + ' ' + f(v0 + 0.78*2*H) +
               '" stroke="' + hi + '" stroke-width="4" stroke-linecap="round" opacity=".58"/>');
    }

    switch (mat) {

    /* 水晶：刻面线 + 浅白面片 */
    case 'crystal':
    case 'amethyst': {
      var isAmy = mat === 'amethyst';
      /* 面片（facet 轮廓内的四块） */
      var faces = [
        [[100,58],[84,42],[64,37],[60,66], isAmy ? '#FBF0FF' : '#FFFFFF', isAmy ? .40 : .34],
        [[82,70],[100,58],[118,70],[100,88], isAmy ? '#FDF8FF' : '#FFFFFF', isAmy ? .42 : .38],
        [[136,37],[153,55],[142,86],[118,70], isAmy ? '#E4CCFA' : '#EAF6FF', isAmy ? .34 : .18],
        [[37,86],[39,113],[58,132],[56,102], isAmy ? '#8A52BE' : '#5A83A8', isAmy ? .12 : .05]
      ];
      for (var i = 0; i < faces.length; i++) {
        var q = faces[i], d = '';
        for (var j = 0; j < 4; j++) {
          var pt = P.map(q[j][0], q[j][1]);
          d += (j === 0 ? 'M' : 'L') + f(pt[0]) + ' ' + f(pt[1]) + ' ';
        }
        out.push('<path d="' + d + 'Z" fill="' + q[4] + '" opacity="' + q[5] + '"/>');
      }
      /* 刻面分割线：中心辐射到折角 */
      var ribs = [
        [[100,58],[100,157]],
        [[64,37],[100,100],[136,37]],
        [[47,55],[100,100],[153,55]],
        [[37,86],[100,100],[163,86]],
        [[52,141],[100,100],[148,141]]
      ];
      var rd = '';
      for (var r = 0; r < ribs.length; r++) {
        for (var t = 0; t < ribs[r].length; t++) {
          var pp = P.map(ribs[r][t][0], ribs[r][t][1]);
          rd += (t === 0 ? 'M' : 'L') + f(pp[0]) + ' ' + f(pp[1]) + ' ';
        }
      }
      out.push('<path d="' + rd + '" stroke="' + line + '" stroke-width="2" fill="none" opacity=".20"/>');
      out.push('<path d="' + rd + '" stroke="#FFFFFF" stroke-width="1" fill="none" opacity="' +
               (isAmy ? .72 : .85) + '"/>');
      if (isAmy) {
        /* 晶体里的发光核心：两层平涂，不用渐变 */
        out.push('<ellipse cx="' + f(cx) + '" cy="' + f(cy - 0.05*2*H) + '" rx="' + f(0.44*W) +
                 '" ry="' + f(0.46*W) + '" fill="#F3E4FF" opacity=".55"/>');
        out.push('<ellipse cx="' + f(cx) + '" cy="' + f(cy - 0.05*2*H) + '" rx="' + f(0.20*W) +
                 '" ry="' + f(0.22*W) + '" fill="#FFFFFF" opacity=".60"/>');
      }
      break;
    }

    /* 冰魄：内部裂纹 + 气泡 */
    case 'ice': {
      out.push('<g stroke="' + line + '" stroke-width="1.3" fill="none" opacity=".38" stroke-linecap="round" stroke-linejoin="round">'
        + '<path d="M' + f(cx - 0.10*W) + ' ' + f(v0 + 0.24*2*H) +
          'L' + f(cx - 0.42*W) + ' ' + f(v0 + 0.52*2*H) +
          'L' + f(cx - 0.16*W) + ' ' + f(v0 + 0.74*2*H) + '"/>'
        + '<path d="M' + f(cx + 0.24*W) + ' ' + f(v0 + 0.30*2*H) +
          'L' + f(cx + 0.44*W) + ' ' + f(v0 + 0.62*2*H) + '"/>'
        + '<path d="M' + f(cx - 0.30*W) + ' ' + f(v0 + 0.62*2*H) +
          'L' + f(cx - 0.52*W) + ' ' + f(v0 + 0.84*2*H) + '"/>'
        + '</g>');
      out.push('<g stroke="' + line + '" fill="none" opacity=".5"><circle cx="' + f(cx + 0.30*W) +
               '" cy="' + f(v0 + 0.50*2*H) + '" r="1.5"/><circle cx="' + f(cx - 0.34*W) + '" cy="' +
               f(v0 + 0.40*2*H) + '" r="1"/></g>');
      wideHi();
      break;
    }

    /* 黑曜：深墨 + 金线星座 + 窄白高光 */
    case 'obsidian': {
      var stars = [[-0.34,0.32],[-0.02,0.20],[0.28,0.34],[0.10,0.48],[-0.20,0.58],
                   [0.36,0.62],[0.02,0.72],[-0.30,0.76]];
      var sd = '', dots = '';
      for (var s1 = 0; s1 < stars.length; s1++) {
        var x1 = cx + stars[s1][0]*W, y1 = v0 + stars[s1][1]*2*H;
        sd += (s1 === 0 ? 'M' : 'L') + f(x1) + ' ' + f(y1) + ' ';
        if (s1 === 2 || s1 === 4) { sd += 'M' + f(x1) + ' ' + f(y1) + ' '; }
        dots += '<circle cx="' + f(x1) + '" cy="' + f(y1) + '" r="' + (s1 === 0 || s1 === 5 ? 1.9 : 1.3) + '"/>';
      }
      out.push('<path d="' + sd + '" stroke="' + acc + '" stroke-width="1.1" fill="none" opacity=".85" stroke-linejoin="round"/>');
      out.push('<g fill="' + acc + '" opacity=".9">' + dots + '</g>');
      out.push('<path d="M' + f(cx - 0.60*W) + ' ' + f(v0 + 0.16*2*H) +
               'L' + f(cx - 0.22*W) + ' ' + f(v0 + 0.34*2*H) +
               'L' + f(cx - 0.30*W) + ' ' + f(v0 + 0.42*2*H) +
               'L' + f(cx - 0.66*W) + ' ' + f(v0 + 0.24*2*H) + 'Z" fill="#FFFFFF" opacity=".40"/>');
      break;
    }

    /* 果皮：果点 + 高光 */
    case 'fruit':
    case 'pink': {
      var nd = n(a.dots, 10);
      var gd = '';
      for (var k1 = 0; k1 < nd && k1 < DOTS.length; k1++) {
        var gx = cx - 0.86*W + DOTS[k1][0] * 1.72*W;
        var gy = v0 + DOTS[k1][1] * 2*H;
        gd += '<circle cx="' + f(gx) + '" cy="' + f(gy) + '" r="' + (k1 % 3 === 0 ? 1.3 : 0.95) + '"/>';
      }
      out.push('<g fill="' + line + '" opacity=".36">' + gd + '</g>');
      wideHi();
      break;
    }

    /* 玉：内透光 + 絮状流纹 */
    case 'jade': {
      out.push('<ellipse cx="' + f(cx) + '" cy="' + f(cy) + '" rx="' + f(0.72*W) + '" ry="' +
               f(0.64*H*2) + '" fill="#EAFBD2" opacity=".20"/>');
      out.push('<ellipse cx="' + f(cx - 0.04*W) + '" cy="' + f(cy) + '" rx="' + f(0.38*W) + '" ry="' +
               f(0.34*H*2) + '" fill="#F7FFE8" opacity=".26"/>');
      out.push('<g stroke="#FFFFFF" fill="none" opacity=".42" stroke-width="2.2" stroke-linecap="round">'
        + '<path d="M' + f(cx - 0.74*W) + ' ' + f(v0 + 0.40*2*H) +
          'Q' + f(cx - 0.24*W) + ' ' + f(v0 + 0.26*2*H) + ' ' + f(cx - 0.06*W) + ' ' + f(v0 + 0.50*2*H) +
          'Q' + f(cx + 0.10*W) + ' ' + f(v0 + 0.70*2*H) + ' ' + f(cx + 0.70*W) + ' ' + f(v0 + 0.56*2*H) + '"/>'
        + '<path d="M' + f(cx - 0.56*W) + ' ' + f(v0 + 0.72*2*H) +
          'Q' + f(cx - 0.14*W) + ' ' + f(v0 + 0.62*2*H) + ' ' + f(cx + 0.20*W) + ' ' + f(v0 + 0.78*2*H) + '"/>'
        + '<path d="M' + f(cx - 0.34*W) + ' ' + f(v0 + 0.22*2*H) +
          'Q' + f(cx - 0.06*W) + ' ' + f(v0 + 0.32*2*H) + ' ' + f(cx + 0.24*W) + ' ' + f(v0 + 0.22*2*H) + '"/>'
        + '</g>');
      out.push('<g fill="#FFFFFF" opacity=".16"><circle cx="' + f(cx - 0.36*W) + '" cy="' +
               f(v0 + 0.34*2*H) + '" r="2.6"/><circle cx="' + f(cx + 0.34*W) + '" cy="' +
               f(v0 + 0.66*2*H) + '" r="3"/></g>');
      break;
    }

    /* 金箔：横向亮带 + 硬高光 */
    case 'metal': {
      out.push('<g stroke="' + hi + '" fill="none" opacity=".55">'
        + '<path d="M' + f(cx - 0.98*W) + ' ' + f(v0 + 0.34*2*H) +
          'Q' + f(cx) + ' ' + f(v0 + 0.28*2*H) + ' ' + f(cx + 0.98*W) + ' ' + f(v0 + 0.34*2*H) + '" stroke-width="4.4"/>'
        + '<path d="M' + f(cx - 0.96*W) + ' ' + f(v0 + 0.56*2*H) +
          'Q' + f(cx) + ' ' + f(v0 + 0.51*2*H) + ' ' + f(cx + 0.96*W) + ' ' + f(v0 + 0.56*2*H) + '" stroke-width="2.6"/>'
        + '</g>');
      out.push('<path d="M' + f(cx - 0.94*W) + ' ' + f(v0 + 0.78*2*H) +
               'Q' + f(cx) + ' ' + f(v0 + 0.73*2*H) + ' ' + f(cx + 0.94*W) + ' ' + f(v0 + 0.78*2*H) +
               '" stroke="' + line + '" stroke-width="3.4" fill="none" opacity=".20"/>');
      out.push('<path d="M' + f(cx - 0.46*W) + ' ' + f(v0 + 0.26*2*H) +
               'L' + f(cx - 0.10*W) + ' ' + f(v0 + 0.32*2*H) +
               '" stroke="#FFFFFF" stroke-width="3" stroke-linecap="round" opacity=".78"/>');
      break;
    }

    /* 月华：果身里嵌一弯月 */
    case 'moon': {
      var mx = cx + 0.02*W, my = cy - 0.04*H*2, R = 0.62*W;
      out.push('<path d="M' + f(mx - 0.30*R) + ' ' + f(my - 0.92*R) +
               'A' + f(R) + ' ' + f(R) + ' 0 1 1 ' + f(mx + 0.92*R) + ' ' + f(my + 0.38*R) +
               'A' + f(R * 1.42) + ' ' + f(R * 1.42) + ' 0 1 0 ' + f(mx - 0.30*R) + ' ' + f(my - 0.92*R) +
               'Z" fill="#C6D6E6" opacity=".78" stroke="' + line + '" stroke-width="1.1" stroke-opacity=".65"/>');
      out.push('<path d="M' + f(mx - 0.10*R) + ' ' + f(my - 0.66*R) +
               'A' + f(R * 0.86) + ' ' + f(R * 0.86) + ' 0 1 1 ' + f(mx + 0.62*R) + ' ' + f(my + 0.30*R) +
               '" stroke="#FFFFFF" stroke-width="2.2" fill="none" opacity=".75"/>');
      wideHi();
      break;
    }

    /* 珠光：层叠彩带 */
    case 'pearl': {
      var bands = [['#8FCFE0', 0.30, 3.4], ['#C39FC8', 0.48, 3.0], ['#9FAEDC', 0.66, 2.8]];
      for (var b1 = 0; b1 < bands.length; b1++) {
        var bd = bands[b1];
        out.push('<path d="M' + f(cx - 0.96*W) + ' ' + f(v0 + bd[1]*2*H) +
                 'Q' + f(cx) + ' ' + f(v0 + (bd[1] - 0.06)*2*H) + ' ' + f(cx + 0.96*W) + ' ' + f(v0 + bd[1]*2*H) +
                 '" stroke="' + bd[0] + '" stroke-width="' + bd[2] + '" fill="none" opacity=".78" stroke-linecap="round"/>');
      }
      wideHi();
      break;
    }

    /* 极光：两条 S 形光带 */
    case 'aurora': {
      out.push('<path d="M' + f(cx - 0.86*W) + ' ' + f(v0 + 0.44*2*H) +
               'C' + f(cx - 0.30*W) + ' ' + f(v0 + 0.16*2*H) + ' ' +
                     f(cx + 0.06*W) + ' ' + f(v0 + 0.62*2*H) + ' ' +
                     f(cx + 0.86*W) + ' ' + f(v0 + 0.40*2*H) +
               '" stroke="#A8EBC8" stroke-width="4.2" fill="none" opacity=".62" stroke-linecap="round"/>');
      out.push('<path d="M' + f(cx - 0.84*W) + ' ' + f(v0 + 0.62*2*H) +
               'C' + f(cx - 0.28*W) + ' ' + f(v0 + 0.36*2*H) + ' ' +
                     f(cx + 0.04*W) + ' ' + f(v0 + 0.80*2*H) + ' ' +
                     f(cx + 0.84*W) + ' ' + f(v0 + 0.58*2*H) +
               '" stroke="#C6B4E8" stroke-width="3" fill="none" opacity=".52" stroke-linecap="round"/>');
      out.push('<path d="M' + f(cx - 0.80*W) + ' ' + f(v0 + 0.52*2*H) +
               'C' + f(cx - 0.26*W) + ' ' + f(v0 + 0.26*2*H) + ' ' +
                     f(cx + 0.06*W) + ' ' + f(v0 + 0.70*2*H) + ' ' +
                     f(cx + 0.80*W) + ' ' + f(v0 + 0.48*2*H) +
               '" stroke="#FFFFFF" stroke-width="1.1" fill="none" opacity=".6" stroke-linecap="round"/>');
      break;
    }

    /* 熔岩：发光裂缝 */
    case 'lava': {
      var cr = 'M' + f(cx - 0.16*W) + ' ' + f(v0 + 0.12*2*H) +
               'L' + f(cx + 0.12*W) + ' ' + f(v0 + 0.38*2*H) +
               'L' + f(cx - 0.24*W) + ' ' + f(v0 + 0.62*2*H) +
               'L' + f(cx + 0.02*W) + ' ' + f(v0 + 0.88*2*H);
      var br = 'M' + f(cx + 0.12*W) + ' ' + f(v0 + 0.38*2*H) +
               'L' + f(cx + 0.52*W) + ' ' + f(v0 + 0.30*2*H);
      var br2 = 'M' + f(cx - 0.24*W) + ' ' + f(v0 + 0.62*2*H) +
                'L' + f(cx - 0.60*W) + ' ' + f(v0 + 0.70*2*H);
      out.push('<g fill="none" stroke-linecap="round" stroke-linejoin="round">'
        + '<path d="' + cr + '" stroke="#FFD9A8" stroke-width="5.6" opacity=".70"/>'
        + '<path d="' + br + '" stroke="#FFD9A8" stroke-width="4" opacity=".60"/>'
        + '<path d="' + br2 + '" stroke="#FFD9A8" stroke-width="4" opacity=".60"/>'
        + '<path d="' + cr + '" stroke="' + acc + '" stroke-width="2.6" opacity=".85"/>'
        + '<path d="' + br + '" stroke="' + acc + '" stroke-width="2" opacity=".80"/>'
        + '<path d="' + br2 + '" stroke="' + acc + '" stroke-width="2" opacity=".80"/>'
        + '<path d="' + cr + '" stroke="#8A3A10" stroke-width=".9" opacity=".45"/>'
        + '</g>');
      out.push('<g fill="#FFE0B4" opacity=".85"><circle cx="' + f(cx - 0.48*W) + '" cy="' +
               f(v0 + 0.30*2*H) + '" r="1.6"/><circle cx="' + f(cx + 0.44*W) + '" cy="' +
               f(v0 + 0.78*2*H) + '" r="1.2"/></g>');
      break;
    }

    /* 霜糖：雪粒 + 一朵雪花 */
    case 'frost': {
      var sn = '', sp = [[0.22,0.26],[0.44,0.20],[0.66,0.26],[0.30,0.38],[0.56,0.36],
                         [0.76,0.42],[0.20,0.52],[0.42,0.50],[0.64,0.52],[0.34,0.62],
                         [0.58,0.64],[0.78,0.60],[0.26,0.72],[0.48,0.74],[0.68,0.76],[0.40,0.84]];
      for (var s2 = 0; s2 < sp.length; s2++) {
        sn += '<circle cx="' + f(cx - 0.86*W + sp[s2][0]*1.72*W) + '" cy="' + f(v0 + sp[s2][1]*2*H) +
              '" r="' + (s2 % 4 === 0 ? 1.3 : 0.8) + '"/>';
      }
      out.push('<g fill="#FFFFFF" opacity=".85">' + sn + '</g>');
      /* 六角雪花 */
      var fx = cx - 0.34*W, fy = v0 + 0.36*2*H, fr = 0.30*W, fl = '';
      for (var a2 = 0; a2 < 6; a2++) {
        var ang = a2 * Math.PI / 3;
        fl += '<path d="M' + f(fx) + ' ' + f(fy) + 'L' + f(fx + Math.cos(ang)*fr) + ' ' +
              f(fy + Math.sin(ang)*fr) + '"/>';
      }
      out.push('<g stroke="' + line + '" stroke-width="1" fill="none" opacity=".5" stroke-linecap="round">' + fl + '</g>');
      break;
    }

    /* 银河：螺旋 + 星点 */
    case 'galaxy': {
      out.push('<g fill="none" stroke-linecap="round">'
        + '<path d="M' + f(cx - 0.70*W) + ' ' + f(v0 + 0.52*2*H) +
          'C' + f(cx - 0.34*W) + ' ' + f(v0 + 0.20*2*H) + ' ' +
                f(cx + 0.46*W) + ' ' + f(v0 + 0.26*2*H) + ' ' +
                f(cx + 0.34*W) + ' ' + f(v0 + 0.60*2*H) +
          'C' + f(cx + 0.24*W) + ' ' + f(v0 + 0.84*2*H) + ' ' +
                f(cx - 0.18*W) + ' ' + f(v0 + 0.82*2*H) + ' ' +
                f(cx - 0.22*W) + ' ' + f(v0 + 0.62*2*H) + '" stroke="#C9BCF2" stroke-width="3.4" opacity=".55"/>'
        + '<path d="M' + f(cx - 0.62*W) + ' ' + f(v0 + 0.56*2*H) +
          'C' + f(cx - 0.28*W) + ' ' + f(v0 + 0.32*2*H) + ' ' +
                f(cx + 0.34*W) + ' ' + f(v0 + 0.36*2*H) + ' ' +
                f(cx + 0.26*W) + ' ' + f(v0 + 0.58*2*H) + '" stroke="#F0E6FA" stroke-width="1.3" opacity=".6"/>'
        + '</g>');
      var gs = '', gp = [[-0.44,0.28],[-0.10,0.22],[0.24,0.30],[0.42,0.48],
                         [-0.30,0.50],[0.02,0.68],[-0.14,0.80],[0.10,0.40]];
      for (var s3 = 0; s3 < gp.length; s3++) {
        gs += '<circle cx="' + f(cx + gp[s3][0]*W) + '" cy="' + f(v0 + gp[s3][1]*2*H) +
              '" r="' + (s3 === 2 ? 1.9 : 1.1) + '"/>';
      }
      out.push('<g fill="#FFFFFF" opacity=".92">' + gs + '</g>');
      break;
    }

    /* 花冠：顶上一圈小花 */
    case 'petal': {
      var px = cx - 0.02*W, py = v0 + 0.26*2*H, prx = 0.30*W;
      var g2 = '<g transform="translate(' + f(px) + ' ' + f(py) + ')">';
      for (var p1 = 0; p1 < 5; p1++) {
        g2 += '<ellipse cx="0" cy="' + f(-prx * 0.62) + '" rx="' + f(prx * 0.42) + '" ry="' + f(prx * 0.62) +
              '" transform="rotate(' + (p1 * 72) + ')" fill="#FBF0F7" stroke="' + line +
              '" stroke-width=".9" stroke-opacity=".55"/>';
      }
      g2 += '<circle cx="0" cy="0" r="' + f(prx * 0.26) + '" fill="#F2D9C6" stroke="' + line +
            '" stroke-width=".8" stroke-opacity=".5"/></g>';
      out.push(g2);
      break;
    }

    /* 蝶翼：对称翅纹 */
    case 'wing': {
      out.push('<path d="M' + f(cx) + ' ' + f(v0 + 0.20*2*H) + 'L' + f(cx) + ' ' + f(v0 + 0.86*2*H) +
               '" stroke="' + line + '" stroke-width="1" opacity=".42"/>');
      var wd1 = '';
      wd1 += '<path d="M' + f(cx) + ' ' + f(v0 + 0.30*2*H) +
             'C' + f(cx - 0.34*W) + ' ' + f(v0 + 0.26*2*H) + ' ' +
                   f(cx - 0.52*W) + ' ' + f(v0 + 0.44*2*H) + ' ' +
                   f(cx - 0.30*W) + ' ' + f(v0 + 0.54*2*H) + '" stroke="' + line +
             '" stroke-width="1.5" fill="none" opacity=".5" stroke-linecap="round"/>';
      wd1 += '<path d="M' + f(cx) + ' ' + f(v0 + 0.56*2*H) +
             'C' + f(cx - 0.30*W) + ' ' + f(v0 + 0.56*2*H) + ' ' +
                   f(cx - 0.44*W) + ' ' + f(v0 + 0.72*2*H) + ' ' +
                   f(cx - 0.24*W) + ' ' + f(v0 + 0.80*2*H) + '" stroke="' + line +
             '" stroke-width="1.3" fill="none" opacity=".42" stroke-linecap="round"/>';
      out.push(wd1);
      out.push('<g transform="translate(' + f(cx*2) + ' 0) scale(-1 1)">' + wd1 + '</g>');
      break;
    }

    /* 日冕：中心 + 放射线 */
    case 'sun': {
      var sx = cx, sy = cy - 0.02*H*2;
      var rays = '';
      for (var a3 = 0; a3 < 12; a3++) {
        var rg = a3 * Math.PI / 6;
        rays += '<path d="M' + f(sx + Math.cos(rg) * 0.30*W) + ' ' + f(sy + Math.sin(rg) * 0.30*W) +
                'L' + f(sx + Math.cos(rg) * 0.62*W) + ' ' + f(sy + Math.sin(rg) * 0.62*W) + '"/>';
      }
      out.push('<g stroke="' + acc + '" stroke-width="1.3" fill="none" opacity=".72" stroke-linecap="round">' + rays + '</g>');
      out.push('<circle cx="' + f(sx) + '" cy="' + f(sy) + '" r="' + f(0.24*W) + '" fill="#FFF3D2" stroke="' +
               acc + '" stroke-width="1" opacity=".95"/>');
      break;
    }

    /* 月引：月亮薄处一道光 */
    case 'lune': {
      out.push('<path d="M' + f(cx - 0.34*W) + ' ' + f(v0 + 0.16*2*H) +
               'C' + f(cx - 0.06*W) + ' ' + f(v0 + 0.34*2*H) + ' ' +
                     f(cx + 0.02*W) + ' ' + f(v0 + 0.44*2*H) + ' ' +
                     f(cx + 0.16*W) + ' ' + f(v0 + 0.52*2*H) +
               '" stroke="#FFFFFF" stroke-width="3.4" fill="none" opacity=".58" stroke-linecap="round"/>');
      break;
    }

    /* 夜空：满星，缺一颗 */
    case 'night': {
      var ns = '', np = [[-0.50,0.24],[-0.18,0.18],[0.16,0.26],[0.44,0.34],
                         [-0.38,0.42],[0.02,0.46],[0.34,0.54],[-0.20,0.62],[0.10,0.74]];
      for (var s4 = 0; s4 < np.length; s4++) {
        ns += '<circle cx="' + f(cx + np[s4][0]*W) + '" cy="' + f(v0 + np[s4][1]*2*H) +
              '" r="' + (s4 === 2 || s4 === 5 ? 1.8 : 1.1) + '"/>';
      }
      out.push('<g fill="' + acc + '" opacity=".92">' + ns + '</g>');
      /* 缺的那一颗：一圈虚位 */
      out.push('<circle cx="' + f(cx + 0.32*W) + '" cy="' + f(v0 + 0.20*2*H) + '" r="2.1" fill="none" stroke="' +
               acc + '" stroke-width=".8" stroke-dasharray="1.4 1.4" opacity=".45"/>');
      break;
    }

    /* 星子：中心一颗四角星 */
    case 'starlet': {
      out.push('<g stroke="' + line + '" stroke-width="1.3" fill="none" opacity=".72" stroke-linecap="round">'
        + '<path d="M' + f(cx - 0.40*W) + ' ' + f(cy) + 'L' + f(cx + 0.40*W) + ' ' + f(cy) + '"/>'
        + '<path d="M' + f(cx) + ' ' + f(cy - 0.40*W*1.1) + 'L' + f(cx) + ' ' + f(cy + 0.40*W*1.1) + '"/>'
        + '</g>');
      out.push('<circle cx="' + f(cx) + '" cy="' + f(cy) + '" r="1.9" fill="' + line + '" opacity=".55"/>');
      out.push('<circle cx="' + f(cx) + '" cy="' + f(cy) + '" r="0.9" fill="#FFFFFF" opacity=".95"/>');
      break;
    }

    /* 余烬：灰壳裂缝里的火 */
    case 'ember': {
      var ec = 'M' + f(cx - 0.40*W) + ' ' + f(v0 + 0.26*2*H) +
               'L' + f(cx - 0.08*W) + ' ' + f(v0 + 0.52*2*H) +
               'L' + f(cx - 0.28*W) + ' ' + f(v0 + 0.80*2*H);
      var ec2 = 'M' + f(cx - 0.08*W) + ' ' + f(v0 + 0.52*2*H) +
                'L' + f(cx + 0.38*W) + ' ' + f(v0 + 0.44*2*H);
      out.push('<g fill="none" stroke-linecap="round" stroke-linejoin="round">'
        + '<path d="' + ec + '" stroke="' + acc + '" stroke-width="3.6" opacity=".45"/>'
        + '<path d="' + ec2 + '" stroke="' + acc + '" stroke-width="2.8" opacity=".40"/>'
        + '<path d="' + ec + '" stroke="#FFB877" stroke-width="1.3" opacity=".95"/>'
        + '<path d="' + ec2 + '" stroke="#FFB877" stroke-width="1.1" opacity=".9"/>'
        + '</g>');
      out.push('<g fill="#FFD2A0" opacity=".8"><circle cx="' + f(cx + 0.12*W) + '" cy="' +
               f(v0 + 0.62*2*H) + '" r="1.3"/><circle cx="' + f(cx - 0.32*W) + '" cy="' +
               f(v0 + 0.42*2*H) + '" r="1"/></g>');
      break;
    }

    /* 引火：心里一小簇火苗 */
    case 'taper': {
      var tx = cx, ty = cy - 0.02*H*2;
      out.push('<path d="M' + f(tx) + ' ' + f(ty - 0.46*W*1.15) +
               'C' + f(tx + 0.26*W) + ' ' + f(ty - 0.06*W) + ' ' +
                     f(tx + 0.18*W) + ' ' + f(ty + 0.34*W) + ' ' + f(tx) + ' ' + f(ty + 0.34*W) +
               'C' + f(tx - 0.18*W) + ' ' + f(ty + 0.34*W) + ' ' +
                     f(tx - 0.26*W) + ' ' + f(ty - 0.06*W) + ' ' + f(tx) + ' ' + f(ty - 0.46*W*1.15) +
               'Z" fill="' + acc + '" opacity=".78"/>');
      out.push('<path d="M' + f(tx) + ' ' + f(ty - 0.16*W) +
               'C' + f(tx + 0.12*W) + ' ' + f(ty + 0.04*W) + ' ' +
                     f(tx + 0.08*W) + ' ' + f(ty + 0.24*W) + ' ' + f(tx) + ' ' + f(ty + 0.24*W) +
               'C' + f(tx - 0.08*W) + ' ' + f(ty + 0.24*W) + ' ' +
                     f(tx - 0.12*W) + ' ' + f(ty + 0.04*W) + ' ' + f(tx) + ' ' + f(ty - 0.16*W) +
               'Z" fill="#FFF0C8" opacity=".92"/>');
      break;
    }

    /* 冻土：冻裂纹 + 石粒 */
    case 'soil': {
      out.push('<g stroke="' + line + '" stroke-width="1.4" fill="none" opacity=".45" stroke-linejoin="round" stroke-linecap="round">'
        + '<path d="M' + f(cx - 0.50*W) + ' ' + f(v0 + 0.18*2*H) +
          'L' + f(cx - 0.14*W) + ' ' + f(v0 + 0.44*2*H) +
          'L' + f(cx - 0.34*W) + ' ' + f(v0 + 0.74*2*H) + '"/>'
        + '<path d="M' + f(cx - 0.14*W) + ' ' + f(v0 + 0.44*2*H) +
          'L' + f(cx + 0.34*W) + ' ' + f(v0 + 0.34*2*H) +
          'L' + f(cx + 0.52*W) + ' ' + f(v0 + 0.60*2*H) + '"/>'
        + '<path d="M' + f(cx + 0.02*W) + ' ' + f(v0 + 0.66*2*H) +
          'L' + f(cx + 0.26*W) + ' ' + f(v0 + 0.82*2*H) + '"/>'
        + '</g>');
      out.push('<g fill="' + line + '" opacity=".22"><circle cx="' + f(cx - 0.36*W) + '" cy="' +
               f(v0 + 0.30*2*H) + '" r="1.6"/><circle cx="' + f(cx + 0.26*W) + '" cy="' +
               f(v0 + 0.52*2*H) + '" r="1.2"/></g>');
      break;
    }

    default: break;
    }

    return out.join('');
  }

  /* 春芽：顶上的两片芽（单独画，因为在果身之外） */
  function sproutLeaf(a, P) {
    var W = P.W, H = P.H, d = '';
    var base = P.v0 - 4.0;
    var s = 0.92;
    d += '<path d="' + LEAF_D + '" transform="translate(' + f(CX - 2.4) + ' ' + f(base + 3) +
         ') rotate(-30) scale(' + (-s) + ' ' + s + ')" fill="' + a.leaf +
         '" stroke="#5F7040" stroke-width="1.05" stroke-linejoin="round"/>';
    d += '<path d="' + LEAF_D + '" transform="translate(' + f(CX + 1.8) + ' ' + f(base + 3) +
         ') rotate(-34) scale(' + s + ' ' + s + ')" fill="' + a.leaf +
         '" stroke="#5F7040" stroke-width="1.05" stroke-linejoin="round"/>';
    return d;
  }

  /* ── 四、渲染 ───────────────────────────────────────────── */
  /* opt: { size, stroke:false, stem:false, hi:false, weight } */
  function make(a, opt) {
    opt = opt || {};
    var size = opt.size || 52;
    var sc = n(a.scale, 1);
    var w = (size * sc).toFixed(2);
    var h = (size * sc * 68 / 72).toFixed(2);
    var sw = opt.weight || 1.25;
    var s = a.s || {};

    var wl = 40 * n(s.wd, 1) * n(s.wdL, 1);
    var hh = 40 * n(s.ht, 1);
    var W = wl / 2, H = hh / 2;
    var v0 = CY - H, v1 = CY + H;
    var dipY = v0 + n(s.dip, 3.2);

    var uid = 'sk' + (++UID);
    var shape = a.shape || 'round';
    var sp, pathD, tf = '', map = function (px, py) { return [px, py]; };

    if (shape === 'round') {
      pathD = bodyPath(s);
    } else {
      var S = SHAPE[shape];
      var dim = S.dim(s);
      var bb = S.bb;
      var kx = dim[0] / (bb[1] - bb[0]);
      var ky = dim[1] / (bb[3] - bb[2]);
      var tx = CX - (bb[0] + bb[1]) / 2 * kx;
      var ty = CY - (bb[2] + bb[3]) / 2 * ky;
      pathD = S.d;
      tf = 'translate(' + f(tx) + ' ' + f(ty) + ') scale(' + f(kx) + ' ' + f(ky) + ')';
      map = function (px, py) { return [tx + px * kx, ty + py * ky]; };
      /* facet / shard 的实际半宽半高，纹理要用 */
      W = dim[0] / 2; H = dim[1] / 2; v0 = CY - H; v1 = CY + H;
      if (shape === 'lune') { W = dim[0] * 0.42; }
    }

    var P = { W: W, H: H, v0: v0, v1: v1, map: map };
    var out = [];

    out.push('<svg viewBox="0 0 72 68" width="' + w + '" height="' + h +
             '" fill="none" aria-hidden="true" style="display:block">');
    out.push('<g transform="rotate(' + n(s.lean, 0) + ' ' + CX + ' ' + CY + ')">');
    out.push('<defs><clipPath id="' + uid + '"><path d="' + pathD + '"' +
             (tf ? ' transform="' + tf + '"' : '') + '/></clipPath></defs>');

    /* 果身 */
    out.push('<path d="' + pathD + '"' + (tf ? ' transform="' + tf + '"' : '') +
             ' fill="' + a.body + '" stroke="' + (opt.stroke === false ? 'none' : a.line) +
             '" stroke-width="' + sw + '" stroke-linejoin="round"/>');

    /* 材质符号（裁剪在果身内） */
    out.push('<g clip-path="url(#' + uid + ')">' + deco(a, P, opt) + '</g>');

    /* 梗 + 叶 */
    if (opt.stem !== false && shape !== 'lune' && !a.noStem) {
      out.push('<path d="' + stemPath({ stem: a.stem, bend: a.bend }, dipY) + '" stroke="' +
               (a.stemCol || '#6E6A46') + '" stroke-width="1.3" stroke-linecap="round"/>');

      var len = n(a.stem, 11), bend = n(a.bend, 2.5);
      var ex = CX + bend * 1.15, ey = dipY + 0.8 - len;
      var lf = a.lf || [];
      for (var j = 0; j < lf.length; j++) {
        var side = lf[j] === 'l' ? -1 : 1;
        var scl = (a.narrow ? 0.86 : 0.92) * (j === 0 ? 1 : 0.74);
        var ang = side > 0 ? (-6 - j * 14) : (6 + j * 14);
        var ly = j === 0 ? 1.4 : (-len * 0.30 + 1.2);
        var lx = j === 0 ? ex : (CX + bend * 0.38);
        out.push('<path d="' + (a.narrow ? LEAF_NARROW : LEAF_D) + '" transform="translate(' +
                 f(lx) + ' ' + f(ey + 1.0 + ly) + ') rotate(' + ang +
                 ') scale(' + f(side < 0 ? -scl : scl) + ' ' + f(scl) + ')" fill="' + a.leaf +
                 '" stroke="#6E6A46" stroke-width="1.05" stroke-linejoin="round"/>');
      }
    }

    /* 春芽：两片芽在果顶 */
    if (a.mat === 'sprout' && opt.stem !== false) out.push(sproutLeaf(a, P));

    out.push('</g></svg>');
    return out.join('');
  }

  g.SKETCH_APPLES = APPLES;
  g.sketchAppleByKey = byKey;
  g.makeSketchApple = make;
})(window);
