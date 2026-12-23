package com.bairimeng.musicfloat;

import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Base64;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewOutlineProvider;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.graphics.PathParser;
import androidx.core.graphics.drawable.RoundedBitmapDrawable;
import androidx.core.graphics.drawable.RoundedBitmapDrawableFactory;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 白日梦「一起听歌」原生悬浮窗插件（20261105，独立插件，与 bm-overlay 模拟通话悬浮窗互不共用）。
 *
 * 把软件内的一起听歌三级悬浮窗（dot → mini → card）浮到系统层（其他应用之上），
 * 完整复刻软件内的布局、功能、图标、控制键：
 *
 *   1号 dot     ：封面圆点（真实图片 / ♪ 占位），点击展开 → mini
 *   2号 mini    ：双头像（我 + TA）+ 歌名 + 艺术家 + 歌词 + 播放/暂停按钮 + 收起按钮
 *   3号 card    ：大卡——双头像 + 一起听标签 + 一起听时长 + 结束按钮 + 封面 + 歌名/艺术家
 *                 + 歌词 + 进度条（可拖动 seek）+ 控制键排（模式/上一首/播放暂停/下一首/列表）
 *                 + 右下角拖拽缩放
 *   任意形态     ：拖动 = 移动位置（跨应用）；双击 = 进入白日梦应用
 *   列表按钮     ：弹「迷你播放列表」（封面+歌名+歌手，约 1/3 长度，半透明小卡片），
 *                 与软件内悬浮窗的迷你列表同款，点某行切歌。
 *
 * 状态同步：JS 端在切歌/播放/暂停/进度变化时调用 update() 推送歌曲状态；原生层负责
 * 显示 + 按钮回传事件（onToggle/onPrev/onNext/onSeek/onMode/onList/onEnd/onEnterApp/onCollapse）。
 *
 * 图标：原生层用 Path 绘制与 icons.js 完全相同的 SVG path（24x24 视窗、stroke 1.8、
 * 圆角端点），绝不用 emoji 替换任何图标/按键。
 *
 * 闪退加固（与 bm-overlay 一致）：全路径 catch Throwable；双击回应用先 moveToFront、
 * 悬浮窗移除延后一帧；图片解码采样压缩防 OOM。
 */
@CapacitorPlugin(name = "BmMusicFloat")
public class BmMusicFloatPlugin extends Plugin {

    private WindowManager windowManager;
    private ViewGroup overlayRoot;
    private WindowManager.LayoutParams layoutParams;
    private boolean viewAttached = false;

    /* 当前形态：0=dot 1=mini 2=card */
    private int form = 0;

    /* 歌曲状态（JS 推送） */
    private String title = "";
    private String artist = "";
    private Bitmap coverBmp = null;
    private String lyric = "";
    /* 20261105：完整歌词行（逐句 {t,text}），原生层本地推进高亮/滚动，复刻软件内滚动歌词 */
    private java.util.List<float[]> lyricTimes = new java.util.ArrayList<float[]>();   // 每句开始秒
    private java.util.List<String> lyricTexts = new java.util.ArrayList<String>();      // 每句文本
    private boolean playing = false;
    private int positionSec = 0;
    /* 20261111 修复「悬浮窗歌词固定慢一句」：
       JS 心跳下发的 position 是整数秒（Math.floor(currentTime)），而双语歌词里
       「英文行」和「中文翻译行」两行时间戳只差 0.4~0.9 秒。用整数比较时小数被吃掉，
       紧邻的下一行永远判成「还没到」→ 高亮固定停在前一句，看起来就像不跟进度。
       这里另存一份精确位置（秒，带小数），只给歌词高亮算下标用；
       进度条、拖动、时间数字仍用上面的整数 positionSec，逻辑不变。 */
    private double positionSecD = 0;
    private int durationSec = 0;
    // 20261106 修复「进度条来回串」：JS 心跳每 500ms 推一次真实 position，原生 tick 每 1000ms
    //   自推 positionSec，两源交替写导致来回跳。这里记录「最近一次收到 JS position 推送的
    //   elapsedRealtime」，tick 自推前检查：若 2.5 秒内收到过 JS 推送，说明 JS 心跳在主导，
    //   原生不自推（避免双源打架）；JS 心跳中断（挂后台/页面销毁）超过 2.5 秒才自推兜底。
    private long lastJsPushElapsed = 0;
    private String playMode = "order";      // once | order | one | shuffle
    private String charName = null;         // null=单人
    private Bitmap charAvatarBmp = null;
    private Bitmap myAvatarBmp = null;
    private String myName = "我";
    private String togetherText = "";
    private boolean together = false;

    /* 悬浮窗主题（跟随软件内「文字深浅」与「背景玻璃/浅底/深底」设置） */
    private String textMode = "dark";     // light | dark
    private String bgMode = "glass";      // glass | light | dark

    /* 播放列表（迷你列表用，JS 推送） */
    private java.util.List<JSObject> miniPlaylist = new java.util.ArrayList<JSObject>();
    private int miniPlayIndex = -1;

    /* 三形态视图引用 */
    private View dotView, miniView;
    private ViewGroup cardView;   // cardHost 是 FrameLayout，需 getChildAt/addView
    private ImageView dotCover;
    private TextView dotPlaceholder;
    private FrameLayout miniAvMine, miniAvTa, cardAvMine, cardAvTa;
    private TextView miniTitle, miniArtist, miniLyric;
    private TextView cardTitle, cardArtist, cardLyric, cardTogetherTime, cardEndBtn;
    private ImageView cardCover;
    private TextView cardCoverPlaceholder;
    private android.widget.ScrollView cardLyricScroll;    // 20261105：可滚动歌词区
    private TextView cardLyricLines;                       // 多行歌词（逐句高亮）
    /* 20261111：初始必须是 -2 而不是 -1。
       -1 是「还没唱到第一句」的合法高亮结果，若拿它当「尚未渲染」的哨兵，
       renderLyricLines 首帧就会判定「同一句」直接返回，歌词永远画不出来。 */
    private int lyricActiveIdx = -2;                       // 当前高亮句下标；-2 = 尚未渲染
    /* 20261119：双语歌词「原文 + 译文」同时间戳，是连续两行 —— 高亮与滚动都以整组为准。
       这两个值记当前高亮的起止行，用来判断「同一句」以便原地返回。 */
    private int lyricActiveStart = -1;
    private int lyricActiveEnd = -1;
    /* 20261223：歌词滚动框最近一次应用「上下半框高留白」时的高度（px），用于高度变化时重算留白 */
    private int lyricViewportH = 0;
    /* 20261111：进度/封面判等缓存。心跳 500ms 一次，重复写同值会白白触发 setText/layout；
       浮窗 View 与 Capacitor WebView 共用主线程，这部分开销会直接拖慢 App 内部界面。 */
    /* 20261111：头像 drawable 判等缓存。每次全量推送都会重新 new 一个
       RoundedBitmapDrawable 并上传纹理，而头像根本没变。
       不能用 setTag —— img 的 tag 已被 findViewWithTag("bm-av-img") 占用。 */
    private final java.util.WeakHashMap<View, Bitmap> avApplied = new java.util.WeakHashMap<>();
    private int lastProgSec = -1;
    private int lastProgDur = -1;
    private float lastProgThumbX = Float.NaN;
    private IconBtn modeBtn, listBtn, ppBtn, prevBtn, nextBtn;
    private IconBtn miniPpBtn, miniCollapseBtn, cardCollapseBtn;
    /* 20261206（玩家要求「原生三级悬浮窗和软件内一模一样」）：
       头部星标、卡片本体与正文行 —— 软件内 .bm-float-card 的结构是
       头像组(我·★·TA) + Aa/收起 → 一起听歌+时长+结束 → 封面48+歌名 → 歌词 → 进度 → 5 键。
       原生此前缺星标、封面做成 150 居中大图，所以看着是另一套卡。
       20261206 玩家定案：原生窗不要 Aa（那个键和小浮窗一律不出现），就按默认样式显示。 */
    /* 20261206（玩家定案）：原生悬浮窗不要 Aa 样式键和它的小浮窗，主题只跟随软件内设置 */
    private TextView cardLabel, cardAvStar;
    private FrameLayout cardBox;
    private LinearLayout cardBodyRow;
    /* 当前主题下实际用的颜色（applyCardTheme 写，控件重建时读，保证两处永远同色） */
    private int themeInk = 0xFF2B2926, themeDim = 0xFF7A7266, themeFaint = 0xFF9C9384;
    private int themeLine = 0x1F2B2926, themeBtnBg = 0xFFF1EBE3, themeBtnIco = 0xFF3A352E;
    private int themeCardTop = 0xFFFDF9F3, themeCardBot = 0xFFF3E8E1;
    private int themeLyricActive = 0xFF2B2926;   // 当前句歌词色（纸底是墨色加粗，深底是紫）
    /* 20261206：主题判等 —— applyState 每 500ms 心跳都会调一次 applyCardTheme，
       值没变就绝不重建 drawable（否则每秒两次 setBackground，白白触发重绘）。 */
    private String appliedThemeKey = "";

    /* 迷你播放列表视图（20261109：改成独立系统悬浮窗，自己的 window + 可拖动 + 可关闭） */
    private View miniListPanel;
    /* 20261113c：迷你播放列表的「编辑态」——默认 false，行尾只有 ★ 加入音乐库；
       轻点列表标题栏进入编辑态后，行尾换成小号 ✕ 删除（用户要求删除键必须多一步才出现）。
       与软件内 .bm-playlist-head 点击进入编辑态的行为保持一致。 */
    private boolean miniListEditMode = false;
    private WindowManager.LayoutParams miniListParams;
    /* 20261109：记住玩家把迷你列表拖到的位置（关掉再开 / 选歌重建时沿用，不跳回默认位） */
    private int miniListX = Integer.MIN_VALUE, miniListY = Integer.MIN_VALUE;

    /* 进度条 */
    private View progressTrack;
    private FrameLayout progressThumb;
    private FrameLayout progressTrackWrap;   // 20261106：提升为字段，供 root 手势放行判断
    private TextView progCurText, progDurText;
    private boolean seeking = false;

    /* 原生计时（进度本地自增，JS 冻结时依旧跳动） */
    private Handler tickHandler = null;
    private Runnable tickRunnable = null;
    private long tickStartElapsed = 0;
    private int tickBaseSec = 0;

    /* 2号缩放 */
    private float cardScale = 1f;
    private int cardNaturalW = 0, cardNaturalH = 0;

    /* 颜色 */
    private static final int ICON_COLOR = 0xFFE6E1F5;        // 主图标淡紫白
    private static final int ICON_COLOR_MUTED = 0xFFB8A6FF;   // 次图标淡紫
    private static final int ACCENT = 0xFF7C5CFC;             // 主紫
    /* 20261206：与软件内浅色纸感卡一致的一套色（内部 body.theme-light / fbg-light 实测值）。
       浅底 = 米白渐变 + 墨色字 + 浅灰圆键 + 赭红结束键；深底仍在，只是不再是唯一外观。 */
    private static final int PAPER_TOP = 0xFFFDF9F3;
    private static final int PAPER_BOT = 0xFFF3E8E1;
    private static final int PAPER_INK = 0xFF2B2926;
    private static final int PAPER_DIM = 0xFF7A7266;
    private static final int PAPER_FAINT = 0xFF9C9384;
    private static final int PAPER_LINE = 0x1F2B2926;
    private static final int PAPER_BTN = 0xFFF1EBE3;
    private static final int PAPER_BTN_ICO = 0xFF3A352E;
    private static final int PAPER_END = 0xFFC06A5A;
    private static final int PAPER_ACCENT = 0xFFD9695E;

    /* ============ 1. 权限 ============ */

    @PluginMethod
    public void checkPermission(PluginCall call) {
        try {
            JSObject ret = new JSObject();
            ret.put("granted", canDrawOverlay(getContext()));
            call.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("granted", false);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void requestPermission(PluginCall call) {
        try {
            boolean granted = canDrawOverlay(getContext());
            if (granted) {
                JSObject ret = new JSObject();
                ret.put("granted", true);
                call.resolve(ret);
                return;
            }
            Intent intent = new Intent(android.provider.Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    android.net.Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("granted", false);
            ret.put("openedSettings", true);
            call.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("granted", false);
            ret.put("openedSettings", false);
            call.resolve(ret);
        }
    }

    private boolean canDrawOverlay(Context ctx) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                return android.provider.Settings.canDrawOverlays(ctx);
            }
            return true;
        } catch (Throwable t) {
            return false;
        }
    }

    /* ============ 2. 显示 / 更新 / 隐藏 ============ */

    @PluginMethod
    public void show(PluginCall call) {
        try {
            if (!canDrawOverlay(getContext())) {
                resolve(call, false, "no_permission");
                return;
            }
            applyState(call);
            showOverlay();
            resolve(call, true, null);
        } catch (Throwable t) {
            resolve(call, false, String.valueOf(t.getMessage()));
        }
    }

    @PluginMethod
    public void update(PluginCall call) {
        try {
            /* 20261109 真机：窗口可能已被系统/双击移除（overlayRoot 为 null），
               此时 update 静默成功，JS 以为一切正常 → 悬浮窗永远不再出现。
               这里显式回 no_window，让 JS 心跳重新 show 一次。 */
            if (overlayRoot == null || !viewAttached) {
                resolve(call, false, "no_window");
                return;
            }
            // 20261106 修复闪屏：心跳只推 position（不含 title/cover/lyric/playing 等）时，
            //   只做进度增量更新（updateProgressUi），绝不走 refreshAll() 重建歌词/封面，
            //   否则每 500ms 一次 SpannableString 重建 + setText 会造成悬浮窗持续闪屏。
            boolean onlyProgress = call.hasOption("position")
                    && !call.hasOption("title")
                    && !call.hasOption("artist")
                    && !call.hasOption("cover")
                    && !call.hasOption("lyric")
                    && !call.hasOption("lyricLines")
                    && !call.hasOption("playing")
                    && !call.hasOption("mode")
                    && !call.hasOption("charName")
                    && !call.hasOption("charAvatar")
                    && !call.hasOption("myAvatar")
                    && !call.hasOption("duration");
            /* 20261111：优先按 double 读，拿到带小数的真实位置；老版本 JS 只发整数时
               getDouble 也会把它当 x.0 读出来，退一步再试 getInt，两条路都不抛。 */
            Double pD = null;
            try { pD = call.getDouble("position"); } catch (Throwable t) { pD = null; }
            Integer p = null;
            if (pD != null) {
                /* 有精确值也要回填整数 p —— 下面 onlyProgress / 全量两个分支都靠 p != null 判断，
                   p 保持 null 会让进度整段不更新（千万不能省）。floor 与 JS 的 Math.floor 语义一致。 */
                p = Integer.valueOf((int) Math.floor(pD.doubleValue()));
            } else {
                try { p = call.getInt("position"); } catch (Throwable t) { p = null; }
                if (p != null) pD = Double.valueOf(p.doubleValue());
            }
            if (pD != null) positionSecD = pD.doubleValue();
            if (onlyProgress && p != null) {
                // 仅进度：改位置 + 只刷进度 UI，不重排视图
                positionSec = p;
                lastJsPushElapsed = SystemClock.elapsedRealtime();   // 记录 JS 心跳推送，tick 据此不自推
                // 20261109 修复「App 挂后台后悬浮窗歌词不滚」：tick 自推基准只在 show 时设过一次，
                //   后台 JS 冻结后 tick 会拿「首次 show 时刻」当基准 → 越算越偏、钳到末尾、歌词停死。
                //   每次收到真实 position 就重置基准，断流后从最后真实位置继续自推。
                tickBaseSec = p;
                tickStartElapsed = SystemClock.elapsedRealtime();
                updateProgressUi();
                renderLyricLines();
                resolve(call, true, null);
                return;
            }
            applyState(call);
            refreshAll();
            resolve(call, true, null);
        } catch (Throwable t) {
            resolve(call, false, String.valueOf(t.getMessage()));
        }
    }

    @PluginMethod
    public void hide(PluginCall call) {
        try {
            stopTicking();
            removeOverlay();
            resolve(call, true, null);
        } catch (Throwable t) {
            resolve(call, false, String.valueOf(t.getMessage()));
        }
    }

    private void resolve(PluginCall call, boolean ok, String reason) {
        JSObject ret = new JSObject();
        ret.put("ok", ok);
        if (reason != null) ret.put("reason", reason);
        call.resolve(ret);
    }

    /* 把 PluginCall 里的字段应用到成员 */
    private void applyState(PluginCall call) {
        if (call.hasOption("title")) title = call.getString("title", "");
        if (call.hasOption("artist")) artist = call.getString("artist", "");
        if (call.hasOption("cover")) {
            String cover = call.getString("cover", "");
            if (cover != null && cover.length() > 0) {
                Bitmap b = decodeDataUrl(cover, 256);
                if (b != null) coverBmp = b;
            } else {
                coverBmp = null;
            }
        }
        if (call.hasOption("lyric")) lyric = call.getString("lyric", "");
        // 20261105：完整歌词行数组 [{t,text}]，原生本地推进高亮/滚动
        if (call.hasOption("lyricLines")) {
            lyricTimes.clear(); lyricTexts.clear();
            lyricActiveIdx = -2;   // 20261109：换歌词后重置高亮下标，否则新歌词沿用旧下标不滚动
                                   // 20261111：改成 -2 强制失效，-1 会被早退判成「同句」导致新歌词不重绘
            lyricActiveStart = -1; lyricActiveEnd = -1;   // 20261119：双语整组缓存一并失效
            try {
                org.json.JSONArray arr = call.getArray("lyricLines");
                if (arr != null) {
                    for (int i = 0; i < arr.length(); i++) {
                        try {
                            org.json.JSONObject o = arr.optJSONObject(i);
                            if (o != null) {
                                lyricTimes.add(new float[]{(float) o.optDouble("t", 0)});
                                lyricTexts.add(o.optString("text", ""));
                            }
                        } catch (Throwable t) {}
                    }
                }
            } catch (Throwable t) {}
        }
        if (call.hasOption("playing")) playing = call.getBoolean("playing", false);
        /* 20261111：全量推送也按 double 解析，保留小数位。
           JS 端已改为下发真实秒（含小数），原先这里 getInt 会把小数截掉，
           全量那一次的高亮位置又退回整数，切歌/暂停恢复时仍会慢一下。 */
        Integer p = null;
        Double pDfull = null;
        try { pDfull = call.getDouble("position"); } catch (Throwable t) { pDfull = null; }
        if (pDfull != null) p = Integer.valueOf((int) Math.floor(pDfull.doubleValue()));
        else { try { p = call.getInt("position"); } catch (Throwable t) { p = null; } }
        if (p != null) {
            positionSec = p;
            positionSecD = (pDfull != null) ? pDfull.doubleValue() : p.doubleValue();   /* 20261111：保留小数位 */
            lastJsPushElapsed = SystemClock.elapsedRealtime();   // 记录 JS 心跳推送时刻，供 tick 判断是否自推
            // 20261109：同步重置 tick 自推基准（理由同 onlyProgress 分支），
            //   保证后台 JS 断流后原生自推从「最后一次真实位置」起算，而不是从首次 show 起算。
            tickBaseSec = p;
            tickStartElapsed = SystemClock.elapsedRealtime();
        }
        Integer d = call.getInt("duration");
        if (d != null) durationSec = d;
        if (call.hasOption("mode")) {
            playMode = call.getString("mode", "order");
            /* 20261109 真机修复「循环/单曲/随机图标不同步」：
               原来这里只把 playMode 存下来、从不重绘图标 —— 玩家在软件内（或音乐页）
               切了播放模式后把状态推上来，原生悬浮窗左下角的图标还是旧的那个，
               点下去又按旧值循环，看起来就像「这个键坏了 / 点了没用」。
               现在每次收到 mode 都立刻按新值重绘图标，两边永远一致。 */
            refreshModeIcon();
        }
        if (call.hasOption("charName")) charName = call.getString("charName");
        if (call.hasOption("charAvatar")) {
            String ca = call.getString("charAvatar", "");
            if (ca != null && ca.length() > 0) {
                Bitmap b = decodeDataUrl(ca, 128);
                if (b != null) charAvatarBmp = b;
            } else {
                charAvatarBmp = null;
            }
        }
        if (call.hasOption("myAvatar")) {
            String ma = call.getString("myAvatar", "");
            if (ma != null && ma.length() > 0) {
                Bitmap b = decodeDataUrl(ma, 128);
                if (b != null) myAvatarBmp = b;
            } else {
                myAvatarBmp = null;
            }
        }
        if (call.hasOption("myName")) myName = call.getString("myName", "我");
        if (call.hasOption("togetherText")) togetherText = call.getString("togetherText", "");
        if (call.hasOption("together")) together = call.getBoolean("together", false);
        // 悬浮窗主题：文字深浅 + 背景档位（跟随软件内音乐悬浮窗样式设置）
        if (call.hasOption("textMode")) textMode = "light".equals(call.getString("textMode")) ? "light" : "dark";
        if (call.hasOption("bgMode")) {
            String b = call.getString("bgMode");
            bgMode = ("light".equals(b) || "dark".equals(b)) ? b : "glass";
        }
        // 迷你播放列表
        if (call.hasOption("playlist")) {
            miniPlaylist.clear();
            try {
                org.json.JSONArray arr = call.getArray("playlist");
                if (arr != null) {
                    for (int i = 0; i < arr.length(); i++) {
                        try {
                            org.json.JSONObject o = arr.optJSONObject(i);
                            if (o != null) miniPlaylist.add(JSObject.fromJSONObject(o));
                        } catch (Throwable t) { /* 单行跳过 */ }
                    }
                }
            } catch (Throwable t) {}
            /* 20261109：列表正开着时，曲目/顺序变了要跟着刷新（否则原生小窗停在旧列表）。
               重建会沿用上一次拖到的位置（miniListX/Y），玩家不会感觉窗口乱跳。 */
            if (miniListPanel != null) {
                try { dismissMiniList(); showMiniList(); } catch (Throwable t) {}
            }
        }
        Integer pi = call.getInt("playIndex");
        if (pi != null) miniPlayIndex = pi;
        /* 20261206：主题在这里落地 —— textMode/bgMode 可能这一拍刚变（软件内改了设置），
           所有颜色/背景/按钮底都按新值重刷一遍。原生窗自己没有样式开关（玩家定案去掉 Aa）。 */
        applyCardTheme();
    }

    /* ============ 内部实现：构建悬浮窗 ============ */

    private void showOverlay() {
        stopTicking();
        removeOverlay();
        form = 0;
        cardScale = 1f;

        windowManager = (WindowManager) getContext().getSystemService(Context.WINDOW_SERVICE);

        FrameLayout root = new FrameLayout(getContext());
        root.setTag("bm-mf-root");
        root.setClipChildren(false);
        overlayRoot = root;

        buildDot(root);
        buildMini(root);
        buildCard(root);
        appliedThemeKey = "";
        applyCardTheme();   // 20261206：建好就按当前 textMode/bgMode 上色，别出现「先深后浅」那一帧

        refreshAll();

        int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                : WindowManager.LayoutParams.TYPE_PHONE;

        layoutParams = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.WRAP_CONTENT,
                type,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                PixelFormat.TRANSLUCENT);
        layoutParams.gravity = Gravity.TOP | Gravity.START;
        layoutParams.x = dp(24);
        layoutParams.y = dp(160);

        windowManager.addView(root, layoutParams);
        viewAttached = true;

        bindRootGesture(root);
        startTicking();

        /* 20261109 真机实测：窗口建好后 form 仍是 0（1 号圆点），桌面上只看得到一个
           「♪」小圆点 —— 玩家眼里就是「悬浮窗不能用、看不到歌词」。
           这里建好即展开成 3 号卡片（封面 + 歌词区 + 进度条），玩家能直接看到歌词。 */
        root.post(new Runnable() {
            @Override public void run() {
                try { switchForm(2); } catch (Throwable t) {}
            }
        });
    }

    /* —— 1号 dot：封面圆点 —— */
    private void buildDot(FrameLayout root) {
        FrameLayout dot = new FrameLayout(getContext());
        dot.setTag("bm-mf-dot");
        GradientDrawable dotBg = new GradientDrawable();
        dotBg.setShape(GradientDrawable.OVAL);
        /* 20261206：一级圆点同样改浅色纸感（有封面时被封面盖满，只在无封面时露出来） */
        dotBg.setColor(0xE6FDF9F3);
        dotBg.setStroke(dp(1), 0x1F2B2926);
        dot.setBackground(dotBg);
        dot.setOutlineProvider(new ViewOutlineProvider() {
            @Override
            public void getOutline(View view, android.graphics.Outline outline) {
                try { outline.setOval(0, 0, view.getWidth(), view.getHeight()); } catch (Throwable t) {}
            }
        });
        dot.setClipToOutline(true);

        dotCover = new ImageView(getContext());
        dotCover.setScaleType(ImageView.ScaleType.CENTER_CROP);
        dotCover.setVisibility(View.GONE);
        dot.addView(dotCover, new FrameLayout.LayoutParams(dp(48), dp(48)));

        dotPlaceholder = new TextView(getContext());
        dotPlaceholder.setText("♪");
        dotPlaceholder.setTextColor(PAPER_FAINT);
        dotPlaceholder.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        dotPlaceholder.setGravity(Gravity.CENTER);
        dot.addView(dotPlaceholder, new FrameLayout.LayoutParams(dp(48), dp(48)));

        dot.setLayoutParams(new FrameLayout.LayoutParams(dp(48), dp(48)));
        dotView = dot;
        root.addView(dot);
    }

    /* —— 2号 mini：20261223 玩家定稿 ——「一整条只显示歌词 + 播放/暂停按钮」 ——
       旧版是双头像 + 歌名 + 歌手 + 第三行歌词 + 播放 + 收起，内容挤、歌名/歌手占了大半条；
       现在收成一条纯歌词长条：左边一句歌词（有翻译优先中文），右边播放/暂停圆钮。
       点长条其它位置 → 展开三级卡；收起从三级卡的 ✕ 回圆点。 */
    private void buildMini(FrameLayout root) {
        LinearLayout mini = new LinearLayout(getContext());
        mini.setTag("bm-mf-mini");
        mini.setOrientation(LinearLayout.HORIZONTAL);
        mini.setGravity(Gravity.CENTER_VERTICAL);
        GradientDrawable miniBg = new GradientDrawable();
        /* 20261206：二级窗也改成软件内那套浅色纸感（旧版是深紫玻璃，与内部两个样） */
        miniBg.setColor(0xF2FDF9F3);
        miniBg.setCornerRadius(dp(20));
        miniBg.setStroke(dp(1), 0x1F2B2926);
        mini.setBackground(miniBg);
        mini.setPadding(dp(16), dp(8), dp(8), dp(8));

        miniLyric = makeText(13, PAPER_INK, false);
        miniLyric.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams lyLp = new LinearLayout.LayoutParams(dp(200), ViewGroup.LayoutParams.WRAP_CONTENT);
        mini.addView(miniLyric, lyLp);

        miniPpBtn = new IconBtn(getContext(), ICONS_PLAY, PAPER_ACCENT, dp(34), dp(14), 0xFFF1EBE3);
        miniPpBtn.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { try { fireJsEvent("onToggle", new JSObject()); } catch (Throwable t) {} }
        });
        LinearLayout.LayoutParams ppLp = new LinearLayout.LayoutParams(dp(34), dp(34));
        ppLp.leftMargin = dp(8);
        mini.addView(miniPpBtn, ppLp);

        /* 玩家定稿：二级不再放头像 / 歌名 / 歌手 / 收起按钮（相关字段置空，其余逻辑全是判空安全的） */
        miniAvMine = null; miniAvTa = null;
        miniTitle = null; miniArtist = null;
        miniCollapseBtn = null;

        mini.setVisibility(View.GONE);
        miniView = mini;
        root.addView(mini, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
    }

    /* —— 3号 card：完整大卡 —— */
    /* 20261206（玩家：「原生三级悬浮窗和软件内不一样，原本设计是要一样的」）：
       逐项对齐软件内 .bm-float-card ——
         · 尺寸：280 × 344dp（内部 280px 宽，内容自然高约 328，留 16 余量防中文字体挤爆）
         · 圆角 16dp、1dp 描边、浅色纸感渐变底 + 墨色字（= 内部 fbg-light + 深字那套）
         · 头部：头像三件套（我 · ★ · TA）+ 收起（原生窗不设 Aa，玩家定案）
         · 第二行：「一起听歌」+ 时长 + 右侧赭红胶囊「结束」
         · 正文：封面 48dp（圆角 8）+ 歌名/歌手左对齐（旧版是 150dp 大封面居中）
         · 歌词：12sp / 1.7 行距 / 居中滚动，当前句加粗
         · 进度：3dp 细轨 + 12dp 圆点，两端 10sp 时间
         · 控制：32 / 38 / 46 / 38 / 32 五键，浅灰圆底 + 深色图标（播放键白底赭红） */
    private void buildCard(FrameLayout root) {
        cardNaturalW = dp(280);
        cardNaturalH = dp(352);   // 歌词区留到 100dp（≈5 行），余量给中文字体行高

        FrameLayout cardHost = new FrameLayout(getContext());
        cardHost.setTag("bm-mf-cardhost");
        cardHost.setClipChildren(false);
        cardHost.setVisibility(View.GONE);

        FrameLayout card = new FrameLayout(getContext());
        card.setTag("bm-mf-card");
        card.setClipChildren(false);
        card.setPivotX(0f);
        card.setPivotY(0f);
        card.setElevation(dp(6));
        cardBox = card;

        LinearLayout cardUi = new LinearLayout(getContext());
        cardUi.setOrientation(LinearLayout.VERTICAL);
        cardUi.setGravity(Gravity.CENTER_HORIZONTAL);
        cardUi.setPadding(dp(14), dp(12), dp(14), dp(12));

        /* —— 第一行：头像三件套 + 收起 —— */
        LinearLayout headRow = new LinearLayout(getContext());
        headRow.setOrientation(LinearLayout.HORIZONTAL);
        headRow.setGravity(Gravity.CENTER_VERTICAL);

        LinearLayout headAvs = new LinearLayout(getContext());
        headAvs.setOrientation(LinearLayout.HORIZONTAL);
        headAvs.setGravity(Gravity.CENTER_VERTICAL);
        cardAvMine = makeAvatar(dp(26), "我");
        cardAvTa = makeAvatar(dp(26), "TA");
        cardAvStar = new TextView(getContext());
        cardAvStar.setText("★");
        cardAvStar.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        cardAvStar.setGravity(Gravity.CENTER);
        /* 软件内 .bm-float-avatars 是 gap:6，这里用左右内边距等效，避免再套一层容器 */
        cardAvStar.setPadding(dp(6), 0, dp(6), 0);
        headAvs.addView(cardAvMine, new LinearLayout.LayoutParams(dp(26), dp(26)));
        headAvs.addView(cardAvStar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        headAvs.addView(cardAvTa, new LinearLayout.LayoutParams(dp(26), dp(26)));
        headRow.addView(headAvs, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        /* 20261206（玩家定案）：原生窗上不设 Aa —— 不出现 Aa 键、也不弹样式选择浮窗，
           文字深浅 / 背景三档只跟随软件内设置（applyState 推来的 textMode / bgMode）。 */
        cardCollapseBtn = new IconBtn(getContext(), ICONS_CLOSE, PAPER_DIM, dp(28), dp(12), 0x00000000);
        cardCollapseBtn.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { try { collapseFloat(); } catch (Throwable t) {} }
        });
        LinearLayout.LayoutParams ccLp = new LinearLayout.LayoutParams(dp(28), dp(28));
        ccLp.leftMargin = dp(2);
        headRow.addView(cardCollapseBtn, ccLp);
        cardUi.addView(headRow, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        /* —— 第二行：一起听歌 + 时长 + 结束 —— */
        LinearLayout titleRow = new LinearLayout(getContext());
        titleRow.setOrientation(LinearLayout.HORIZONTAL);
        titleRow.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams trLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        trLp.topMargin = dp(10);

        cardLabel = makeText(12, PAPER_INK, true);
        cardLabel.setText("一起听歌");
        titleRow.addView(cardLabel);

        cardTogetherTime = makeText(11, PAPER_DIM, false);
        LinearLayout.LayoutParams tmLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        tmLp.leftMargin = dp(4);
        titleRow.addView(cardTogetherTime, tmLp);

        View titleSpacer = new View(getContext());
        titleRow.addView(titleSpacer, new LinearLayout.LayoutParams(0, dp(1), 1f));

        cardEndBtn = new TextView(getContext());
        cardEndBtn.setText("结束");
        cardEndBtn.setTextColor(PAPER_END);
        cardEndBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        cardEndBtn.setGravity(Gravity.CENTER);
        cardEndBtn.setPadding(dp(10), dp(3), dp(10), dp(3));
        cardEndBtn.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { try { fireJsEvent("onEnd", new JSObject()); } catch (Throwable t) {} }
        });
        titleRow.addView(cardEndBtn, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        cardUi.addView(titleRow, trLp);

        /* —— 第三行：封面 + 歌名/歌手（左对齐，与内部 .bm-float-body 一致） —— */
        LinearLayout bodyRow = new LinearLayout(getContext());
        bodyRow.setOrientation(LinearLayout.HORIZONTAL);
        bodyRow.setGravity(Gravity.CENTER_VERTICAL);
        cardBodyRow = bodyRow;
        LinearLayout.LayoutParams bodyLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        bodyLp.topMargin = dp(10);

        FrameLayout coverFrame = new FrameLayout(getContext());
        cardCoverPlaceholder = new TextView(getContext());
        cardCoverPlaceholder.setText("♪");
        cardCoverPlaceholder.setTextColor(PAPER_FAINT);
        cardCoverPlaceholder.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        cardCoverPlaceholder.setGravity(Gravity.CENTER);
        GradientDrawable phBg = new GradientDrawable();
        phBg.setCornerRadius(dp(8));
        phBg.setColor(0x142B2926);
        cardCoverPlaceholder.setBackground(phBg);
        cardCover = new ImageView(getContext());
        cardCover.setScaleType(ImageView.ScaleType.CENTER_CROP);
        cardCover.setVisibility(View.GONE);
        cardCover.setOutlineProvider(new ViewOutlineProvider() {
            @Override
            public void getOutline(View view, android.graphics.Outline outline) {
                try { outline.setRoundRect(0, 0, view.getWidth(), view.getHeight(), dp(8)); } catch (Throwable t) {}
            }
        });
        cardCover.setClipToOutline(true);
        coverFrame.addView(cardCoverPlaceholder, new FrameLayout.LayoutParams(dp(48), dp(48)));
        coverFrame.addView(cardCover, new FrameLayout.LayoutParams(dp(48), dp(48)));
        bodyRow.addView(coverFrame, new LinearLayout.LayoutParams(dp(48), dp(48)));

        LinearLayout info = new LinearLayout(getContext());
        info.setOrientation(LinearLayout.VERTICAL);
        info.setPadding(dp(12), 0, 0, 0);
        cardTitle = makeText(14, PAPER_INK, true);
        cardTitle.setGravity(Gravity.START);
        info.addView(cardTitle);
        cardArtist = makeText(12, PAPER_DIM, false);
        cardArtist.setGravity(Gravity.START);
        LinearLayout.LayoutParams artLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        artLp.topMargin = dp(2);
        info.addView(cardArtist, artLp);
        bodyRow.addView(info, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        cardUi.addView(bodyRow, bodyLp);

        /* —— 第四行：歌词区（20261223 重构：固定高度容器，滚动歌词 / 「暂无歌词」同格叠放）——
           旧版无歌词时把 ScrollView GONE、「暂无歌词」单行顶上 → 歌词区塌陷，
           进度条和按钮整排上移；有歌词时 ScrollView 又没有上下留白，
           首句/末句永远贴顶贴底、滚不到正中。
           现在：容器恒 100dp 永不塌；ScrollView 常驻占位（无歌词时只 INVISIBLE），
           「暂无歌词」居中叠在同一格上；滚动居中靠给文本上下各加半框高留白实现。 */
        FrameLayout lyricBox = new FrameLayout(getContext());
        cardLyricScroll = new android.widget.ScrollView(getContext());
        cardLyricScroll.setVerticalScrollBarEnabled(false);
        cardLyricScroll.setOverScrollMode(View.OVER_SCROLL_NEVER);
        cardLyricScroll.setFillViewport(true);
        cardLyricLines = new TextView(getContext());
        cardLyricLines.setTextColor(PAPER_FAINT);
        cardLyricLines.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        cardLyricLines.setGravity(Gravity.CENTER);
        cardLyricLines.setLineSpacing(dp(4), 1.35f);
        cardLyricLines.setPadding(0, dp(4), 0, dp(4));
        cardLyricScroll.addView(cardLyricLines, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        lyricBox.addView(cardLyricScroll, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        cardLyric = makeText(12, PAPER_FAINT, false);
        cardLyric.setGravity(Gravity.CENTER);
        cardLyric.setSingleLine(false);
        cardLyric.setVisibility(View.GONE);   // 有逐句歌词时隐藏单行，无歌词时才用它显示「暂无歌词」
        lyricBox.addView(cardLyric, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        LinearLayout.LayoutParams lyBoxLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(100));
        lyBoxLp.topMargin = dp(6);
        cardUi.addView(lyricBox, lyBoxLp);
        /* 框高变化（首次测量 / 从 dot、mini 切进三级卡 / 缩放）时重新把当前句放回正中 */
        cardLyricScroll.addOnLayoutChangeListener(new View.OnLayoutChangeListener() {
            @Override public void onLayoutChange(View v, int l, int t, int r, int b, int ol, int ot, int or, int ob) {
                int nh = b - t, oh = ob - ot;
                if (nh > 0 && nh != oh) {
                    v.post(new Runnable() { @Override public void run() { onLyricViewportChanged(); } });
                }
            }
        });

        /* —— 进度条 —— */
        buildProgress(cardUi);

        /* —— 控制键排：32 / 38 / 46 / 38 / 32 —— */
        LinearLayout ctrlRow = new LinearLayout(getContext());
        ctrlRow.setOrientation(LinearLayout.HORIZONTAL);
        ctrlRow.setGravity(Gravity.CENTER);

        modeBtn = new IconBtn(getContext(), ICONS_REPEAT, PAPER_BTN_ICO, dp(32), dp(13), PAPER_BTN);
        modeBtn.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                /* 20261109 真机修复「点左下角循环模式按钮没反应」：
                   原实现在这里只 fireJsEvent("onMode") 就结束 —— JS 端在遥控模式/App 挂后台
                   被系统冻结时不一定能执行回调，且执行了也没有把 playMode 推回原生层，
                   于是原生 refreshModeIcon() 永不重绘 → 点了图标不动、状态也不变（看起来就是坏键）。
                   现在改为「原生先本地切 + 立刻刷图标 + 再把新值通知 JS 落库」：
                   与 JS 侧 M.cyclePlayMode() 的顺序严格一致（once → order → shuffle → one）。 */
                try {
                    /* 20261109 用户定案：这个键只在【单曲循环 / 列表循环 / 随机播放】三态里循环
                       （顺序播放 once 不进这个环 —— 用户明确说的是这三种）。
                       JS 侧玩家内置播放器读到这个值会真实改变行为：
                         one     → 播完从 0 秒重播当前这首
                         order   → 播完自动下一首、末尾回到第一首
                         shuffle → 播完随机抽一首（≠当前） */
                    if ("one".equals(playMode)) playMode = "order";
                    else if ("order".equals(playMode)) playMode = "shuffle";
                    else if ("shuffle".equals(playMode)) playMode = "one";
                    else playMode = "one";   // once（顺序播放）→ 进入三态循环的第一档
                    refreshModeIcon();
                    JSObject data = new JSObject();
                    data.put("mode", playMode);
                    fireJsEvent("onMode", data);
                } catch (Throwable t) {}
            }
        });
        ctrlRow.addView(modeBtn, new LinearLayout.LayoutParams(dp(32), dp(32)));

        prevBtn = new IconBtn(getContext(), ICONS_PREV, PAPER_BTN_ICO, dp(38), dp(15), PAPER_BTN);
        prevBtn.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { try { fireJsEvent("onPrev", new JSObject()); } catch (Throwable t) {} }
        });
        LinearLayout.LayoutParams prevLp = new LinearLayout.LayoutParams(dp(38), dp(38));
        prevLp.leftMargin = dp(8);
        ctrlRow.addView(prevBtn, prevLp);

        ppBtn = new IconBtn(getContext(), ICONS_PLAY, PAPER_ACCENT, dp(46), dp(19), 0xFFFFFDFA);
        ppBtn.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { try { fireJsEvent("onToggle", new JSObject()); } catch (Throwable t) {} }
        });
        LinearLayout.LayoutParams ppCLp = new LinearLayout.LayoutParams(dp(46), dp(46));
        ppCLp.leftMargin = dp(8);
        ctrlRow.addView(ppBtn, ppCLp);

        nextBtn = new IconBtn(getContext(), ICONS_NEXT, PAPER_BTN_ICO, dp(38), dp(15), PAPER_BTN);
        nextBtn.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { try { fireJsEvent("onNext", new JSObject()); } catch (Throwable t) {} }
        });
        LinearLayout.LayoutParams nextLp = new LinearLayout.LayoutParams(dp(38), dp(38));
        nextLp.leftMargin = dp(8);
        ctrlRow.addView(nextBtn, nextLp);

        listBtn = new IconBtn(getContext(), ICONS_LIST, PAPER_BTN_ICO, dp(32), dp(13), PAPER_BTN);
        listBtn.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { try { toggleMiniList(); } catch (Throwable t) {} }
        });
        LinearLayout.LayoutParams listLp = new LinearLayout.LayoutParams(dp(32), dp(32));
        listLp.leftMargin = dp(8);
        ctrlRow.addView(listBtn, listLp);

        LinearLayout.LayoutParams ctrlLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        ctrlLp.topMargin = dp(10);
        cardUi.addView(ctrlRow, ctrlLp);

        card.addView(cardUi, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        /* 右下角缩放手柄（浅色，贴在卡片右侧垂直居中，不挡控制键） */
        IconBtn resizeHandle = new IconBtn(getContext(), ICONS_EXPAND, PAPER_FAINT, dp(28), dp(10), 0x00141019);
        FrameLayout.LayoutParams rhLp = new FrameLayout.LayoutParams(dp(28), dp(28));
        rhLp.gravity = Gravity.END | Gravity.CENTER_VERTICAL;
        rhLp.rightMargin = dp(2);
        card.addView(resizeHandle, rhLp);
        resizeHandle.setOnTouchListener(new View.OnTouchListener() {
            float sx = 0, sy = 0, baseScale = 1f;
            @Override
            public boolean onTouch(View v, MotionEvent e) {
                try {
                    switch (e.getAction()) {
                        case MotionEvent.ACTION_DOWN:
                            sx = e.getRawX(); sy = e.getRawY(); baseScale = cardScale; return true;
                        case MotionEvent.ACTION_MOVE: {
                            float s = baseScale + ((e.getRawX() - sx) + (e.getRawY() - sy)) / 700f;
                            cardScale = Math.max(0.5f, Math.min(1.2f, s));
                            applyCardWindowSize();
                            return true;
                        }
                        default: return true;
                    }
                } catch (Throwable t) { return true; }
            }
        });

        cardHost.addView(card, new FrameLayout.LayoutParams(cardNaturalW, cardNaturalH));
        cardView = cardHost;
        root.addView(cardHost, new FrameLayout.LayoutParams(cardNaturalW, cardNaturalH));
    }


    /* 20261206：把「文字深浅 / 背景」两档真正落到大卡上。
       以前只有迷你播放列表读了这两个值，大卡永远写死深色玻璃 ——
       这就是玩家看到的「原生三级窗和软件内不是同一个东西」的根因。 */
    private void applyCardTheme() {
        try {
            String key = bgMode + "|" + textMode;
            if (key.equals(appliedThemeKey)) return;
            appliedThemeKey = key;
            boolean lightText = "light".equals(textMode);
            if ("light".equals(bgMode)) {
                themeCardTop = PAPER_TOP; themeCardBot = PAPER_BOT;
                themeInk = PAPER_INK; themeDim = PAPER_DIM; themeFaint = PAPER_FAINT;
                themeLine = PAPER_LINE; themeBtnBg = PAPER_BTN; themeBtnIco = PAPER_BTN_ICO;
                themeLyricActive = PAPER_INK;
            } else if ("dark".equals(bgMode)) {
                themeCardTop = 0xFF1A2036; themeCardBot = 0xFF0B1020;
                themeInk = 0xFFEEF2FC; themeDim = 0xFFA6B0C8; themeFaint = 0xFF8C96AE;
                themeLine = 0x33BECDF0; themeBtnBg = 0x33FFFFFF; themeBtnIco = 0xFFE6E1F5;
                themeLyricActive = 0xFFB8A6FF;
            } else { // glass：半透明底，深浅跟随文字档
                int base = lightText ? 0xE6222030 : 0xE60A0E1A;
                themeCardTop = base; themeCardBot = base;
                themeInk = lightText ? 0xFFF2F5FF : 0xFFEEF2FC;
                themeDim = lightText ? 0xFFC3CBE2 : 0xFFA6B0C8;
                themeFaint = lightText ? 0xFF9AA3BC : 0xFF8C96AE;
                themeLine = 0x33FFFFFF; themeBtnBg = 0x33FFFFFF; themeBtnIco = 0xFFE6E1F5;
                themeLyricActive = 0xFFB8A6FF;
            }
            boolean paper = "light".equals(bgMode);

            if (cardBox != null) {
                GradientDrawable g = new GradientDrawable(
                        GradientDrawable.Orientation.TL_BR, new int[]{themeCardTop, themeCardBot});
                g.setCornerRadius(dp(16));
                g.setStroke(dp(1), themeLine);
                cardBox.setBackground(g);
            }
            if (cardTitle != null) cardTitle.setTextColor(themeInk);
            if (cardArtist != null) cardArtist.setTextColor(themeDim);
            if (cardLabel != null) cardLabel.setTextColor(themeInk);
            if (cardTogetherTime != null) cardTogetherTime.setTextColor(themeDim);
            if (cardLyric != null) cardLyric.setTextColor(themeFaint);
            if (cardLyricLines != null) cardLyricLines.setTextColor(themeFaint);
            if (cardAvStar != null) cardAvStar.setTextColor(paper ? PAPER_ACCENT : ACCENT);
            if (cardCollapseBtn != null) cardCollapseBtn.setTheme(themeDim, 0x00000000);
            if (cardCoverPlaceholder != null) cardCoverPlaceholder.setTextColor(themeFaint);

            /* 结束键：内部是 rgba(192,106,90,.16) 底 + #c06a5a 字 + 同色 1px 描边胶囊 */
            if (cardEndBtn != null) {
                GradientDrawable endBg = new GradientDrawable();
                endBg.setCornerRadius(dp(999));
                if (paper) {
                    endBg.setColor(0x29C06A5A);
                    endBg.setStroke(dp(1), 0x40C06A5A);
                    cardEndBtn.setTextColor(PAPER_END);
                } else {
                    endBg.setColor(0x33FF8A8A);
                    endBg.setStroke(dp(1), 0x33FF8A8A);
                    cardEndBtn.setTextColor(0xFFFF8A8A);
                }
                cardEndBtn.setBackground(endBg);
            }

            if (modeBtn != null) modeBtn.setTheme(themeBtnIco, themeBtnBg);
            if (prevBtn != null) prevBtn.setTheme(themeBtnIco, themeBtnBg);
            if (nextBtn != null) nextBtn.setTheme(themeBtnIco, themeBtnBg);
            if (listBtn != null) listBtn.setTheme(themeBtnIco, themeBtnBg);
            /* 20261223：深色/玻璃主题下旧值把图标色和圆底色都写成同一个 ACCENT 紫
               → 紫圆上画紫图标，玩家看到的只有「一个没有图标的紫色圆」。图标必须是白色。 */
            if (ppBtn != null) ppBtn.setTheme(paper ? PAPER_ACCENT : 0xFFFFFFFF, paper ? 0xFFFFFDFA : ACCENT);

            if (progressTrack != null) {
                GradientDrawable tb = new GradientDrawable();
                tb.setColor(themeLine);
                tb.setCornerRadius(dp(2));
                progressTrack.setBackground(tb);
            }
            if (progressThumb != null) {
                GradientDrawable th = new GradientDrawable();
                th.setShape(GradientDrawable.OVAL);
                th.setColor(paper ? PAPER_ACCENT : ACCENT);
                th.setStroke(dp(2), 0xFFFFFFFF);
                progressThumb.setBackground(th);
            }
            if (progCurText != null) progCurText.setTextColor(themeDim);
            if (progDurText != null) progDurText.setTextColor(themeDim);

            /* 二级窗同步：软件内二级窗也是同一套底/字，不能一级浅、二级深 */
            if (miniView instanceof ViewGroup) {
                GradientDrawable mb = new GradientDrawable();
                mb.setColor(paper ? 0xF2FDF9F3 : ("dark".equals(bgMode) ? 0xF20A0E1A : themeCardTop));
                mb.setCornerRadius(dp(20));
                mb.setStroke(dp(1), themeLine);
                miniView.setBackground(mb);
            }
            if (miniTitle != null) miniTitle.setTextColor(themeInk);
            if (miniArtist != null) miniArtist.setTextColor(themeDim);
            if (miniLyric != null) miniLyric.setTextColor(themeInk);   // 20261223：二级长条只显示歌词，用主墨色更清楚
            /* 20261223：深色主题下图标用亮白，避免紫图标 + 半透明底对比过低看不清 */
            if (miniPpBtn != null) miniPpBtn.setTheme(paper ? PAPER_ACCENT : 0xFFF2F5FF, paper ? 0xFFF1EBE3 : 0x33FFFFFF);
            if (miniCollapseBtn != null) miniCollapseBtn.setTheme(themeDim, 0x00000000);
        } catch (Throwable t) {}
    }

    /* —— 进度条（可拖动 seek） —— */
    private void buildProgress(LinearLayout parent) {
        LinearLayout progRow = new LinearLayout(getContext());
        progRow.setOrientation(LinearLayout.HORIZONTAL);
        progRow.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams progLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        progLp.topMargin = dp(10);
        progLp.bottomMargin = dp(4);

        progCurText = makeText(10, themeDim, false);   // 20261206：跟随主题（纸底是灰褐）
        progCurText.setText("00:00");
        progRow.addView(progCurText);

        final FrameLayout trackWrap = new FrameLayout(getContext());
        trackWrap.setPadding(dp(4), 0, dp(4), 0);
        progressTrackWrap = trackWrap;   // 20261106：记录字段，供 root 手势放行
        LinearLayout.LayoutParams twLp = new LinearLayout.LayoutParams(0, dp(24), 1f);
        twLp.leftMargin = dp(8);
        twLp.rightMargin = dp(8);
        progRow.addView(trackWrap, twLp);

        progressTrack = new View(getContext());
        GradientDrawable trackBg = new GradientDrawable();
        trackBg.setColor(themeLine);   // 20261206：3dp 细轨，纸底是一条淡墨线
        trackBg.setCornerRadius(dp(2));
        progressTrack.setBackground(trackBg);
        FrameLayout.LayoutParams trackLp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(4));
        trackLp.gravity = Gravity.CENTER_VERTICAL;
        trackWrap.addView(progressTrack, trackLp);

        progressThumb = new FrameLayout(getContext());
        GradientDrawable thumbBg = new GradientDrawable();
        thumbBg.setShape(GradientDrawable.OVAL);
        thumbBg.setColor(themeCardTop == PAPER_TOP ? PAPER_ACCENT : ACCENT);
        thumbBg.setStroke(dp(2), 0xFFFFFFFF);   // 与内部一致：白边圆点
        progressThumb.setBackground(thumbBg);
        FrameLayout.LayoutParams thumbLp = new FrameLayout.LayoutParams(dp(16), dp(16));
        thumbLp.gravity = Gravity.CENTER_VERTICAL;
        trackWrap.addView(progressThumb, thumbLp);

        trackWrap.setOnTouchListener(new View.OnTouchListener() {
            float downX = 0;
            boolean dragging = false;
            int startPos = 0;
            @Override
            public boolean onTouch(View v, MotionEvent e) {
                try {
                    switch (e.getAction()) {
                        case MotionEvent.ACTION_DOWN:
                            dragging = true; seeking = true;
                            downX = e.getRawX(); startPos = positionSec;
                            return true;
                        case MotionEvent.ACTION_MOVE: {
                            if (!dragging) return true;
                            int w = trackWrap.getWidth() - dp(8);
                            if (w <= 0 || durationSec <= 0) return true;
                            float dx = e.getRawX() - downX;
                            int delta = Math.round(dx / (float) w * durationSec);
                            positionSec = Math.max(0, Math.min(durationSec, startPos + delta));
                            positionSecD = positionSec;   /* 20261111：拖动后同步精确位置，歌词立即跟上 */
                            updateProgressUi();
                            return true;
                        }
                        case MotionEvent.ACTION_UP:
                        case MotionEvent.ACTION_CANCEL:
                            if (dragging) {
                                dragging = false; seeking = false;
                                JSObject data = new JSObject();
                                data.put("position", positionSec);
                                fireJsEvent("onSeek", data);
                            }
                            return true;
                        default: return true;
                    }
                } catch (Throwable t) { return true; }
            }
        });

        progDurText = makeText(10, themeDim, false);
        progDurText.setText("00:00");
        progRow.addView(progDurText);

        parent.addView(progRow, progLp);
    }

    /* ============ 图标绘制（复刻 icons.js SVG path，绝不用 emoji） ============ */

    private static final String ICONS_PLAY = "M7 4.5l13 7.5-13 7.5z";
    private static final String ICONS_PAUSE = "M7 4.5h3.4v15H7zM13.6 4.5H17v15h-3.4z";
    private static final String ICONS_PREV = "M6 5.5v13M19 5.5L9 12l10 6.5z";
    private static final String ICONS_NEXT = "M18 5.5v13M5 5.5l10 6.5L5 18.5z";
    private static final String ICONS_REPEAT = "M17 2.5l3 3-3 3M20 5.5H8a4 4 0 0 0-4 4v1M7 21.5l-3-3 3-3M4 18.5h12a4 4 0 0 0 4-4v-1";
    private static final String ICONS_LIST = "M8.5 6.2h12M8.5 12h12M8.5 17.8h12";
    private static final String ICONS_CLOSE = "M18 6L6 18M6 6l12 12";
    /* 20261113c：迷你播放列表行尾「加入音乐库」星标（描边风格，与其它图标一致） */
    private static final String ICONS_STAR = "M12 3.6l2.55 5.2 5.75.83-4.16 4.06.98 5.72L12 16.7l-5.12 2.71.98-5.72L3.7 9.63l5.75-.83z";
    private static final String ICONS_EXPAND = "M15 3h6v6M9 21H3v-6M21 3l-7.5 7.5M3 21l7.5-7.5";

    /** 自绘图标 View：用 Path 绘制 SVG 线条图标，stroke 1.8/24 比例、圆角端点（与 icons.js 一致） */
    private static class IconView extends View {
        private Path path;
        private int color;
        IconView(Context ctx, String pathData, int color) {
            super(ctx);
            this.color = color;
            Path p = null;
            try { p = PathParser.createPathFromPathData(pathData); } catch (Throwable t) { p = null; }
            this.path = p != null ? p : new Path();
        }
        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            if (path == null || path.isEmpty()) return;
            try {
                Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
                paint.setStyle(Paint.Style.STROKE);
                paint.setColor(color);
                // 根因修复（20261106）：path 数据是 24x24 viewBox 坐标，之前直接把 0~24 的坐标
                // 当像素画在几十 px 的 View 里 → 图标缩在左上角、非常小（用户看到「大方块里
                // 左上角一个小方块」）。现在用 Matrix 把 24 单位 path 缩放到 View 实际尺寸、
                // 留 12% 边距居中，stroke 同步按 scale 缩放，与浏览器 icons.js 的 viewBox 缩放一致。
                float viewW = getWidth(), viewH = getHeight();
                if (viewW <= 0 || viewH <= 0) return;
                float scale = Math.min(viewW, viewH) * 0.88f / 24f;   // 留 12% 边距
                Matrix m = new Matrix();
                m.setScale(scale, scale);
                m.postTranslate((viewW - 24f * scale) / 2f, (viewH - 24f * scale) / 2f);
                Path scaled = new Path();
                scaled.addPath(path, m);
                paint.setStrokeWidth(scale * 1.8f);   // stroke 1.8/24 随 scale 等比缩放
                paint.setStrokeCap(Paint.Cap.ROUND);
                paint.setStrokeJoin(Paint.Join.ROUND);
                canvas.drawPath(scaled, paint);
            } catch (Throwable t) {}
        }
    }

    /** 图标按钮：FrameLayout 容器（可选圆形底）+ 居中 IconView。图标数据可运行时替换。 */
    private class IconBtn extends FrameLayout {
        private IconView iconView;
        private int iconColor;

        IconBtn(Context ctx, String pathData, int iconColor, int btnSizePx, float iconSp, int bgColor) {
            super(ctx);
            this.iconColor = iconColor;
            if (bgColor != 0x00000000) {
                GradientDrawable bg = new GradientDrawable();
                bg.setShape(GradientDrawable.OVAL);
                bg.setColor(bgColor);
                setBackground(bg);
            }
            iconView = new IconView(ctx, pathData, iconColor);
            int inner = btnSizePx * 3 / 4;
            FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(inner, inner);
            lp.gravity = Gravity.CENTER;
            addView(iconView, lp);
        }

        /* 20261206：运行时换色（软件内改文字深浅/背景时，控制键要跟着换底与图标色）。 */
        void setTheme(int newIconColor, int bgColor) {
            try {
                iconColor = newIconColor;
                iconView.color = newIconColor;
                iconView.invalidate();
                if (bgColor == 0x00000000) {
                    setBackground(null);
                } else {
                    GradientDrawable bg = new GradientDrawable();
                    bg.setShape(GradientDrawable.OVAL);
                    bg.setColor(bgColor);
                    setBackground(bg);
                }
            } catch (Throwable t) {}
        }

        void setIcon(String pathData) {
            try {
                Path p = PathParser.createPathFromPathData(pathData);
                iconView.path = p != null ? p : new Path();
                iconView.invalidate();
            } catch (Throwable t) {}
        }
    }

    /* ============ 迷你播放列表（极简：封面+歌名+歌手，约 1/3 长度） ============ */

    private void toggleMiniList() {
        try {
            if (miniListPanel != null) {
                dismissMiniList();
                return;
            }
            showMiniList();
        } catch (Throwable t) {}
    }

    private void showMiniList() {
        if (overlayRoot == null || windowManager == null) return;
        try {
            /* 20261109 用户定案：原生迷你列表要和软件内那个小窗「一模一样」。
               软件内 .bm-float-minilist 是 width:min(240px,68vw) / max-height:176px /
               圆角 12 / 1px 描边 / 头部可拖 + ✕ 关闭 + 点行切歌。
               这里按 240dp 宽、最多 4 行、圆角 12 对齐，避免做成「大列表」。 */
            /* 20261109 用户定案「内外一模一样」：逐项对齐软件内 .bm-float-minilist ——
               width:min(240px,68vw)、max-height:176px、头部 29、行高 38、封面 28/r5、
               表头下一条 1px 分隔线、正文超出可滚动、选中行不关闭弹窗。 */
            android.util.DisplayMetrics dmL = android.content.res.Resources.getSystem().getDisplayMetrics();
            int listW = Math.min(dp(240), (int) (dmL.widthPixels * 0.68f));
            int itemH = dp(38);
            int headH = dp(29);
            int maxBodyH = dp(176) - headH - dp(6);          // 正文最大可见高度
            int rowsH = itemH * Math.max(1, miniPlaylist.size());
            int bodyH = Math.min(rowsH, maxBodyH);
            int listH = headH + dp(1) + bodyH + dp(6);

            // 跟随主题配色
            boolean isLightText = "light".equals(textMode);
            boolean isGlass = "glass".equals(bgMode);
            int panelColor;      // 底板
            int lineColor;       // 边框/分隔线
            int inkColor;        // 主文字
            int dimColor;        // 次文字
            int accentColor = ACCENT;
            if ("light".equals(bgMode)) {
                panelColor = 0xF2FBF9F3; lineColor = 0x332A2A28; inkColor = 0xFF2A2A28; dimColor = 0xFF6F6B5E;
            } else if ("dark".equals(bgMode)) {
                panelColor = 0xF20A0E1A; lineColor = 0x33BECDF0; inkColor = 0xFFEEF2FC; dimColor = 0xFFA6B0C8;
            } else { // glass：半透明磨砂，深浅跟随文字档
                panelColor = isLightText ? 0xE6222030 : 0xE60A0E1A;
                lineColor = 0x33FFFFFF;
                inkColor = isLightText ? 0xFFF2F5FF : 0xFFEEF2FC;
                dimColor = isLightText ? 0xFFC3CBE2 : 0xFFA6B0C8;
            }

            FrameLayout panel = new FrameLayout(getContext());
            panel.setTag("bm-mf-minilist");
            GradientDrawable panelBg = new GradientDrawable();
            panelBg.setColor(panelColor);
            panelBg.setCornerRadius(dp(12));
            panelBg.setStroke(dp(1), lineColor);
            panel.setBackground(panelBg);
            panel.setElevation(dp(16));

            LinearLayout col = new LinearLayout(getContext());
            col.setOrientation(LinearLayout.VERTICAL);

            // 头：播放列表（N）+ 关闭
            LinearLayout head = new LinearLayout(getContext());
            head.setGravity(Gravity.CENTER_VERTICAL);
            head.setPadding(dp(10), dp(5), dp(10), dp(5));
            TextView headTitle = makeText(11, inkColor, true);
            headTitle.setText("播放列表（" + miniPlaylist.size() + "）");
            head.addView(headTitle, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
            /* 20261113c：编辑态在标题右侧显示「完成」，点了标题栏即可退出（与软件内一致） */
            if (miniListEditMode) {
                TextView doneTip = makeText(10, accentColor, true);
                doneTip.setText("完成");
                doneTip.setPadding(0, 0, dp(6), 0);
                head.addView(doneTip, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
            }
            IconBtn closeBtn = new IconBtn(getContext(), ICONS_CLOSE, dimColor, dp(20), dp(8), 0x00000000);
            closeBtn.setOnClickListener(new View.OnClickListener() {
                @Override public void onClick(View v) { dismissMiniList(); }
            });
            head.addView(closeBtn, new LinearLayout.LayoutParams(dp(20), dp(20)));
            col.addView(head, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, headH));
            /* 20261109：原来分隔线挂在横向 head 里（宽被压成 0，实际看不见）→ 移出来单独一条 */
            View div = new View(getContext());
            div.setBackgroundColor(lineColor);
            col.addView(div, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)));

            // 行（正文可滚动，对应软件内 .bm-fml-body overflow-y:auto）
            android.widget.ScrollView body = new android.widget.ScrollView(getContext());
            body.setVerticalScrollBarEnabled(false);
            body.setFillViewport(false);
            LinearLayout rows = new LinearLayout(getContext());
            rows.setOrientation(LinearLayout.VERTICAL);
            body.addView(rows, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
            col.addView(body, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, bodyH));

            if (miniPlaylist.isEmpty()) {
                TextView empty = makeText(11, dimColor, false);
                empty.setText("暂无播放列表");
                empty.setGravity(Gravity.CENTER);
                empty.setPadding(dp(10), dp(14), dp(10), dp(14));
                rows.addView(empty, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
            } else {
                for (int i = 0; i < miniPlaylist.size(); i++) {
                    JSObject s = miniPlaylist.get(i);
                    final int idx = i;
                    String name = optStr(s, "name", "");
                    String art = optStr(s, "artist", "");
                    String pic = optStr(s, "pic", "");

                    LinearLayout row = new LinearLayout(getContext());
                    row.setGravity(Gravity.CENTER_VERTICAL);
                    row.setPadding(dp(8), dp(4), dp(8), dp(4));
                    if (i == miniPlayIndex) {
                        GradientDrawable onBg = new GradientDrawable();
                        onBg.setColor(isGlass ? 0x2EA78BFA : 0x33A78BFA);
                        row.setBackground(onBg);
                    }

                    // 封面缩略图
                    FrameLayout cover = new FrameLayout(getContext());
                    GradientDrawable covBg = new GradientDrawable();
                    covBg.setCornerRadius(dp(5));
                    covBg.setColor(isGlass ? 0x14FFFFFF : (0x142A2A28));
                    cover.setBackground(covBg);
                    Bitmap cb = decodeDataUrl(pic, 64);
                    if (cb != null) {
                        ImageView iv = new ImageView(getContext());
                        iv.setScaleType(ImageView.ScaleType.CENTER_CROP);
                        iv.setImageBitmap(cb);
                        cover.setOutlineProvider(new ViewOutlineProvider() {
                            @Override public void getOutline(View view, android.graphics.Outline outline) {
                                try { outline.setRoundRect(0, 0, view.getWidth(), view.getHeight(), dp(5)); } catch (Throwable t) {}
                            }
                        });
                        cover.setClipToOutline(true);
                        cover.addView(iv, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                    } else {
                        TextView ph = makeText(12, dimColor, false);
                        ph.setText("♪");
                        ph.setGravity(Gravity.CENTER);
                        cover.addView(ph, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                    }
                    row.addView(cover, new LinearLayout.LayoutParams(dp(28), dp(28)));

                    // 歌名 + 歌手
                    LinearLayout inf = new LinearLayout(getContext());
                    inf.setOrientation(LinearLayout.VERTICAL);
                    inf.setPadding(dp(8), 0, 0, 0);
                    TextView nm = makeText(12, i == miniPlayIndex ? accentColor : inkColor, false);
                    nm.setText(name);
                    nm.setSingleLine(true);
                    nm.setEllipsize(android.text.TextUtils.TruncateAt.END);
                    inf.addView(nm);
                    TextView ar = makeText(10, dimColor, false);
                    ar.setText(art);
                    ar.setSingleLine(true);
                    ar.setEllipsize(android.text.TextUtils.TruncateAt.END);
                    inf.addView(ar);
                    row.addView(inf, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

                    /* 20261113c：行尾按钮（两态）
                       常态 = ★ 加入音乐库；编辑态（轻点标题栏进入）= 小号 ✕ 从列表移除。
                       用户原话：「正常后面就只有添加到音乐库这个按钮」「删除的按钮必须是我
                       点击了播放列表上方的那个导航栏之后才能够删除」「做的小一点点」。 */
                    IconBtn actBtn = new IconBtn(getContext(),
                            miniListEditMode ? ICONS_CLOSE : ICONS_STAR,
                            miniListEditMode ? 0xFFC06A5A : dimColor,
                            dp(miniListEditMode ? 18 : 20),
                            miniListEditMode ? 5.2f : 6.4f,
                            0x00000000);
                    actBtn.setContentDescription(miniListEditMode ? "从列表移除" : "加入音乐库");
                    actBtn.setOnClickListener(new View.OnClickListener() {
                        @Override public void onClick(View v) {
                            JSObject d = new JSObject();
                            d.put("index", idx);
                            if (miniListEditMode) {
                                fireJsEvent("onRemove", d);
                                /* 本地先移除并重画，不等 JS 回调（外部悬浮窗下 App 可能在后台，
                                   来回一趟会明显迟滞）；JS 侧收到 onRemove 后会做真正的列表维护。 */
                                try { if (idx >= 0 && idx < miniPlaylist.size()) miniPlaylist.remove(idx); } catch (Throwable t) {}
                                if (miniPlayIndex >= miniPlaylist.size()) miniPlayIndex = miniPlaylist.size() - 1;
                                dismissMiniList();
                                try { showMiniList(); } catch (Throwable t) {}
                            } else {
                                fireJsEvent("onFavorite", d);
                                // 乐观反馈：图标立刻变暗一点表示已加入，JS 写入音乐库
                                try { actBtn.setAlpha(0.5f); } catch (Throwable t) {}
                            }
                        }
                    });
                    row.addView(actBtn, new LinearLayout.LayoutParams(dp(26), dp(26)));

                    row.setOnClickListener(new View.OnClickListener() {
                        @Override public void onClick(View v) {
                            JSObject data = new JSObject();
                            data.put("index", idx);
                            fireJsEvent("onSelect", data);
                            /* 20261109 对齐软件内：选歌后小窗「不关闭」，只把高亮换到新行。
                               重开时沿用上次拖到的位置（miniListX/Y），不会跳回默认位置。 */
                            miniPlayIndex = idx;
                            dismissMiniList();
                            try { if (miniListPanel == null) showMiniList(); } catch (Throwable t) {}
                        }
                    });
                    rows.addView(row, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, itemH));
                }
            }

            panel.addView(col, new FrameLayout.LayoutParams(listW, listH));

            /* 20261109 真机修复（用户明确要求「真实唤出原生播放列表悬浮窗，可拖可关，
               和软件内一致」）：
               原实现把面板作为 overlayRoot 的子 View、用负 margin 浮在卡片上方 —— 但 form=2 时
               窗口被 applyCardWindowSize() 钉死成卡片大小，窗口外的东西 WindowManager 根本不绘制，
               点了等于没点（列表永远看不见）。
               现有两条路都不走，改成【独立系统悬浮窗】：
                 · 自己一个 WindowManager 窗口（TYPE_APPLICATION_OVERLAY），
                   不再受卡片窗口尺寸/裁剪约束；
                 · 默认贴在卡片右侧（右侧放不下自动翻到左侧），位置离屏自动钳制；
                 · 头部可拖动、右上角 ✕ 可关闭，行为与软件内播放列表面板一致。 */
            int baseW0 = getOverlayWidth();
            int baseX = (layoutParams != null) ? layoutParams.x : dp(24);
            int baseY = (layoutParams != null) ? layoutParams.y : dp(160);
            android.util.DisplayMetrics dmW = android.content.res.Resources.getSystem().getDisplayMetrics();
            int lx = baseX + baseW0 + dp(8);
            if (lx + listW > dmW.widthPixels) lx = Math.max(0, baseX - listW - dp(8));   // 右边放不下 → 挪到左边
            int ly = Math.max(0, Math.min(baseY, dmW.heightPixels - listH - dp(8)));
            /* 20261109：把整块钳进屏幕（与软件内 6px 边距一致），
               并且如果玩家上次拖动过，就沿用上次的位置而不是跳回默认位。 */
            int margin = dp(6);
            if (miniListX != Integer.MIN_VALUE) {
                lx = Math.max(margin, Math.min(dmW.widthPixels - listW - margin, miniListX));
                ly = Math.max(margin, Math.min(dmW.heightPixels - listH - margin, miniListY));
            } else {
                lx = Math.max(margin, Math.min(dmW.widthPixels - listW - margin, lx));
                ly = Math.max(margin, Math.min(dmW.heightPixels - listH - margin, ly));
            }

            int winType = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                    : WindowManager.LayoutParams.TYPE_PHONE;
            miniListParams = new WindowManager.LayoutParams(
                    listW, listH, winType,
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                    PixelFormat.TRANSLUCENT);
            miniListParams.gravity = Gravity.TOP | Gravity.START;
            miniListParams.x = lx;
            miniListParams.y = ly;
            windowManager.addView(panel, miniListParams);
            miniListPanel = panel;

            // 表头作为拖动手柄，整个迷你列表可拖动（独立于悬浮窗）
            // 20261106 完善：加边界钳制（避免拖出屏幕看不见）+ 关闭按钮不触发拖动
            head.setOnTouchListener(new View.OnTouchListener() {
                float lastX = 0, lastY = 0;
                boolean dragging = false;
                @Override public boolean onTouch(View v, android.view.MotionEvent e) {
                    switch (e.getActionMasked()) {
                        case android.view.MotionEvent.ACTION_DOWN:
                            /* 20261109 真机隐患修复：原来无条件 return true，表头把触摸吃掉了，
                               子控件（✕ 关闭）永远收不到点击 → 列表关不掉。
                               现在先判断落点是否在 ✕ 上：是则不拦截，交给 closeBtn 自己处理。 */
                            dragging = false;
                            try {
                                if (closeBtn != null) {
                                    float[] loc = new float[2];
                                    loc[0] = e.getX(); loc[1] = e.getY();
                                    float cx = closeBtn.getLeft() + closeBtn.getWidth() / 2f;
                                    float cy = closeBtn.getTop() + closeBtn.getHeight() / 2f;
                                    float hit = Math.max(closeBtn.getWidth(), dp(36)) / 2f;
                                    if (Math.abs(loc[0] - cx) < hit && Math.abs(loc[1] - cy) < hit) {
                                        return false;   // 点在关闭按钮上 → 不拦截
                                    }
                                }
                            } catch (Throwable t) {}
                            lastX = e.getRawX(); lastY = e.getRawY();
                            return true;
                        case android.view.MotionEvent.ACTION_MOVE: {
                            float dx = e.getRawX() - lastX;
                            float dy = e.getRawY() - lastY;
                            lastX = e.getRawX(); lastY = e.getRawY();
                            if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return true;   // 微小抖动不视为拖动
                            dragging = true;
                            /* 20261109：列表改成独立系统悬浮窗后，拖动直接改它自己的
                               WindowManager.LayoutParams（不再动 overlayRoot 的 margin）——
                               头部按住即可把列表拖到任意位置，和软件内浮窗手感一致。 */
                            if (miniListParams != null) {
                                miniListParams.x += (int) dx;
                                miniListParams.y += (int) dy;
                                android.util.DisplayMetrics dm = android.content.res.Resources.getSystem().getDisplayMetrics();
                                /* 20261109：整块不出屏（与软件内 6px 边距一致），别留半截在屏幕外 */
                                int mg = dp(6);
                                miniListParams.x = Math.max(mg, Math.min(dm.widthPixels - listW - mg, miniListParams.x));
                                miniListParams.y = Math.max(mg, Math.min(dm.heightPixels - listH - mg, miniListParams.y));
                                try { windowManager.updateViewLayout(panel, miniListParams); } catch (Throwable t) {}
                            }
                            return true;
                        }
                        case android.view.MotionEvent.ACTION_UP:
                        case android.view.MotionEvent.ACTION_CANCEL:
                            // 未发生拖动时（纯点击），返回 false 让 closeBtn 的 click 正常触发
                            if (dragging && miniListParams != null) {
                                miniListX = miniListParams.x;
                                miniListY = miniListParams.y;   // 记住位置，下次打开沿用
                            }
                            /* 20261113c：轻点标题栏（没有拖动）→ 切换编辑态，
                               行尾由 ★ 换成小号 ✕；再点一次回常态。软件内那张大面板同款逻辑。 */
                            if (!dragging && e.getActionMasked() == android.view.MotionEvent.ACTION_UP) {
                                try {
                                    if (miniListParams != null) { miniListX = miniListParams.x; miniListY = miniListParams.y; }
                                    miniListEditMode = !miniListEditMode;
                                    dismissMiniList();
                                    showMiniList();
                                } catch (Throwable t) {}
                                return true;
                            }
                            dragging = false;
                            return false;
                    }
                    return false;
                }
            });
        } catch (Throwable t) {}
    }

    private int getOverlayWidth() {
        if (overlayRoot == null) return dp(280);
        int w = overlayRoot.getWidth();
        return w > 0 ? w : dp(280);
    }

    /* 20261109：当前悬浮窗窗口高度（form=2 时 = 卡片实际尺寸）。
       供「播放列表抽屉」撑窗时算基准高度，避免把卡片本身撑变形。 */
    private int getOverlayHeight() {
        if (overlayRoot == null) return dp(320);
        int h = overlayRoot.getHeight();
        return h > 0 ? h : dp(320);
    }

    private void dismissMiniList() {
        try {
            if (miniListPanel != null && windowManager != null) {
                windowManager.removeView(miniListPanel);   // 20261109：列表已是独立系统悬浮窗，直接移除窗口
            } else if (miniListPanel != null && miniListPanel.getParent() != null) {
                ((ViewGroup) miniListPanel.getParent()).removeView(miniListPanel);
            }
        } catch (Throwable t) {}
        miniListPanel = null;
        miniListParams = null;
    }

    private String optStr(JSObject o, String key, String def) {
        try {
            String v = o.getString(key);
            return v != null ? v : def;
        } catch (Throwable t) { return def; }
    }

    /* ============ 刷新 UI ============ */

    private void refreshAll() {
        if (overlayRoot == null) return;
        try {
            boolean hasCover = coverBmp != null;
            if (dotCover != null) {
                if (hasCover) {
                    /* 20261111：同一张 Bitmap 不重复 setImageBitmap —— 每次设置都会让
                       图片重新上传 GPU 纹理，而全量推送时封面引用根本没变。
                       用 tag 记「已应用的 Bitmap」，形态重建后 tag 为空，自然会重设一次。 */
                    if (dotCover.getTag() != coverBmp) { dotCover.setImageBitmap(coverBmp); dotCover.setTag(coverBmp); }
                    dotCover.setVisibility(View.VISIBLE);
                }
                else dotCover.setVisibility(View.GONE);
            }
            if (dotPlaceholder != null) dotPlaceholder.setVisibility(hasCover ? View.GONE : View.VISIBLE);
            if (cardCover != null) {
                if (hasCover) {
                    if (cardCover.getTag() != coverBmp) { cardCover.setImageBitmap(coverBmp); cardCover.setTag(coverBmp); }
                    cardCover.setVisibility(View.VISIBLE);
                }
                else cardCover.setVisibility(View.GONE);
            }
            if (cardCoverPlaceholder != null) cardCoverPlaceholder.setVisibility(hasCover ? View.GONE : View.VISIBLE);

            String t = title != null && title.length() > 0 ? title : "未在播放";
            String a = artist != null && artist.length() > 0 ? artist : "—";
            if (miniTitle != null) miniTitle.setText(t);
            if (miniArtist != null) miniArtist.setText(a);
            if (cardTitle != null) cardTitle.setText(t);
            if (cardArtist != null) cardArtist.setText(a);

            // 20261105：逐句歌词渲染（有 lyricTexts 时显示滚动区，隐藏单行；否则单行显示当前句/暂无歌词）
            // 20261223：mini 单行歌词与 card「暂无歌词」统一由 renderLyricLines 设置
            //           （mini 要优先显示中文译文，不能在这里直接塞 curLyric 原文）
            renderLyricLines();

            if (cardTogetherTime != null) cardTogetherTime.setText(togetherText != null ? togetherText : "");
            if (cardEndBtn != null) cardEndBtn.setVisibility(together ? View.VISIBLE : View.GONE);

            String taName = charName != null && charName.length() > 0 ? charName : "TA";
            setAvatarBitmap(miniAvMine, myAvatarBmp, myName);
            setAvatarBitmap(miniAvTa, charAvatarBmp, taName);
            setAvatarBitmap(cardAvMine, myAvatarBmp, myName);
            setAvatarBitmap(cardAvTa, charAvatarBmp, taName);

            refreshPpIcons();
            refreshModeIcon();
            updateProgressUi();
        } catch (Throwable t) {}
    }

    /* 20261105：逐句歌词渲染——高亮当前句 + 滚动居中，复刻软件内滚动歌词
       20261119（玩家要求「歌词要带翻译」）：双语歌词同一时间戳有「原文 + 译文」两行，
       高亮必须整组一起亮。原来只亮 active 一行（时间戳相同取最后一条），
       表现为「原文灰、只有译文亮」，看着像把原文丢了。
       20261223（玩家反馈三连修）：
         ① 二级 mini 的单行歌词在有翻译时优先显示中文译文行（以前取组首=原文）；
         ② 歌词框固定 100dp、两种状态叠放，无歌词时不再把 ScrollView 收起导致整块塌陷；
         ③ 居中改由「文本上下各加半个框高留白 + scrollTo」实现，首句/末句也能停在正中，
            不会再因为内容不够长而贴顶/贴底。 */
    private void renderLyricLines() {
        try {
            boolean hasLines = lyricTexts != null && !lyricTexts.isEmpty();
            if (!hasLines) {
                /* 无逐句歌词：ScrollView 只藏不撤（INVISIBLE 保留占位），容器高度不变；
                   「暂无歌词」/ 单行当前句居中显示。 */
                if (cardLyricScroll != null) cardLyricScroll.setVisibility(View.INVISIBLE);
                if (cardLyric != null) {
                    String t = lyric != null ? lyric : "";
                    if (t.length() == 0) t = "暂无歌词";
                    if (!t.equals(String.valueOf(cardLyric.getText()))) cardLyric.setText(t);
                    cardLyric.setVisibility(View.VISIBLE);
                }
                if (miniLyric != null) {
                    String t = lyric != null ? lyric : "";
                    if (t.length() == 0) t = "暂无歌词";
                    if (!t.equals(String.valueOf(miniLyric.getText()))) miniLyric.setText(t);
                }
                return;
            }
            if (cardLyricScroll != null) cardLyricScroll.setVisibility(View.VISIBLE);
            if (cardLyric != null) cardLyric.setVisibility(View.GONE);

            int active = lyricActiveIdxForPosition();
            // 向前后扩到「同一时间戳」的整组（原文 + 译文）
            int s = active, e = active;
            try {
                if (active >= 0) {
                    float t0 = lyricTimes.get(active)[0];
                    while (s > 0 && Math.abs(lyricTimes.get(s - 1)[0] - t0) < 0.001f) s--;
                    while (e + 1 < lyricTimes.size() && e + 1 < lyricTexts.size()
                            && Math.abs(lyricTimes.get(e + 1)[0] - t0) < 0.001f) e++;
                }
            } catch (Throwable t) { s = active; e = active; }

            /* 二级 mini 单行歌词（20261223）：随高亮句同步；同一组里优先中文译文行，
               没有中文（纯外文无翻译 / 原文本来就是中文）才用组首原文。
               放在早退之前，保证 mini 第一次渲染、以及只推 position 的心跳也能跟上。 */
            if (miniLyric != null) {
                String cur = "";
                int gs = s >= 0 ? s : 0;
                if (gs < lyricTexts.size()) {
                    int ge = Math.min(Math.max(e, gs), lyricTexts.size() - 1);
                    for (int i = ge; i >= gs; i--) {
                        if (hasCjk(lyricTexts.get(i))) { cur = lyricTexts.get(i); break; }
                    }
                    if (cur.length() == 0) cur = lyricTexts.get(gs);
                }
                if (!cur.equals(String.valueOf(miniLyric.getText()))) miniLyric.setText(cur);
            }

            if (cardLyricLines == null) return;
            /* 20261111 主线程减负：同一组就原地返回 ——
               此前无论高亮句有没有变，每次心跳（500ms）都会把整段歌词重拼成
               SpannableString、逐行 setSpan、再 setText 触发一次 layout。 */
            if (active == lyricActiveIdx && s == lyricActiveStart && e == lyricActiveEnd) {
                // 同一组也兜一次居中：切回三级卡 / 框高刚变化时，框内留白与滚动位置要重新就位
                if (cardLyricScroll != null && cardLyricScroll.getHeight() > 0) {
                    int hh = cardLyricScroll.getHeight();
                    if (lyricViewportH != hh || cardLyricLines.getPaddingTop() != hh / 2) {
                        centerLyricOn(s >= 0 ? s : 0, s >= 0 ? e : 0, 0);
                    }
                }
                return;
            }
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < lyricTexts.size(); i++) {
                if (i > 0) sb.append('\n');
                sb.append(lyricTexts.get(i));
            }
            android.text.SpannableString ss = new android.text.SpannableString(sb.toString());
            int offset = 0;
            for (int i = 0; i < lyricTexts.size(); i++) {
                String line = lyricTexts.get(i);
                int len = line.length();
                if (s >= 0 && i >= s && i <= e) {
                    ss.setSpan(new android.text.style.ForegroundColorSpan(themeLyricActive), offset, offset + len, android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                    ss.setSpan(new android.text.style.StyleSpan(android.graphics.Typeface.BOLD), offset, offset + len, android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                    /* 译文行（整组的第二行起）小一号，和原文一眼分得开 */
                    if (i > s) {
                        ss.setSpan(new android.text.style.RelativeSizeSpan(0.86f), offset, offset + len, android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                    }
                }
                offset += len + 1;   // +1 换行
            }
            cardLyricLines.setText(ss);
            lyricActiveIdx = active;
            lyricActiveStart = s;
            lyricActiveEnd = e;
            // 居中到当前组：前奏（active=-1）时也把第一句放正中，不残留旧滚动位置
            centerLyricOn(s >= 0 ? s : 0, s >= 0 ? e : 0, 0);
        } catch (Throwable t) {}
    }

    /* 是否含中文（判断双语组里的译文行） */
    private static boolean hasCjk(String s) {
        if (s == null) return false;
        for (int i = 0; i < s.length(); i++) {
            char ch = s.charAt(i);
            if (ch >= '\u4e00' && ch <= '\u9fff') return true;
        }
        return false;
    }

    /* 20261223：歌词滚动框高度变化（首次排版/切入三级卡/缩放）时重新就位 */
    private void onLyricViewportChanged() {
        try {
            if (cardLyricScroll == null || cardLyricLines == null) return;
            int h = cardLyricScroll.getHeight();
            if (h <= 0 || lyricTexts == null || lyricTexts.isEmpty()) return;
            int a = lyricActiveIdxForPosition();
            int s = a >= 0 ? a : 0, e = s;
            if (a >= 0) {
                try {
                    float t0 = lyricTimes.get(a)[0];
                    while (s > 0 && Math.abs(lyricTimes.get(s - 1)[0] - t0) < 0.001f) s--;
                    while (e + 1 < lyricTimes.size() && e + 1 < lyricTexts.size()
                            && Math.abs(lyricTimes.get(e + 1)[0] - t0) < 0.001f) e++;
                } catch (Throwable t) { s = a; e = a; }
            }
            centerLyricOn(s, e, 0);
        } catch (Throwable t) {}
    }

    /* 20261119 初版 / 20261223 重写：把当前句（双语时整组）放到歌词框正中。
       旧写法没有上下留白：首句和末句滚不到中间（ScrollView 最多只能滚到 0 或末尾），
       于是玩家看到歌词「有时跑到最上面、有时跑到最下面」。
       现在给 cardLyricLines 上下各加「半个框高」padding（首尾行也能滑到正中），
       并用 scrollTo 即时定位（smoothScrollTo 在 500ms 心跳下会滞后、排队）。
       高度 / layout 未就绪时短延迟重试（最多 5 次 × 100ms）。 */
    private void centerLyricOn(final int sIdx, final int eIdx, final int retry) {
        try {
            if (cardLyricScroll == null || cardLyricLines == null) return;
            if (sIdx < 0 || sIdx >= lyricTexts.size()) return;
            final int h = cardLyricScroll.getHeight();
            android.text.Layout layout = cardLyricLines.getLayout();
            if (h <= 0 || layout == null || cardLyricLines.getLineCount() <= sIdx) {
                if (retry < 5) {
                    cardLyricScroll.postDelayed(new Runnable() {
                        @Override public void run() { centerLyricOn(sIdx, eIdx, retry + 1); }
                    }, 100);
                }
                return;
            }
            final int half = h / 2;
            if (lyricViewportH != h || cardLyricLines.getPaddingTop() != half) {
                lyricViewportH = h;
                cardLyricLines.setPadding(0, half, 0, half);
                // padding 改动会触发重新排版：稍等一帧按最新 layout 再定位一次
                cardLyricScroll.postDelayed(new Runnable() {
                    @Override public void run() { centerLyricOn(sIdx, eIdx, retry + 1); }
                }, 60);
                return;
            }
            int padTop = cardLyricLines.getPaddingTop();
            int lineTop = padTop + layout.getLineTop(sIdx);
            int last = Math.min(Math.max(eIdx, sIdx), cardLyricLines.getLineCount() - 1);
            int lineBottom = padTop + layout.getLineBottom(last);
            int target = Math.max(0, (lineTop + lineBottom) / 2 - half);
            cardLyricScroll.scrollTo(0, target);
        } catch (Throwable t) {}
    }

    /* 按当前进度算当前高亮句下标 */
    private int lyricActiveIdxForPosition() {
        int active = -1;
        try {
            float pos = lyricPosSec();
            for (int i = 0; i < lyricTimes.size() && i < lyricTexts.size(); i++) {
                float t = lyricTimes.get(i)[0];
                if (t <= pos) active = i; else break;
            }
        } catch (Throwable t) {}
        return active;
    }

    /* 20261111：歌词高亮专用位置（秒，带小数）。
       整数位取 JS 下发的真实位置，再补「距上次推送过了多久」的亚秒余量——
       因为 JS 的 position 是 Math.floor 的整数，补上这段 elapsed 恰好还原真实播放位置，
       两次心跳之间高亮也能按秒走，不会再固定慢一句。
       心跳每 500ms 一次，所以 1.5 秒内才补；JS 断流（挂后台/页面销毁）后不补，交给 tick 自推。 */
    private float lyricPosSec() {
        float pos = (float) positionSecD;
        try {
            if (playing && !seeking) {
                long dt = SystemClock.elapsedRealtime() - lastJsPushElapsed;
                if (dt > 0 && dt < 1500) pos += dt / 1000f;
            }
            if (durationSec > 0 && pos > durationSec) pos = durationSec;
        } catch (Throwable t) {}
        return pos;
    }

    private void refreshPpIcons() {
        try {
            if (ppBtn != null) ppBtn.setIcon(playing ? ICONS_PAUSE : ICONS_PLAY);
            if (miniPpBtn != null) miniPpBtn.setIcon(playing ? ICONS_PAUSE : ICONS_PLAY);
        } catch (Throwable t) {}
    }

    private void refreshModeIcon() {
        try {
            if (modeBtn == null) return;
            String icon;
            if ("shuffle".equals(playMode)) icon = "M2.5 7h3.2c2.2 0 3.2 1.4 4.8 5s2.6 5 4.8 5h1.2M2.5 17h3.2c1 0 1.7-.3 2.4-.9l3-2.4M16.5 5.5L21 7l-1.5 4.5M16.5 15L21 17l-1.5 4.5";
            /* 20261109：单曲循环必须有辨识度 —— 原来 one 和 order 共用同一个 repeat 图标，
               玩家点完三档发现"图标永远是那个圈"，自然判定按钮坏了。这里给 one 叠一个居中的「1」。 */
            else if ("one".equals(playMode)) icon = ICONS_REPEAT + "M11.4 10v4M11.4 10l-1 .85";
            else if ("once".equals(playMode)) icon = "M4.5 12h13M14 6.5l3.5 5.5L14 17.5";
            else icon = ICONS_REPEAT;   // order：列表循环
            modeBtn.setIcon(icon);
        } catch (Throwable t) {}
    }

    private void updateProgressUi() {
        try {
            /* 20261111：三项都加判等。原先位置没变也照写 setText / setTranslationX，
               暂停时同样每秒 2 次全量重绘。 */
            if (progCurText != null && positionSec != lastProgSec) {
                progCurText.setText(fmtDur(positionSec));
                lastProgSec = positionSec;
            }
            if (progDurText != null && durationSec != lastProgDur) {
                progDurText.setText(fmtDur(durationSec));
                lastProgDur = durationSec;
            }
            if (progressThumb != null) {
                View parent = (View) progressThumb.getParent();
                float trackW = parent != null ? parent.getWidth() - dp(16) : 0;
                float tx = 0f;
                if (trackW > 0 && durationSec > 0) {
                    float ratio = Math.max(0f, Math.min(1f, (float) positionSec / durationSec));
                    tx = trackW * ratio;
                }
                if (Float.isNaN(lastProgThumbX) || Math.abs(tx - lastProgThumbX) > 0.5f) {
                    progressThumb.setTranslationX(tx);
                    lastProgThumbX = tx;
                }
            }
        } catch (Throwable t) {}
    }

    /* ============ 三形态切换 ============ */

    private void switchForm(int f) {
        form = f;
        if (overlayRoot == null || layoutParams == null || windowManager == null) return;
        try {
            if (dotView != null) dotView.setVisibility(f == 0 ? View.VISIBLE : View.GONE);
            if (miniView != null) miniView.setVisibility(f == 1 ? View.VISIBLE : View.GONE);
            if (cardView != null) cardView.setVisibility(f == 2 ? View.VISIBLE : View.GONE);
            if (f == 2) {
                applyCardWindowSize();
                /* 20261223：切入三级卡后按新框高把当前句重新放回正中（dot/mini 隐藏态下高度是 0） */
                if (overlayRoot != null) {
                    overlayRoot.postDelayed(new Runnable() {
                        @Override public void run() { lyricViewportH = 0; onLyricViewportChanged(); }
                    }, 60);
                }
            } else {
                layoutParams.width = WindowManager.LayoutParams.WRAP_CONTENT;
                layoutParams.height = WindowManager.LayoutParams.WRAP_CONTENT;
                windowManager.updateViewLayout(overlayRoot, layoutParams);
                /* 20261223：切到 1 号圆点 / 2 号长条后窗口尺寸变小，如果之前拖在屏幕右缘/底缘，
                   新窗会有一部分甚至整块落在屏外 —— 玩家看到的就是「二级悬浮窗不显示」。
                   等它排版完，把窗口收回屏幕内。 */
                if (f == 1) {
                    overlayRoot.postDelayed(new Runnable() {
                        @Override public void run() { clampCurrentWindow(); }
                    }, 80);
                }
            }
        } catch (Throwable t) {}
    }

    /* 20261223：按当前真实测量尺寸把悬浮窗收回屏幕内（WRAP_CONTENT 形态用） */
    private void clampCurrentWindow() {
        try {
            if (overlayRoot == null || layoutParams == null || windowManager == null) return;
            int w = overlayRoot.getWidth();
            int h = overlayRoot.getHeight();
            if (w <= 0 || h <= 0) return;
            android.util.DisplayMetrics dm = android.content.res.Resources.getSystem().getDisplayMetrics();
            boolean moved = false;
            if (layoutParams.x + w > dm.widthPixels) { layoutParams.x = Math.max(0, dm.widthPixels - w); moved = true; }
            if (layoutParams.y + h > dm.heightPixels) { layoutParams.y = Math.max(0, dm.heightPixels - h); moved = true; }
            if (layoutParams.x < 0) { layoutParams.x = 0; moved = true; }
            if (layoutParams.y < 0) { layoutParams.y = 0; moved = true; }
            if (moved) windowManager.updateViewLayout(overlayRoot, layoutParams);
        } catch (Throwable t) {}
    }

    private void collapseFloat() {
        try {
            switchForm(0);
            fireJsEvent("onCollapse", new JSObject());
        } catch (Throwable t) {}
    }

    private void applyCardWindowSize() {
        applyCardWindowSize(true);
    }

    private void applyCardWindowSize(boolean repost) {
        try {
            if (overlayRoot == null || layoutParams == null || windowManager == null || cardView == null) return;
            int w = (int) (cardNaturalW * cardScale);
            int h = (int) (cardNaturalH * cardScale);
            layoutParams.width = w;
            layoutParams.height = h;
            clampToScreen();
            if (cardView != null) {
                FrameLayout.LayoutParams hostLp = (FrameLayout.LayoutParams) cardView.getLayoutParams();
                if (hostLp == null) hostLp = new FrameLayout.LayoutParams(w, h);
                hostLp.width = w;
                hostLp.height = h;
                cardView.setLayoutParams(hostLp);
                View inner = cardView.getChildAt(0);
                if (inner != null) {
                    inner.setScaleX(cardScale);
                    inner.setScaleY(cardScale);
                }
            }
            windowManager.updateViewLayout(overlayRoot, layoutParams);
            if (repost && overlayRoot != null) {
                final View rootRef = overlayRoot;
                rootRef.post(new Runnable() {
                    @Override public void run() {
                        try { if (form == 2) applyCardWindowSize(false); } catch (Throwable t) {}
                    }
                });
            }
        } catch (Throwable t) {}
    }

    private void clampToScreen() {
        try {
            if (layoutParams == null) return;
            android.util.DisplayMetrics dm = android.content.res.Resources.getSystem().getDisplayMetrics();
            if (layoutParams.width > 0 && layoutParams.x + layoutParams.width > dm.widthPixels) {
                layoutParams.x = Math.max(0, dm.widthPixels - layoutParams.width);
            }
            if (layoutParams.height > 0 && layoutParams.y + layoutParams.height > dm.heightPixels) {
                layoutParams.y = Math.max(0, dm.heightPixels - layoutParams.height);
            }
            if (layoutParams.x < 0) layoutParams.x = 0;
            if (layoutParams.y < 0) layoutParams.y = 0;
        } catch (Throwable t) {}
    }

    /* ============ 手势：拖动 + 三形态切换 + 双击回应用 ============ */

    private void bindRootGesture(View root) {
        root.setOnTouchListener(new View.OnTouchListener() {
            float startX = 0, startY = 0, touchX = 0, touchY = 0;
            boolean dragging = false;
            long lastUpTime = 0;
            float lastUpX = 0, lastUpY = 0;
            Runnable pendingSingleTap = null;

            @Override
            public boolean onTouch(View v, MotionEvent e) {
                try {
                    switch (e.getAction()) {
                        case MotionEvent.ACTION_DOWN:
                            // 20261106：若按下点落在「进度条 trackWrap」或「可滚动歌词区」上，
                            // 放行（return false）让子视图自己处理，否则进度条拖不动、歌词滚不动。
                            if (isOnInteractiveChild(e)) return false;
                            startX = layoutParams.x;
                            startY = layoutParams.y;
                            touchX = e.getRawX();
                            touchY = e.getRawY();
                            dragging = false;
                            return true;
                        case MotionEvent.ACTION_MOVE: {
                            float dx = e.getRawX() - touchX;
                            float dy = e.getRawY() - touchY;
                            if (!dragging && Math.abs(dx) < 4 && Math.abs(dy) < 4) return true;
                            dragging = true;
                            if (pendingSingleTap != null) { root.removeCallbacks(pendingSingleTap); pendingSingleTap = null; }
                            layoutParams.x = (int) (startX + dx);
                            layoutParams.y = (int) (startY + dy);
                            try { windowManager.updateViewLayout(overlayRoot, layoutParams); } catch (Throwable t2) {}
                            return true;
                        }
                        case MotionEvent.ACTION_UP: {
                            if (dragging) { lastUpTime = 0; return true; }
                            long now = SystemClock.elapsedRealtime();
                            boolean isDouble = (now - lastUpTime) < 300
                                    && Math.abs(e.getRawX() - lastUpX) < dp(8)
                                    && Math.abs(e.getRawY() - lastUpY) < dp(8);
                            if (isDouble) {
                                if (pendingSingleTap != null) { root.removeCallbacks(pendingSingleTap); pendingSingleTap = null; }
                                lastUpTime = 0;
                                bringAppToFront();
                                return true;
                            }
                            lastUpTime = now;
                            lastUpX = e.getRawX();
                            lastUpY = e.getRawY();
                            pendingSingleTap = new Runnable() {
                                @Override public void run() {
                                    pendingSingleTap = null;
                                    if (form == 0) switchForm(1);
                                    else if (form == 1) switchForm(2);
                                }
                            };
                            root.postDelayed(pendingSingleTap, 220);
                            return true;
                        }
                        default:
                            return true;
                    }
                } catch (Throwable t) {
                    return true;
                }
            }

            /* 判断按下点是否落在需要交互的子视图上（进度条 / 歌词滚动区） */
            private boolean isOnInteractiveChild(MotionEvent e) {
                try {
                    /* 20261223：只有三级卡（form==2）才存在可拖进度条 / 可滚歌词区。
                       旧逻辑只看子视图自身 visibility：收起成圆点/长条后，ScrollView 和进度条
                       仍报 VISIBLE、LocationOnScreen 还留着上次卡片的位置 → 圆点/长条正好落在
                       那片旧坐标里时，点击被当成「按在歌词区」直接放行，root 收不到点击，
                       形态永远切不过去（玩家看到的「二级悬浮窗不显示」）。 */
                    if (form != 2) return false;
                    if (progressTrackWrap != null && progressTrackWrap.getVisibility() == View.VISIBLE) {
                        int[] loc = new int[2];
                        progressTrackWrap.getLocationOnScreen(loc);
                        float x = e.getRawX(), y = e.getRawY();
                        if (x >= loc[0] && x <= loc[0] + progressTrackWrap.getWidth()
                                && y >= loc[1] && y <= loc[1] + progressTrackWrap.getHeight()) {
                            return true;
                        }
                    }
                    if (cardLyricScroll != null && cardLyricScroll.getVisibility() == View.VISIBLE) {
                        int[] loc = new int[2];
                        cardLyricScroll.getLocationOnScreen(loc);
                        float x = e.getRawX(), y = e.getRawY();
                        if (x >= loc[0] && x <= loc[0] + cardLyricScroll.getWidth()
                                && y >= loc[1] && y <= loc[1] + cardLyricScroll.getHeight()) {
                            return true;
                        }
                    }
                } catch (Throwable t) {}
                return false;
            }
        });
    }

    /* ============ 原生计时 ============ */

    private void startTicking() {
        stopTicking();
        try {
            tickStartElapsed = SystemClock.elapsedRealtime();
            tickBaseSec = positionSec;
            tickHandler = new Handler(Looper.getMainLooper());
            tickRunnable = new Runnable() {
                @Override
                public void run() {
                    try {
                        // 20261106 修复「进度条来回串」：JS 心跳每 500ms 推真实 position，原生 tick
                        //   每 1000ms 自推，两源交替写导致来回跳。现在 tick 自推前检查——
                        //   若 2.5 秒内收到过 JS position 推送，说明 JS 心跳在主导，原生不自推，
                        //   让 JS 心跳作为唯一进度源；JS 心跳中断（页面销毁/挂后台超时）才自推兜底。
                        boolean jsAlive = (SystemClock.elapsedRealtime() - lastJsPushElapsed) < 2500;
                        // 20261109 修复「后台歌词不滚」：去掉 durationSec>0 限制——
                        //   后台 JS 冻结时可能从未推过 duration，原先条件不满足就完全不自推，
                        //   歌词永远停在推送时那一句。duration 未知时仍可推进并刷新歌词高亮。
                        if (playing && !seeking && !jsAlive) {
                            positionSec = tickBaseSec + (int) ((SystemClock.elapsedRealtime() - tickStartElapsed) / 1000);
                            if (durationSec > 0 && positionSec >= durationSec) positionSec = durationSec;
                            positionSecD = positionSec;   /* 20261111：自推是整秒，精确位置跟着走 */
                            updateProgressUi();
                            // 20261105：进度推进时同步刷新歌词高亮/滚动
                            renderLyricLines();
                        }
                        if (form == 2 && layoutParams != null && overlayRoot != null) {
                            int wantW = (int) (cardNaturalW * cardScale);
                            int wantH = (int) (cardNaturalH * cardScale);
                            boolean off = layoutParams.width != wantW || layoutParams.height != wantH;
                            if (off) applyCardWindowSize(false);
                        }
                    } catch (Throwable t) {}
                    if (tickHandler != null) tickHandler.postDelayed(this, 1000);
                }
            };
            tickHandler.post(tickRunnable);
        } catch (Throwable t) {
            tickHandler = null;
            tickRunnable = null;
        }
    }

    private void stopTicking() {
        try {
            if (tickHandler != null && tickRunnable != null) tickHandler.removeCallbacks(tickRunnable);
        } catch (Throwable t) {}
        tickHandler = null;
        tickRunnable = null;
    }

    /* ============ 通用小部件 ============ */

    private TextView makeText(float sp, int color, boolean bold) {
        TextView tv = new TextView(getContext());
        tv.setTextColor(color);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        if (bold) tv.setTypeface(null, android.graphics.Typeface.BOLD);
        tv.setSingleLine(true);
        tv.setEllipsize(android.text.TextUtils.TruncateAt.END);
        return tv;
    }

    private FrameLayout makeAvatar(int sizePx, String name) {
        FrameLayout slot = new FrameLayout(getContext());
        GradientDrawable bg = new GradientDrawable();
        bg.setShape(GradientDrawable.OVAL);
        /* 20261206：头像底色改浅（软件内 .bm-float-avatar 底色是 --bm-ink-faint，不是主紫） */
        bg.setColor(0xFFE9E3D9);
        slot.setBackground(bg);
        slot.setOutlineProvider(new ViewOutlineProvider() {
            @Override
            public void getOutline(View view, android.graphics.Outline outline) {
                try { outline.setOval(0, 0, view.getWidth(), view.getHeight()); } catch (Throwable t) {}
            }
        });
        slot.setClipToOutline(true);
        TextView letter = new TextView(getContext());
        letter.setTag("bm-av-letter");
        letter.setTextColor(0xFF5A5348);
        letter.setTextSize(TypedValue.COMPLEX_UNIT_SP, Math.max(11, sizePx * 0.42f));
        letter.setGravity(Gravity.CENTER);
        letter.setText(name != null && name.length() > 0 ? String.valueOf(name.charAt(0)) : "?");
        slot.addView(letter, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        ImageView img = new ImageView(getContext());
        img.setTag("bm-av-img");
        img.setScaleType(ImageView.ScaleType.CENTER_CROP);
        img.setVisibility(View.GONE);
        slot.addView(img, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        return slot;
    }

    private void setAvatarBitmap(FrameLayout slot, Bitmap bmp, String name) {
        if (slot == null) return;
        try {
            ImageView img = slot.findViewWithTag("bm-av-img");
            TextView letter = slot.findViewWithTag("bm-av-letter");
            if (bmp != null && img != null) {
                /* 20261111：同一张 Bitmap 不重建 drawable（原来每次全量都造 4 个新 drawable） */
                if (avApplied.get(img) != bmp) {
                    RoundedBitmapDrawable rd = RoundedBitmapDrawableFactory.create(getContext().getResources(), bmp);
                    rd.setCircular(true);
                    img.setImageDrawable(rd);
                    avApplied.put(img, bmp);
                }
                img.setVisibility(View.VISIBLE);
                if (letter != null) letter.setVisibility(View.GONE);
            } else {
                if (img != null) img.setVisibility(View.GONE);
                if (letter != null) {
                    letter.setVisibility(View.VISIBLE);
                    letter.setText(name != null && name.length() > 0 ? String.valueOf(name.charAt(0)) : "?");
                }
            }
        } catch (Throwable t) {}
    }

    private Bitmap decodeDataUrl(String dataUrl, int maxPx) {
        try {
            if (dataUrl == null || dataUrl.length() < 24) return null;
            int comma = dataUrl.indexOf(',');
            String b64 = comma >= 0 ? dataUrl.substring(comma + 1) : dataUrl;
            byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
            if (bytes == null || bytes.length == 0) return null;
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(bytes, 0, bytes.length, o);
            int sample = 1;
            while (Math.max(o.outWidth, o.outHeight) / sample > maxPx) sample *= 2;
            BitmapFactory.Options o2 = new BitmapFactory.Options();
            o2.inSampleSize = sample;
            return BitmapFactory.decodeByteArray(bytes, 0, bytes.length, o2);
        } catch (Throwable t) {
            return null;
        }
    }

    /* ============ 事件 / 移除 / 回应用 ============ */

    private void fireJsEvent(String name, JSObject data) {
        try {
            final JSObject d = data != null ? data : new JSObject();
            if (getActivity() != null) {
                getActivity().runOnUiThread(new Runnable() {
                    @Override public void run() {
                        try { notifyListeners(name, d); } catch (Throwable t) {}
                    }
                });
            } else {
                try { notifyListeners(name, d); } catch (Throwable t) {}
            }
        } catch (Throwable t) {}
    }

    private void removeOverlay() {
        try {
            dismissMiniList();
            if (viewAttached && overlayRoot != null && windowManager != null) {
                windowManager.removeView(overlayRoot);
            }
        } catch (Throwable t) {}
        overlayRoot = null;
        viewAttached = false;
        windowManager = null;
        dotView = null; miniView = null; cardView = null;
        dotCover = null; dotPlaceholder = null;
        miniAvMine = null; miniAvTa = null; cardAvMine = null; cardAvTa = null;
        miniTitle = null; miniArtist = null; miniLyric = null;
        cardTitle = null; cardArtist = null; cardLyric = null;
        cardTogetherTime = null; cardEndBtn = null;
        cardCover = null; cardCoverPlaceholder = null;
        cardLyricScroll = null; cardLyricLines = null; lyricActiveIdx = -2;
        lyricViewportH = 0;
        modeBtn = null; listBtn = null; ppBtn = null; prevBtn = null; nextBtn = null;
        miniPpBtn = null; miniCollapseBtn = null; cardCollapseBtn = null;
        progressTrack = null; progressThumb = null; progCurText = null; progDurText = null;
        form = 0;
        cardScale = 1f;
        seeking = false;
    }

    private void bringAppToFront() {
        try {
            fireJsEvent("onEnterApp", new JSObject());
            // 20261109（用户定案「方案 A」）：双击回 App 时【不拆悬浮窗】。
            //   原先这里调 removeOverlay()：它把 WindowManager 里的浮层整套摘掉、控件引用置 null，
            //   而前端 onEnterApp 是空实现 → 结果就是「双击后小窗彻底消失，App 也没跳到音乐页」。
            //   方案 A：浮窗继续挂在系统层（回到 App 里也看得见那扇小窗），
            //   只有点「收起」或「结束一起听」才 removeOverlay()。
            android.app.ActivityManager am = (android.app.ActivityManager) getContext().getSystemService(Context.ACTIVITY_SERVICE);
            if (am != null) {
                java.util.List<android.app.ActivityManager.AppTask> tasks = null;
                try { tasks = am.getAppTasks(); } catch (Throwable t) { tasks = null; }
                if (tasks != null && !tasks.isEmpty()) {
                    try { tasks.get(0).moveToFront(); return; } catch (Throwable t) {}
                }
            }
            Intent launch = getContext().getPackageManager().getLaunchIntentForPackage(getContext().getPackageName());
            if (launch != null) {
                launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                        | Intent.FLAG_ACTIVITY_SINGLE_TOP
                        | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
                getContext().startActivity(launch);
            }
        } catch (Throwable t) {
            try {
                Toast.makeText(getContext(), "请从桌面点开「白日梦」继续", Toast.LENGTH_SHORT).show();
            } catch (Throwable t2) {}
        }
    }

    private String fmtDur(int s) {
        if (s < 0) s = 0;
        return String.format("%02d:%02d", s / 60, s % 60);
    }

    private int dp(float v) {
        return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getContext().getResources().getDisplayMetrics());
    }

    @Override
    protected void handleOnDestroy() {
        try {
            stopTicking();
            removeOverlay();
        } catch (Throwable t) {}
        super.handleOnDestroy();
    }
}
