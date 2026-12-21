package com.bairimeng.overlay;

import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Environment;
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

import androidx.core.graphics.drawable.RoundedBitmapDrawable;
import androidx.core.graphics.drawable.RoundedBitmapDrawableFactory;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 白日梦原生悬浮窗插件（系统层三形态悬浮窗，20261002cp 重写）。
 *
 * 三形态（与软件内模拟通话悬浮窗完全一致）：
 *   1号 小方块：角色头像（真实图片）+ 通话时长（竖排），点按展开 → 长条；
 *   长条     ：头像 + 名字 + 时长 + 双箭头(⤢) + 挂断按钮；
 *              点双箭头 → 悬浮窗2号；点挂断 → 通知 JS 挂断；点条身 → 缩回小方块；
 *   2号 大卡片：完整模拟通话界面——计时/名字/状态/大头像（紫描边），
 *              语音⇄视频切换、静音、挂断、缩小(▣ → 回1号)、小眼镜(👁 隐藏 UI 只看背景)、
 *              更换通话背景（回应用里上传）、右下角 ⤢ 手柄拖拽等比缩放（0.5~1.15 倍）；
 *   任意形态：拖动 = 移动位置（跨应用）；双击 = 进入白日梦应用。
 *
 * 头像/背景：JS 端把图片压成 dataURL 传入，原生 Base64 解码成 Bitmap 圆形裁切显示。
 * 计时：原生 Handler 每秒自走（baseSec + elapsed），JS 冻结时系统层时间照样跳动。
 *
 * 与通知完全隔离：本插件只用 WindowManager，绝不触碰 LocalNotifications / AlarmManager。
 *
 * 闪退加固（20261002cp）：
 *   - 所有 PluginMethod / 手势回调 / 事件通知 全路径 catch Throwable，绝不抛异常杀进程；
 *   - 双击进应用 = 先 moveToFront 把任务栈带回前台，悬浮窗移除 post 延后一帧执行
 *     （绝不在触摸分发过程中同步 removeView 当前被触摸的窗口——低版本系统会崩）；
 *   - moveToFront 失败时用 launchIntent+SINGLE_TOP+REORDER_TO_FRONT 兜底（应用已有
 *     singleTask launchMode，不会重建 WebView、不重播开屏、不丢通话状态）；
 *   - 图片解码全部 inJustDecodeBounds 采样压缩，杜绝大图 OOM。
 */
@CapacitorPlugin(name = "BmOverlay")
public class BmOverlayPlugin extends Plugin {

    private WindowManager windowManager;
    private View overlayRoot;
    private WindowManager.LayoutParams layoutParams;
    private boolean viewAttached = false;

    /* 当前形态：0=小方块(1号) 1=长条 2=大卡片(2号) */
    private int form = 0;

    /* 状态 */
    private String charName = "访客";
    private String callKind = "voice";          // voice | video
    private Bitmap bgBitmap = null;             // 视频通话背景（JS 上传后传入）
    private boolean uiHidden = false;           // 小眼镜：隐藏 UI 只看背景
    private boolean muted = false;

    /* 三形态视图引用 */
    private View squareView, barView;
    private FrameLayout cardHost, cardFixed;
    private ImageView cardBg;
    private LinearLayout cardUi;
    private TextView squareTime, barTime, cardTimer, cardStatus;
    private FrameLayout squareAvatar, barAvatar, cardAvatar;
    private TextView barNameView;
    private TextView muteBtn;
    private ImageView eyeBtn;   // 20261003da：小眼镜改图片图标（用户指定睁眼/闭眼图，不再用 emoji）

    /* 原生计时 */
    private Handler tickHandler = null;
    private Runnable tickRunnable = null;
    private long startElapsed = 0;
    private int baseSec = 0;

    /* 2号缩放 */
    private float cardScale = 1f;
    private int cardNaturalW = 0, cardNaturalH = 0;

    /* 锁机全屏覆盖层（番茄钟「锁机」用，独立于通话悬浮窗） */
    private View lockRoot = null;
    private WindowManager.LayoutParams lockParams = null;
    private boolean lockAttached = false;

    /* ============ 1. 权限 ============ */

    @PluginMethod
    public void checkPermission(PluginCall call) {
        try {
            boolean granted = canDrawOverlay(getContext());
            JSObject ret = new JSObject();
            ret.put("granted", granted);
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

    /* ============ 1b. 使用情况访问权限（PACKAGE_USAGE_STATS，锁机用） ============
       20261104：番茄钟「锁机」功能需要此特殊权限。特殊权限无法用 requestPermissions
       弹窗，只能跳系统「使用情况访问权限」设置页让用户手动开启。 */

    /* 检查是否已开启「使用情况访问权限」 */
    @PluginMethod
    public void checkUsageAccess(PluginCall call) {
        try {
            boolean granted = hasUsageAccess(getContext());
            JSObject ret = new JSObject();
            ret.put("granted", granted);
            call.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("granted", false);
            call.resolve(ret);
        }
    }

    /* 跳系统设置页开启「使用情况访问权限」；已授权则直接返回 granted=true */
    @PluginMethod
    public void requestUsageAccess(PluginCall call) {
        try {
            if (hasUsageAccess(getContext())) {
                JSObject ret = new JSObject();
                ret.put("granted", true);
                ret.put("openedSettings", false);
                call.resolve(ret);
                return;
            }
            Intent intent = new Intent(android.provider.Settings.ACTION_USAGE_ACCESS_SETTINGS);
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

    /* 使用情况访问权限判定（Android 5.0+） */
    private boolean hasUsageAccess(Context ctx) {
        try {
            android.app.AppOpsManager appOps = (android.app.AppOpsManager) ctx.getSystemService(Context.APP_OPS_SERVICE);
            int mode = appOps.checkOpNoThrow(android.app.AppOpsManager.OPSTR_GET_USAGE_STATS,
                    android.os.Process.myUid(), ctx.getPackageName());
            return mode == android.app.AppOpsManager.MODE_ALLOWED;
        } catch (Throwable t) {
            return false;
        }
    }

    /* ============ 1b. 所有文件访问权限（MANAGE_EXTERNAL_STORAGE，Android 11+） ============
       Capacitor Filesystem 写公共 Documents 目录（Directory.Documents）在 Android 11+
       分区存储下被禁，必须持有「所有文件访问权限」才能写；该权限是特殊权限，无法用
       requestPermissions 弹窗，只能跳系统设置页让用户手动开启（与悬浮窗权限同类）。
       20261011：新增，供导出全局/细分导出写「文档/白日梦备份」前检查与引导。 */

    /* 检查是否已开启「所有文件访问权限」；异常一律视为未授权 */
    @PluginMethod
    public void checkFilePermission(PluginCall call) {
        try {
            boolean granted = isAllFilesAccess();
            JSObject ret = new JSObject();
            ret.put("granted", granted);
            call.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("granted", false);
            call.resolve(ret);
        }
    }

    /* 跳系统设置页开启「所有文件访问权限」；返回是否成功打开设置页 */
    @PluginMethod
    public void requestFilePermission(PluginCall call) {
        try {
            if (isAllFilesAccess()) {
                JSObject ret = new JSObject();
                ret.put("granted", true);
                ret.put("openedSettings", false);
                call.resolve(ret);
                return;
            }
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                intent = new Intent(android.provider.Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                        android.net.Uri.parse("package:" + getContext().getPackageName()));
            } else {
                // Android 10 及以下：退回应用详情页（无「所有文件访问」专用设置页）
                intent = new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        android.net.Uri.parse("package:" + getContext().getPackageName()));
            }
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

    private boolean isAllFilesAccess() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                return Environment.isExternalStorageManager();
            }
            return true; // Android 10 及以下无此限制，视为可写
        } catch (Throwable t) {
            return false;
        }
    }

    /* ============ 1c. 系统音乐扫描（本地与解析模式「自动检测系统音乐」） ============
       查询 MediaStore.Audio 系统音乐索引，返回手机里全部音频（歌名/歌手/专辑/时长/uri）。
       content:// uri 直接交给 <audio> 播放，无需拷贝文件。
       权限：Android 13+ 用 READ_MEDIA_AUDIO，旧版用 READ_EXTERNAL_STORAGE（运行时动态申请）。 */

    /* 检查是否已授予读系统音频权限（Android 13+ READ_MEDIA_AUDIO，旧版 READ_EXTERNAL_STORAGE）。
       持有 MANAGE_EXTERNAL_STORAGE（所有文件访问）时也视为已授权（该权限覆盖媒体读取）。 */
    @PluginMethod
    public void checkAudioPermission(PluginCall call) {
        try {
            boolean granted = hasAudioPermission();
            JSObject ret = new JSObject();
            ret.put("granted", granted);
            call.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("granted", false);
            call.resolve(ret);
        }
    }

    /* 请求读系统音频权限：Android 13+ 走 READ_MEDIA_AUDIO 弹窗，旧版走 READ_EXTERNAL_STORAGE 弹窗；
       已持有「所有文件访问」或权限已授予时直接返回 granted=true。
       用 Capacitor 6 标准 requestPermissionForAlias + @PermissionCallback 机制。 */
    @PluginMethod
    public void requestAudioPermission(PluginCall call) {
        try {
            if (hasAudioPermission()) {
                JSObject ret = new JSObject();
                ret.put("granted", true);
                call.resolve(ret);
                return;
            }
            String alias = (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU)
                    ? "readMediaAudio"
                    : "readExternalStorage";
            // 标准权限请求：回调到 audioPermCallback
            requestPermissionForAlias(alias, call, "audioPermCallback");
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("granted", false);
            call.resolve(ret);
        }
    }

    /* 音频权限请求回调（requestPermissionForAlias 触发系统弹窗后，用户选择后回调） */
    private void audioPermCallback(PluginCall call) {
        try {
            JSObject ret = new JSObject();
            ret.put("granted", hasAudioPermission());
            call.resolve(ret);
        } catch (Throwable t) {
            try {
                JSObject ret = new JSObject();
                ret.put("granted", false);
                call.resolve(ret);
            } catch (Throwable t2) {}
        }
    }

    private boolean hasAudioPermission() {
        try {
            // 「所有文件访问」覆盖媒体读取，视为已授权
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && Environment.isExternalStorageManager()) {
                return true;
            }
            String perm = (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU)
                    ? "android.permission.READ_MEDIA_AUDIO"
                    : "android.permission.READ_EXTERNAL_STORAGE";
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                return getContext().checkSelfPermission(perm) == android.content.pm.PackageManager.PERMISSION_GRANTED;
            }
            return true; // Android 5.1 及以下无运行时权限
        } catch (Throwable t) {
            return false;
        }
    }

    /* 扫描系统音乐库，返回 { songs: [ {id, name, artist, album, duration, uri} ] }。
       按歌名去重（同名+同歌手只留一条），并按歌名排序；不读取文件内容，只取索引元数据，速度很快。 */
    @PluginMethod
    public void scanSystemMusic(PluginCall call) {
        try {
            if (!hasAudioPermission()) {
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("reason", "no_permission");
                call.resolve(ret);
                return;
            }
            java.util.ArrayList<JSObject> songs = new java.util.ArrayList<JSObject>();
            java.util.HashSet<String> seen = new java.util.HashSet<String>();
            String[] proj = new String[]{
                android.provider.MediaStore.Audio.Media._ID,
                android.provider.MediaStore.Audio.Media.TITLE,
                android.provider.MediaStore.Audio.Media.ARTIST,
                android.provider.MediaStore.Audio.Media.ALBUM,
                android.provider.MediaStore.Audio.Media.DURATION,
            };
            android.database.Cursor c = null;
            try {
                c = getContext().getContentResolver().query(
                    android.provider.MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
                    proj, null, null,
                    android.provider.MediaStore.Audio.Media.TITLE + " ASC");
                if (c != null) {
                    int iId = c.getColumnIndexOrThrow(android.provider.MediaStore.Audio.Media._ID);
                    int iTitle = c.getColumnIndexOrThrow(android.provider.MediaStore.Audio.Media.TITLE);
                    int iArtist = c.getColumnIndexOrThrow(android.provider.MediaStore.Audio.Media.ARTIST);
                    int iAlbum = c.getColumnIndexOrThrow(android.provider.MediaStore.Audio.Media.ALBUM);
                    int iDur = c.getColumnIndexOrThrow(android.provider.MediaStore.Audio.Media.DURATION);
                    while (c.moveToNext()) {
                        try {
                            long id = c.getLong(iId);
                            String title = c.getString(iTitle);
                            if (title == null || title.trim().length() == 0) continue;
                            String artist = c.getString(iArtist);
                            if (artist == null) artist = "";
                            // 去重：同名 + 同歌手只保留第一条
                            String key = title.trim() + "|" + artist.trim();
                            if (!seen.add(key)) continue;
                            long dur = c.getLong(iDur);   // 毫秒
                            android.net.Uri uri = android.content.ContentUris.withAppendedId(
                                android.provider.MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, id);
                            JSObject o = new JSObject();
                            o.put("id", String.valueOf(id));
                            o.put("name", title.trim());
                            o.put("artist", artist.trim());
                            o.put("album", c.getString(iAlbum));
                            o.put("duration", dur);
                            o.put("uri", uri.toString());
                            songs.add(o);
                        } catch (Throwable tRow) { /* 单行异常跳过 */ }
                    }
                }
            } finally {
                try { if (c != null) c.close(); } catch (Throwable t) {}
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            org.json.JSONArray arr = new org.json.JSONArray();
            for (JSObject s : songs) arr.put(s);
            ret.put("songs", arr);
            call.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", String.valueOf(t.getMessage()));
            call.resolve(ret);
        }
    }

    /* ============ 2. 显示 / 更新 / 隐藏 ============ */

    /** 显示悬浮窗（1号小方块起步）。data: { name, sub, avatar?, bg?, kind?, baseSec? } */
    @PluginMethod
    public void show(PluginCall call) {
        try {
            if (!canDrawOverlay(getContext())) {
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("reason", "no_permission");
                call.resolve(ret);
                return;
            }
            String name = call.getString("name", "访客");
            String sub = call.getString("sub", "00:00");
            String avatar = call.getString("avatar", null);
            String bg = call.getString("bg", null);
            String k = call.getString("kind", "voice");
            callKind = "video".equals(k) ? "video" : "voice";
            Integer bs = call.getInt("baseSec", 0);
            baseSec = bs != null ? bs : 0;
            showOverlay(name, sub, avatar, bg);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", String.valueOf(t.getMessage()));
            call.resolve(ret);
        }
    }

    /** 更新副标题（通话时长跳动，兼容旧版调用；原生自走 tick 已覆盖）。 */
    @PluginMethod
    public void updateSub(PluginCall call) {
        try {
            String sub = call.getString("sub", "");
            // 兼容：手动同步一次（原生 tick 每秒会覆盖为精确值）
            if (squareTime != null) squareTime.setText(sub);
            if (barTime != null) barTime.setText(sub);
            if (cardTimer != null) cardTimer.setText(sub);
            call.resolve(new JSObject().put("ok", true));
        } catch (Throwable t) {
            call.resolve(new JSObject().put("ok", false));
        }
    }

    /** 隐藏/移除悬浮窗。 */
    @PluginMethod
    public void hide(PluginCall call) {
        try {
            stopTicking();
            removeOverlay();
            call.resolve(new JSObject().put("ok", true));
        } catch (Throwable t) {
            call.resolve(new JSObject().put("ok", false));
        }
    }

    /** 20261221：目光事件「拉回」—— 把本应用拉到前台一次。
        只做 moveToFront（不重建 Activity/WebView、不拆悬浮窗、不触发 onEnterApp），
        失败才用启动 Intent 兜底。悬浮窗权限（SYSTEM_ALERT_WINDOW）提供后台启动豁免；
        20261221b：先查悬浮窗权限，未授权直接返回 {ok:false, reason:"no_permission"}。 */
    @PluginMethod
    public void pullToFront(PluginCall call) {
        JSObject ret = new JSObject();
        boolean ok = false;
        try {
            // 20261221b：拉回依赖悬浮窗权限（SYSTEM_ALERT_WINDOW）提供后台启动豁免。
            // 未授权时系统会拦截后台拉起，这里直接返回失败原因，不再假装 ok=true。
            if (!canDrawOverlay(getContext())) {
                ret.put("ok", false);
                ret.put("reason", "no_permission");
                call.resolve(ret);
                return;
            }
            android.app.ActivityManager am = (android.app.ActivityManager) getContext()
                    .getSystemService(Context.ACTIVITY_SERVICE);
            if (am != null) {
                java.util.List<android.app.ActivityManager.AppTask> tasks = null;
                try { tasks = am.getAppTasks(); } catch (Throwable t) { tasks = null; }
                if (tasks != null && !tasks.isEmpty()) {
                    try { tasks.get(0).moveToFront(); ok = true; } catch (Throwable t) { ok = false; }
                }
            }
            if (!ok) {
                Intent launch = getContext().getPackageManager()
                        .getLaunchIntentForPackage(getContext().getPackageName());
                if (launch != null) {
                    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                            | Intent.FLAG_ACTIVITY_SINGLE_TOP
                            | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
                    getContext().startActivity(launch);
                    ok = true;
                }
            }
            ret.put("ok", ok);
        } catch (Throwable t) {
            ret.put("ok", false);
            ret.put("reason", String.valueOf(t.getMessage()));
        }
        call.resolve(ret);
    }

    /* ============ 锁机（番茄钟「锁机」全屏覆盖层） ============
       20261105：用户明确要求——开启专注+锁机后，手机必须全面锁住、不能切任何界面，
       除非点「退出锁机」按钮。实现：全屏系统级覆盖层（TYPE_APPLICATION_OVERLAY），
       深色不透明底铺满整屏，消费掉所有触摸事件，拦截返回键；中央只有一个「退出锁机」按钮。
       局限（普通 App 非 Device Owner 的硬性限制）：Home 键 / 系统手势上滑仍可能切回桌面，
       悬浮窗无法拦截系统导航手势；但能挡住屏幕内所有点击、返回键、切应用操作。 */

    /** 开启锁机全屏覆盖层。data: { hint? } */
    @PluginMethod
    public void lock(PluginCall call) {
        try {
            if (!canDrawOverlay(getContext())) {
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("reason", "no_permission");
                call.resolve(ret);
                return;
            }
            String hint = call.getString("hint", "专注中，请勿分心");
            // 20261106：开启锁机时，若无障碍服务已授权，置 isLocking=true 拦截 Home/返回/最近任务键
            BmLockAccessibilityService.isLocking = true;
            // 20261108 修复「确认框不弹 + View 线程报错」：
            //   之前 startLockTaskSafe() 和 showLockOverlay() 都在 CapacitorPlugins 后台线程里
            //   「发起」，showLockOverlay 直接在后台线程 new View + addView（触发
            //   CalledFromWrongThreadException 刷屏），且 startLockTask 与 addView 之间有竞态，
            //   导致 startLockTask 未生效 / 系统确认框被吞。现在把「先 startLockTask 再盖覆盖层」
            //   整个序列一次性投递到主线程，保证顺序 + 都在主线程执行。
            final String fHint = hint;
            android.app.Activity act = null;
            try { act = getActivity(); } catch (Throwable t1) {}
            if (act == null && getBridge() != null) { try { act = getBridge().getActivity(); } catch (Throwable t2) {} }
            final android.app.Activity fAct = act;
            Runnable lockSeq = () -> {
                try {
                    // ① 先 startLockTask：让系统「应用已固定」确认框先弹、手势先被接管
                    if (fAct != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                        try {
                            fAct.startLockTask();
                            android.util.Log.i("BmOverlay", "lock: startLockTask() 已调用");
                        } catch (Throwable t) {
                            android.util.Log.e("BmOverlay", "lock: startLockTask() 异常: " + t, t);
                        }
                    } else {
                        android.util.Log.e("BmOverlay", "lock: Activity 为 null 或 SDK<21，跳过 startLockTask");
                    }
                    // ② 延迟再盖全屏锁机覆盖层：
                    //   20261108 修复「确认框一闪而过/不弹」——之前 startLockTask() 后立即
                    //   showLockOverlay()，全屏悬浮窗抢焦点，把系统「固定屏幕」确认框在 11ms 内
                    //   dismiss（logcat 铁证 HAS_DRAWN→NO_SURFACE）。现在延迟 900ms，给系统确认框
                    //   留出弹出 + 用户点「知道了/开始」的时间，确认后再盖透明遮罩拦截触摸。
                    //   遮罩本身是透明层 + 底部「退出锁机」按钮，盖上去不影响专注页显示。
                    new Handler(Looper.getMainLooper()).postDelayed(() -> {
                        try {
                            showLockOverlay(fHint);
                        } catch (Throwable t) {
                            android.util.Log.e("BmOverlay", "lock: 延迟盖遮罩异常: " + t, t);
                        }
                    }, 900);
                } catch (Throwable t) {
                    android.util.Log.e("BmOverlay", "lock 主线程序列异常: " + t, t);
                }
            };
            if (fAct != null) {
                fAct.runOnUiThread(lockSeq);
            } else {
                // 极端兜底：拿不到 Activity 时仍在主线程执行覆盖层（startLockTask 只能跳过）
                new Handler(Looper.getMainLooper()).post(lockSeq);
            }
            // ③ 若已是 Device Owner，锁机时顺手补一次 LockTask 白名单，
            //     保证 startLockTask 免确认 + 无法组合键退出（彻底锁死）。
            ensureLockTaskWhitelist();
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", String.valueOf(t.getMessage()));
            call.resolve(ret);
        }
    }

    /** 关闭锁机全屏覆盖层。 */
    @PluginMethod
    public void unlock(PluginCall call) {
        try {
            // 20261106：退出锁机，解除键盘拦截
            BmLockAccessibilityService.isLocking = false;
            stopLockTaskSafe();
            removeLockOverlay();
            call.resolve(new JSObject().put("ok", true));
        } catch (Throwable t) {
            call.resolve(new JSObject().put("ok", false));
        }
    }

    /** 锁机无障碍服务是否已开启（拦截 Home 键依赖此授权）。返回 { enabled }。 */
    @PluginMethod
    public void isAccessibilityEnabled(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            boolean enabled = isAccessibilityServiceEnabled();
            ret.put("enabled", enabled);
            ret.put("ok", true);
        } catch (Throwable t) {
            ret.put("enabled", false);
            ret.put("ok", false);
        }
        call.resolve(ret);
    }

    /** 引导用户去无障碍设置页开启「白日梦锁机」服务。 */
    @PluginMethod
    public void openAccessibilitySettings(PluginCall call) {
        boolean opened = false;
        // 优先直达本 App 无障碍服务详情页（带「使用服务」开关的那一页），
        // 避免 ColorOS 等 ROM 只跳到无障碍主页（通用/视觉/听觉/互动），用户找不到入口。
        // 注意：ACTION_ACCESSIBILITY_DETAILS_SETTINGS 是 @hide/@SystemApi 隐藏常量，
        //   编译时符号不存在，只能直接用其字符串值 "android.settings.ACCESSIBILITY_DETAILS_SETTINGS"。
        try {
            android.content.ComponentName cn = new android.content.ComponentName(
                    getContext().getPackageName(),
                    "com.bairimeng.overlay.BmLockAccessibilityService");
            android.content.Intent detail = new android.content.Intent(
                    "android.settings.ACCESSIBILITY_DETAILS_SETTINGS");
            detail.putExtra(android.content.Intent.EXTRA_COMPONENT_NAME, cn);
            detail.putExtra(":settings:show_fragment_args", cn.flattenToString());
            detail.putExtra("android.provider.extra.SETTINGS_EMBEDDED_DEEP_LINK_HIGHLIGHT_KEY",
                    cn.flattenToString());
            detail.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(detail);
            opened = true;
        } catch (Throwable t) {
            opened = false;
        }
        // 兜底：部分 ROM（如 ColorOS）未实现详情页 action，回退跳无障碍主页。
        //   此时服务名已改成「白日梦锁机」，用户在「已下载的应用」列表里一眼能认出。
        if (!opened) {
            try {
                android.content.Intent home = new android.content.Intent(
                        android.provider.Settings.ACTION_ACCESSIBILITY_SETTINGS);
                home.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(home);
                opened = true;
            } catch (Throwable t2) {
                opened = false;
            }
        }
        call.resolve(new JSObject().put("ok", opened));
    }

    /**
     * 检测本 App 是否已被设为「设备所有者」（Device Owner）。
     * 返回 { isDeviceOwner, isActiveAdmin }。
     *   - isDeviceOwner：是否 dpm set-device-owner 设成了设备所有者（彻底锁死的先决条件）
     *   - isActiveAdmin：是否已是激活的设备管理员（Device Admin，比 Device Owner 弱一级）
     */
    @PluginMethod
    public void isDeviceOwner(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            android.app.admin.DevicePolicyManager dpm =
                    (android.app.admin.DevicePolicyManager) getContext()
                            .getSystemService(Context.DEVICE_POLICY_SERVICE);
            boolean isOwner = false;
            boolean isAdmin = false;
            if (dpm != null) {
                try { isOwner = dpm.isDeviceOwnerApp(getContext().getPackageName()); } catch (Throwable t) {}
                try {
                    android.content.ComponentName cn =
                            new android.content.ComponentName(getContext(), BmDeviceAdminReceiver.class);
                    isAdmin = dpm.isAdminActive(cn);
                } catch (Throwable t) {}
            }
            ret.put("isDeviceOwner", isOwner);
            ret.put("isActiveAdmin", isAdmin);
            ret.put("ok", true);
        } catch (Throwable t) {
            ret.put("isDeviceOwner", false);
            ret.put("isActiveAdmin", false);
            ret.put("ok", false);
        }
        call.resolve(ret);
    }

    /**
     * 把本 App 加入 LockTask 白名单（仅 Device Owner 时有效）。
     * 设成 Device Owner 后调用一次，之后 startLockTask() 免确认、且无法组合键退出。
     * 非 Device Owner 调用会静默失败（返回 ok=false，不抛异常）。
     */
    @PluginMethod
    public void whitelistLockTask(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            android.app.admin.DevicePolicyManager dpm =
                    (android.app.admin.DevicePolicyManager) getContext()
                            .getSystemService(Context.DEVICE_POLICY_SERVICE);
            if (dpm == null || !dpm.isDeviceOwnerApp(getContext().getPackageName())) {
                ret.put("ok", false);
                ret.put("reason", "not_device_owner");
                call.resolve(ret);
                return;
            }
            android.content.ComponentName cn =
                    new android.content.ComponentName(getContext(), BmDeviceAdminReceiver.class);
            dpm.setLockTaskPackages(cn, new String[]{ getContext().getPackageName() });
            ret.put("ok", true);
        } catch (Throwable t) {
            ret.put("ok", false);
            ret.put("reason", String.valueOf(t.getMessage()));
        }
        call.resolve(ret);
    }

    /** 判断本插件的无障碍服务是否已在系统里开启。 */
    private boolean isAccessibilityServiceEnabled() {
        try {
            String flat = android.provider.Settings.Secure.getString(
                    getContext().getContentResolver(),
                    android.provider.Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
            if (flat == null || flat.isEmpty()) return false;
            String pkg = getContext().getPackageName();
            String want = pkg + "/com.bairimeng.overlay.BmLockAccessibilityService";
            String[] parts = flat.split(":");
            for (String p : parts) {
                if (want.equals(p.trim())) return true;
                // 兼容部分 ROM 省略包名前缀的写法
                if (p != null && p.contains("BmLockAccessibilityService")) return true;
            }
            return false;
        } catch (Throwable t) {
            return false;
        }
    }

    /* —— 锁机覆盖层内部实现 —— */
    private void showLockOverlay(String hint) {
        removeLockOverlay();
        if (windowManager == null) {
            windowManager = (WindowManager) getContext().getSystemService(Context.WINDOW_SERVICE);
        }

        FrameLayout root = new FrameLayout(getContext());
        root.setTag("bm-lock-root");
        // 20261107 用户铁律：锁机画面 = 专注页「完整原样」，不叠加任何磨砂、锁图标、
        //   「专注中」提示。这里 root 保持全透明（不设背景色），专注页内容原样透出，
        //   只保留「拦截触摸/返回键」的透明层 + 底部一枚「退出锁机」按钮。
        root.setBackgroundColor(Color.TRANSPARENT);

        TextView unlockBtn = new TextView(getContext());
        unlockBtn.setText("退出锁机");
        unlockBtn.setTextColor(Color.WHITE);
        unlockBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        unlockBtn.setGravity(Gravity.CENTER);
        unlockBtn.setTypeface(null, android.graphics.Typeface.BOLD);
        GradientDrawable ubg = new GradientDrawable();
        ubg.setCornerRadius(dp(26));
        ubg.setColor(0xFF7C5CFC);
        unlockBtn.setBackground(ubg);
        unlockBtn.setPadding(dp(36), dp(14), dp(36), dp(14));
        unlockBtn.setClickable(true);
        unlockBtn.setOnClickListener(v -> {
            try {
                // 原生直接移除覆盖层（JS 卡死也能退出），再通知 JS 同步状态
                BmLockAccessibilityService.isLocking = false;
                stopLockTaskSafe();
                removeLockOverlay();
                fireJsEvent("onLockExit", new JSObject());
            } catch (Throwable t) {}
        });
        // 20261107：退出按钮单独钉底部居中，其余整屏留给专注页原样显示。
        FrameLayout.LayoutParams btnLp2 = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        btnLp2.bottomMargin = dp(90);
        root.addView(unlockBtn, btnLp2);

        lockRoot = root;

        int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                : WindowManager.LayoutParams.TYPE_PHONE;
        // 不加 FLAG_NOT_FOCUSABLE：让覆盖层可聚焦，从而拦截返回键。
        // 20261106：加 FLAG_SHOW_WHEN_LOCKED 让锁机页盖在系统锁屏之上，
        //   FLAG_TURN_SCREEN_ON 亮屏 + FLAG_KEEP_SCREEN_ON 常亮，
        //   玩家锁机期间完全进不去，唯一出口是「退出锁机」按钮。
        int lockFlags = WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS
                | WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON;
        lockParams = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.MATCH_PARENT,
                type,
                lockFlags,
                PixelFormat.TRANSLUCENT);
        lockParams.gravity = Gravity.TOP | Gravity.START;
        lockParams.x = 0;
        lockParams.y = 0;

        // 拦截返回键（消费掉，不让它退出/切走）
        root.setFocusable(true);
        root.setFocusableInTouchMode(true);
        root.setOnKeyListener((v, keyCode, event) -> {
            try {
                if (keyCode == android.view.KeyEvent.KEYCODE_BACK && event.getAction() == android.view.KeyEvent.ACTION_UP) {
                    return true;   // 消费返回键
                }
                return false;
            } catch (Throwable t) {
                return false;
            }
        });
        // 拦截整屏触摸，但必须放行「退出锁机」按钮区域。
        // 20261108 修复「退出锁机按钮点没反应」：原来 root.setOnTouchListener 无条件 return true，
        //   会连子 View(unlockBtn) 的触摸也一起吞掉——触摸事件从父容器往下发，父容器先消费了
        //   事件就传不到按钮，导致 OnClickListener 永远不触发、按钮点了没反应。
        //   改为：ACTION_DOWN 时判断触点是否落在 unlockBtn 的屏幕坐标范围内，落在按钮上则
        //   返回 false 放行（让事件继续下发给按钮），否则返回 true 拦截（专注页内容不被误点）。
        root.setOnTouchListener((v, e) -> {
            try {
                if (e.getAction() == android.view.MotionEvent.ACTION_DOWN) {
                    int[] loc = new int[2];
                    unlockBtn.getLocationOnScreen(loc);
                    float x = e.getRawX();
                    float y = e.getRawY();
                    boolean onBtn = x >= loc[0] && x <= loc[0] + unlockBtn.getWidth()
                                 && y >= loc[1] && y <= loc[1] + unlockBtn.getHeight();
                    return !onBtn;   // 在按钮上 → false 放行；否则 → true 拦截
                }
                return false;         // 非 DOWN 事件放行，让完整点击流程走完
            } catch (Throwable t) {
                return false;
            }
        });

        try {
            windowManager.addView(root, lockParams);
            lockAttached = true;
        } catch (Throwable t) {
            lockRoot = null;
            lockParams = null;
            lockAttached = false;
        }
    }

    private void removeLockOverlay() {
        try {
            if (lockAttached && lockRoot != null && windowManager != null) {
                windowManager.removeView(lockRoot);
            }
        } catch (Throwable t) {}
        lockRoot = null;
        lockParams = null;
        lockAttached = false;
    }

    /**
     * 进入 LockTask（屏幕固定/系统级锁定），锁机期间隐藏手势导航/Home/最近任务，
     * 让底部上滑手势无法切走 App。这是普通 App（非 Device Owner）唯一能真正拦截
     * 手势导航的系统 API。
     * 注意：非 Device Owner 首次调用会弹一次系统「固定屏幕」确认框（系统行为，无法跳过）。
     */
    private void startLockTaskSafe() {
        try {
            // 20261108 锁机确认框不弹根因修复：
            //   之前 getActivity()==null 直接静默 return，startLockTask() 异常也被空 catch 吞掉，
            //   导致「startLockTask 根本没生效」却查不到任何痕迹（logcat 里无 LockTask 日志）。
            //   现在：① 用 getBridge().getActivity() 兜底（插件在 CapacitorPlugins 后台线程跑，
            //   getActivity() 依赖 bridge 引用，bridge 未就绪时为 null）；② 加日志暴露真实结果；
            //   ③ 异常不再吞掉，打印堆栈，方便下次真机定位。
            android.app.Activity act = null;
            try { act = getActivity(); } catch (Throwable t1) { android.util.Log.e("BmOverlay", "getActivity() 异常: " + t1); }
            if (act == null && getBridge() != null) {
                try { act = getBridge().getActivity(); } catch (Throwable t2) { android.util.Log.e("BmOverlay", "getBridge().getActivity() 异常: " + t2); }
            }
            if (act == null) {
                android.util.Log.e("BmOverlay", "startLockTaskSafe: Activity 为 null，无法 startLockTask（bridge 未就绪？）");
                return;
            }
            android.util.Log.i("BmOverlay", "startLockTaskSafe: 准备 startLockTask，activity=" + act.getClass().getSimpleName()
                    + " isFinishing=" + act.isFinishing());
            final android.app.Activity fAct = act;
            // 必须在 UI 线程调用
            fAct.runOnUiThread(() -> {
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                        fAct.startLockTask();
                        android.util.Log.i("BmOverlay", "startLockTask() 已调用（确认框应由系统弹出）");
                    }
                } catch (Throwable t) {
                    android.util.Log.e("BmOverlay", "startLockTask() 抛异常: " + t, t);
                }
            });
        } catch (Throwable t) {
            android.util.Log.e("BmOverlay", "startLockTaskSafe 外层异常: " + t, t);
        }
    }

    /** 退出 LockTask（屏幕固定），恢复系统手势导航。 */
    private void stopLockTaskSafe() {
        try {
            android.app.Activity act = null;
            try { act = getActivity(); } catch (Throwable t1) {}
            if (act == null && getBridge() != null) {
                try { act = getBridge().getActivity(); } catch (Throwable t2) {}
            }
            if (act == null) { android.util.Log.e("BmOverlay", "stopLockTaskSafe: Activity 为 null"); return; }
            final android.app.Activity fAct = act;
            fAct.runOnUiThread(() -> {
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                        fAct.stopLockTask();
                        android.util.Log.i("BmOverlay", "stopLockTask() 已调用");
                    }
                } catch (Throwable t) {
                    android.util.Log.e("BmOverlay", "stopLockTask() 抛异常: " + t, t);
                }
            });
        } catch (Throwable t) {
            android.util.Log.e("BmOverlay", "stopLockTaskSafe 外层异常: " + t, t);
        }
    }

    /**
     * 若已是 Device Owner，把本 App 加入 LockTask 白名单（幂等，重复调用无害）。
     * 设成 Device Owner 后，白名单使 startLockTask() 免确认 + 无法组合键退出。
     * 非 Device Owner 时静默跳过（不影响普通 LockTask 流程）。
     */
    private void ensureLockTaskWhitelist() {
        try {
            android.app.admin.DevicePolicyManager dpm =
                    (android.app.admin.DevicePolicyManager) getContext()
                            .getSystemService(Context.DEVICE_POLICY_SERVICE);
            if (dpm == null) return;
            if (!dpm.isDeviceOwnerApp(getContext().getPackageName())) return;
            android.content.ComponentName cn =
                    new android.content.ComponentName(getContext(), BmDeviceAdminReceiver.class);
            try {
                dpm.setLockTaskPackages(cn, new String[]{ getContext().getPackageName() });
            } catch (Throwable t) {}
        } catch (Throwable t) {}
    }

    /* ============ 内部实现 ============ */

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

    private void showOverlay(String name, String sub, String avatarB64, String bgB64) {
        stopTicking();
        removeOverlay();
        form = 0;
        uiHidden = false;
        muted = false;
        cardScale = 1f;
        charName = name != null && name.length() > 0 ? name : "访客";

        windowManager = (WindowManager) getContext().getSystemService(Context.WINDOW_SERVICE);

        // 图片解码（全部采样压缩，防 OOM）
        Bitmap avatarBmp = decodeDataUrl(avatarB64, 256);
        bgBitmap = decodeDataUrl(bgB64, 520);

        FrameLayout root = new FrameLayout(getContext());
        root.setTag("bm-root");
        root.setClipChildren(false);       // 20261003da：最外层同步放行（窗口=视觉尺寸，理论不裁，兜底）
        overlayRoot = root;

        /* —— 1号 小方块：头像 + 时长（竖排，圆角方窗） —— */
        LinearLayout sq = new LinearLayout(getContext());
        sq.setOrientation(LinearLayout.VERTICAL);
        sq.setGravity(Gravity.CENTER);
        GradientDrawable sqBg = new GradientDrawable();
        sqBg.setColor(0xF21C1824);
        sqBg.setCornerRadius(dp(20));
        sqBg.setStroke(dp(1), 0x33FFFFFF);
        sq.setBackground(sqBg);
        sq.setPadding(dp(10), dp(10), dp(10), dp(8));
        squareAvatar = makeAvatar(dp(40), 0);
        sq.addView(squareAvatar, new LinearLayout.LayoutParams(dp(40), dp(40)));
        squareTime = new TextView(getContext());
        squareTime.setText(sub != null ? sub : "00:00");
        squareTime.setTextColor(0xFFC9CDD8);
        squareTime.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10);
        squareTime.setGravity(Gravity.CENTER);
        squareTime.setMaxWidth(dp(64)); // 20261004：全 mm:ss 后不换行（宽度富余），保留上限防异常长文本
        squareTime.setMinWidth(dp(36)); // 20261004dj：锁文本区最小宽——防 ColorOS 上每秒 setText 后局部重绘残缺（末位字符不显示）
        sq.addView(squareTime, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        squareView = sq;
        root.addView(sq);

        /* —— 长条：头像 + 名字/时长 + 双箭头 + 挂断 —— */
        LinearLayout bar = new LinearLayout(getContext());
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        GradientDrawable barBg = new GradientDrawable();
        barBg.setColor(0xF21C1824);
        barBg.setCornerRadius(dp(28));
        barBg.setStroke(dp(1), 0x33FFFFFF);
        bar.setBackground(barBg);
        bar.setPadding(dp(8), dp(8), dp(9), dp(8));
        bar.setVisibility(View.GONE);
        barAvatar = makeAvatar(dp(36), 0);
        bar.addView(barAvatar, new LinearLayout.LayoutParams(dp(36), dp(36)));

        LinearLayout mid = new LinearLayout(getContext());
        mid.setOrientation(LinearLayout.VERTICAL);
        mid.setPadding(dp(9), 0, 0, 0);
        barNameView = new TextView(getContext());
        barNameView.setText(charName);
        barNameView.setTextColor(Color.WHITE);
        barNameView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        barNameView.setTypeface(null, android.graphics.Typeface.BOLD);
        barNameView.setSingleLine(true);
        barNameView.setEllipsize(android.text.TextUtils.TruncateAt.END);
        barNameView.setMaxWidth(dp(84));
        mid.addView(barNameView);
        barTime = new TextView(getContext());
        barTime.setText(sub != null ? sub : "00:00");
        barTime.setTextColor(0xFFB8A6FF);
        barTime.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        barTime.setMinWidth(dp(36)); // 20261004dj：锁文本区最小宽——防长条时间行重绘残缺/被挤压不显示
        mid.addView(barTime);
        bar.addView(mid, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        TextView expandBtn = circleTextBtn("⤢", dp(30), 0xFF322B40, 13, Color.WHITE);
        expandBtn.setOnClickListener(v -> { try { switchForm(2); } catch (Throwable t) {} });
        LinearLayout.LayoutParams expLp = new LinearLayout.LayoutParams(dp(30), dp(30));
        expLp.leftMargin = dp(8);
        bar.addView(expandBtn, expLp);

        TextView hangBtn = circleTextBtn("📞", dp(38), 0xFFFF6B6B, 15, Color.WHITE);
        hangBtn.setRotation(135f);
        hangBtn.setOnClickListener(v -> { try { fireJsEvent("onHangup", new JSObject()); postRemove(); } catch (Throwable t) {} });
        LinearLayout.LayoutParams hangLp = new LinearLayout.LayoutParams(dp(38), dp(38));
        hangLp.leftMargin = dp(7);
        bar.addView(hangBtn, hangLp);
        barView = bar;
        root.addView(bar);

        /* —— 2号 大卡片：完整模拟通话界面 —— */
        cardNaturalW = dp(296);
        cardNaturalH = dp(344);

        cardHost = new FrameLayout(getContext());
        cardHost.setClipChildren(false);   // 20261003da：同上，放行 cardFixed 放大后的超出部分
        cardHost.setVisibility(View.GONE);

        cardFixed = new FrameLayout(getContext());
        // 20261003da：关闭裁剪——2号放大（scale>1）时 cardFixed 视觉尺寸超出 cardHost，
        // 默认 clipChildren 会把超出部分裁掉（右侧/右下缺一块）；root 同理放行
        cardFixed.setClipChildren(false);
        FrameLayout.LayoutParams fixedLp = new FrameLayout.LayoutParams(cardNaturalW, cardNaturalH);
        cardFixed.setLayoutParams(fixedLp);
        cardFixed.setPivotX(0f);
        cardFixed.setPivotY(0f);
        GradientDrawable cardBgDrawable = new GradientDrawable();
        cardBgDrawable.setColor(0xF21C1824);
        cardBgDrawable.setCornerRadius(dp(22));
        cardBgDrawable.setStroke(dp(1), 0x33FFFFFF);
        cardFixed.setBackground(cardBgDrawable);
        cardFixed.setElevation(dp(6));

        // 视频背景层
        cardBg = new ImageView(getContext());
        cardBg.setScaleType(ImageView.ScaleType.CENTER_CROP);
        cardBg.setAlpha(0.38f);
        cardBg.setVisibility(View.GONE);
        // 20261004dc：背景图圆角裁剪——uiHidden 全显（alpha 1.0）后 ImageView 直角铺满，
        // 盖住 cardFixed 的 22dp 圆角（用户实测：遮罩修复了，但四角变直角不好看）；
        // outline 圆角 22dp 与 cardBgDrawable.setCornerRadius(dp(22)) 一致，半显/全显两态都是圆角
        cardBg.setOutlineProvider(new ViewOutlineProvider() {
            @Override
            public void getOutline(View view, android.graphics.Outline outline) {
                try { outline.setRoundRect(0, 0, view.getWidth(), view.getHeight(), dp(22)); } catch (Throwable t) {}
            }
        });
        cardBg.setClipToOutline(true);
        cardFixed.addView(cardBg, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // UI 层
        cardUi = new LinearLayout(getContext());
        cardUi.setOrientation(LinearLayout.VERTICAL);
        cardUi.setGravity(Gravity.CENTER_HORIZONTAL);
        cardUi.setPadding(dp(14), dp(12), dp(14), dp(10));

        cardTimer = new TextView(getContext());
        cardTimer.setText(sub != null ? sub : "00:00");
        cardTimer.setTextColor(0xFFC9CDD8);
        cardTimer.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        // 20261004：计时文字显式撑满行宽 + 文字居中（与下方 cardName 同款做法）——
        // 修复真机上 cardTimer 贴在卡片左上角、与应用内通话页「计时居中」不一致的问题
        cardTimer.setGravity(Gravity.CENTER_HORIZONTAL);
        cardUi.addView(cardTimer, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        TextView cardName = new TextView(getContext());
        cardName.setText(charName);
        cardName.setTextColor(Color.WHITE);
        cardName.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        cardName.setTypeface(null, android.graphics.Typeface.BOLD);
        cardName.setSingleLine(true);
        cardName.setEllipsize(android.text.TextUtils.TruncateAt.END);
        cardName.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams nameLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        nameLp.topMargin = dp(2);
        cardUi.addView(cardName, nameLp);

        cardStatus = new TextView(getContext());
        cardStatus.setTextColor(0xFFB8A6FF);
        cardStatus.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        LinearLayout.LayoutParams stLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        stLp.topMargin = dp(3);
        cardUi.addView(cardStatus, stLp);

        // 大头像（紫描边圆）
        FrameLayout ring = new FrameLayout(getContext());
        GradientDrawable ringBg = new GradientDrawable();
        ringBg.setShape(GradientDrawable.OVAL);
        ringBg.setColor(0x1A7C5CFC);
        ringBg.setStroke(dp(3), 0xFF7C5CFC);
        ring.setBackground(ringBg);
        ring.setPadding(dp(3), dp(3), dp(3), dp(3));
        cardAvatar = makeAvatar(dp(112), 0);
        ring.addView(cardAvatar, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        LinearLayout.LayoutParams avLp = new LinearLayout.LayoutParams(dp(112), dp(112));
        avLp.topMargin = dp(16);
        cardUi.addView(ring, avLp);

        // 更换通话背景（视频模式显示；点击 = 回应用上传，应用内 resume 自动回到完整通话页）
        TextView bgPill = new TextView(getContext());
        bgPill.setText("📷 更换通话背景");
        bgPill.setTextColor(0xD9FFFFFF);
        bgPill.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        bgPill.setGravity(Gravity.CENTER);
        GradientDrawable pillBg = new GradientDrawable();
        pillBg.setColor(0xB3141019);
        pillBg.setCornerRadius(dp(18));
        bgPill.setBackground(pillBg);
        bgPill.setPadding(dp(14), dp(6), dp(14), dp(6));
        bgPill.setOnClickListener(v -> { try { bringAppToFront(); } catch (Throwable t) {} });
        LinearLayout.LayoutParams pillLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        pillLp.topMargin = dp(14);
        cardUi.addView(bgPill, pillLp);
        bgPill.setTag("bm-bg-pill");

        // 按钮排：语音/视频切换 · 静音 · 挂断 · 缩小
        LinearLayout btnRow = new LinearLayout(getContext());
        btnRow.setOrientation(LinearLayout.HORIZONTAL);
        btnRow.setGravity(Gravity.CENTER_VERTICAL);

        TextView camBtn = circleTextBtn("📷", dp(44), 0xFF322B40, 17, Color.WHITE);
        camBtn.setOnClickListener(v -> { try { toggleCallKind(); } catch (Throwable t) {} });
        btnRow.addView(camBtn, new LinearLayout.LayoutParams(dp(44), dp(44)));

        muteBtn = circleTextBtn("🎙", dp(44), 0xFF322B40, 17, Color.WHITE);
        muteBtn.setOnClickListener(v -> {
            try {
                muted = !muted;
                muteBtn.setText(muted ? "🔇" : "🎙");
            } catch (Throwable t) {}
        });
        LinearLayout.LayoutParams muteLp = new LinearLayout.LayoutParams(dp(44), dp(44));
        muteLp.leftMargin = dp(10);
        btnRow.addView(muteBtn, muteLp);

        TextView hangupBtn = circleTextBtn("📞", dp(56), 0xFFFF6B6B, 21, Color.WHITE);
        hangupBtn.setRotation(135f);
        hangupBtn.setOnClickListener(v -> { try { fireJsEvent("onHangup", new JSObject()); postRemove(); } catch (Throwable t) {} });
        LinearLayout.LayoutParams hupLp = new LinearLayout.LayoutParams(dp(56), dp(56));
        hupLp.leftMargin = dp(12);
        btnRow.addView(hangupBtn, hupLp);

        TextView minBtn = circleTextBtn("▣", dp(44), 0xFF322B40, 17, Color.WHITE);
        minBtn.setOnClickListener(v -> { try { switchForm(0); } catch (Throwable t) {} });
        LinearLayout.LayoutParams minLp = new LinearLayout.LayoutParams(dp(44), dp(44));
        minLp.leftMargin = dp(10);
        btnRow.addView(minBtn, minLp);

        LinearLayout.LayoutParams rowLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rowLp.topMargin = dp(18);
        cardUi.addView(btnRow, rowLp);

        TextView hint = new TextView(getContext());
        hint.setText("挂断后聊天里会显示通话时长");
        hint.setTextColor(0x80FFFFFF);
        hint.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10);
        LinearLayout.LayoutParams hintLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        hintLp.topMargin = dp(12);
        cardUi.addView(hint, hintLp);

        cardFixed.addView(cardUi, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // 小眼镜（视频+有背景时显示）：隐藏 UI 只看背景。
        // 20261003da：图标从 emoji(👁/🙈) 改为用户指定的图片资源（bm_eye_open/bm_eye_closed）；
        // 点击时同步把背景 alpha 切到全显（uiHidden 时 1.0），对齐应用内「小眼睛=隐藏 UI 与遮罩直接看图」，
        // 修复 uiHidden 时背景仍残留 0.38 透明度的问题；恢复时回到 0.38 与应用内 call-screen-bg 一致。
        eyeBtn = new ImageView(getContext());
        eyeBtn.setImageResource(R.drawable.bm_eye_open);
        eyeBtn.setScaleType(ImageView.ScaleType.CENTER_CROP);
        GradientDrawable eyeBg = new GradientDrawable();
        eyeBg.setShape(GradientDrawable.OVAL);
        eyeBg.setColor(0x66141019);
        eyeBtn.setBackground(eyeBg);
        eyeBtn.setOutlineProvider(new ViewOutlineProvider() {
            @Override
            public void getOutline(View view, android.graphics.Outline outline) {
                try { outline.setOval(0, 0, view.getWidth(), view.getHeight()); } catch (Throwable t) {}
            }
        });
        eyeBtn.setClipToOutline(true);
        eyeBtn.setOnClickListener(v -> {
            try {
                uiHidden = !uiHidden;
                cardUi.setVisibility(uiHidden ? View.GONE : View.VISIBLE);
                cardBg.setAlpha(uiHidden ? 1f : 0.38f);
                eyeBtn.setImageResource(uiHidden ? R.drawable.bm_eye_closed : R.drawable.bm_eye_open);
            } catch (Throwable t) {}
        });
        // 20261004dg：34→40dp、右距 12→14dp、上距 10→12dp——同手柄，贴屏缘时保证可点
        FrameLayout.LayoutParams eyeLp = new FrameLayout.LayoutParams(dp(40), dp(40));
        eyeLp.gravity = Gravity.TOP | Gravity.END;
        eyeLp.topMargin = dp(12);
        eyeLp.rightMargin = dp(14);
        cardFixed.addView(eyeBtn, eyeLp);
        eyeBtn.setVisibility(View.GONE);

        // 右下角缩放手柄：拖拽等比缩放 0.5~1.15
        // 20261004dg：30→38dp 且右/下距内移（10/12dp）——窗口贴屏缘（放大钳制后）时
        // 手柄容易压在系统手势条/背手势区上，加大+内移保证摸得到、缩得回去
        TextView resizeHandle = circleTextBtn("⤢", dp(38), 0x66141019, 15, 0xFFB8A6FF);
        FrameLayout.LayoutParams rhLp = new FrameLayout.LayoutParams(dp(38), dp(38));
        rhLp.gravity = Gravity.BOTTOM | Gravity.END;
        rhLp.bottomMargin = dp(12);
        rhLp.rightMargin = dp(10);
        cardFixed.addView(resizeHandle, rhLp);
        resizeHandle.setOnTouchListener(new View.OnTouchListener() {
            float sx = 0, sy = 0;
            float baseScale = 1f;
            @Override
            public boolean onTouch(View v, MotionEvent e) {
                try {
                    switch (e.getAction()) {
                        case MotionEvent.ACTION_DOWN:
                            sx = e.getRawX();
                            sy = e.getRawY();
                            baseScale = cardScale;
                            return true;
                        case MotionEvent.ACTION_MOVE: {
                            float s = baseScale + ((e.getRawX() - sx) + (e.getRawY() - sy)) / 700f;
                            cardScale = Math.max(0.5f, Math.min(1.15f, s));
                            applyCardWindowSize();
                            return true;
                        }
                        default:
                            return true;
                    }
                } catch (Throwable t) {
                    return true;
                }
            }
        });

        cardHost.addView(cardFixed, new FrameLayout.LayoutParams(cardNaturalW, cardNaturalH));
        root.addView(cardHost, new FrameLayout.LayoutParams(cardNaturalW, cardNaturalH));

        // 头像上屏（三形态共用同一张图）
        setAvatarBitmap(squareAvatar, avatarBmp, charName);
        setAvatarBitmap(barAvatar, avatarBmp, charName);
        setAvatarBitmap(cardAvatar, avatarBmp, charName);
        refreshCardKind();

        // 窗口类型：Android 8.0+ 用 TYPE_APPLICATION_OVERLAY（系统级悬浮窗），老版本 TYPE_PHONE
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
        layoutParams.y = dp(140);

        windowManager.addView(root, layoutParams);
        viewAttached = true;

        // 手势交互：拖动 = 移动；单击 = 形态切换（1号⇄长条）；双击 = 进入应用。
        // 按钮自身可点击会优先消费触摸（子 View 先于父容器），父容器 onTouch 只收到非按钮区域。
        root.setOnTouchListener(new View.OnTouchListener() {
            float startX = 0, startY = 0, touchX = 0, touchY = 0;
            boolean localDragging = false;
            long lastUpTime = 0;
            float lastUpX = 0, lastUpY = 0;
            Runnable pendingSingleTap = null;

            @Override
            public boolean onTouch(View v, MotionEvent e) {
                try {
                    switch (e.getAction()) {
                        case MotionEvent.ACTION_DOWN:
                            startX = layoutParams.x;
                            startY = layoutParams.y;
                            touchX = e.getRawX();
                            touchY = e.getRawY();
                            localDragging = false;
                            return true;
                        case MotionEvent.ACTION_MOVE: {
                            float dx = e.getRawX() - touchX;
                            float dy = e.getRawY() - touchY;
                            if (!localDragging && Math.abs(dx) < 4 && Math.abs(dy) < 4) return true;
                            localDragging = true;
                            if (pendingSingleTap != null) { root.removeCallbacks(pendingSingleTap); pendingSingleTap = null; }
                            layoutParams.x = (int) (startX + dx);
                            layoutParams.y = (int) (startY + dy);
                            try { windowManager.updateViewLayout(overlayRoot, layoutParams); } catch (Throwable t2) {}
                            return true;
                        }
                        case MotionEvent.ACTION_UP: {
                            if (localDragging) { lastUpTime = 0; return true; }
                            long now = SystemClock.elapsedRealtime();
                            boolean isDouble = (now - lastUpTime) < 300
                                    && Math.abs(e.getRawX() - lastUpX) < dp(8)
                                    && Math.abs(e.getRawY() - lastUpY) < dp(8);
                            if (isDouble) {
                                if (pendingSingleTap != null) { root.removeCallbacks(pendingSingleTap); pendingSingleTap = null; }
                                lastUpTime = 0;
                                bringAppToFront(); // 双击 = 进入白日梦（内部已加固：先 moveToFront，移除悬浮窗延后一帧）
                                return true;
                            }
                            lastUpTime = now;
                            lastUpX = e.getRawX();
                            lastUpY = e.getRawY();
                            pendingSingleTap = () -> {
                                pendingSingleTap = null;
                                // 单击形态切换：1号 → 长条；长条 → 1号；2号不响应（防误触缩小）
                                if (form == 0) switchForm(1);
                                else if (form == 1) switchForm(0);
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
        });

        // 原生自走计时：每秒刷新三形态时间文字（JS 冻结时系统层照样跳动）
        startTicking();
    }

    /* 语音⇄视频切换（2号卡片内） */
    private void toggleCallKind() {
        callKind = "video".equals(callKind) ? "voice" : "video";
        refreshCardKind();
        JSObject data = new JSObject();
        data.put("kind", callKind);
        fireJsEvent("onKindChange", data);
    }

    /* 按 kind 刷新卡片 UI：状态文案 / 背景层 / 小眼镜 / 更换背景按钮可见性 */
    private void refreshCardKind() {
        try {
            if (cardStatus != null) cardStatus.setText("video".equals(callKind) ? "视频通话中…" : "语音通话中…");
            boolean video = "video".equals(callKind);
            boolean hasBg = bgBitmap != null;
            if (cardBg != null) {
                if (video && hasBg) {
                    cardBg.setImageBitmap(bgBitmap);
                    cardBg.setVisibility(View.VISIBLE);
                } else {
                    cardBg.setVisibility(View.GONE);
                }
            }
            if (eyeBtn != null) eyeBtn.setVisibility(video && hasBg ? View.VISIBLE : View.GONE);
            View pill = cardFixed != null ? cardFixed.findViewWithTag("bm-bg-pill") : null;
            if (pill != null) pill.setVisibility(video ? View.VISIBLE : View.GONE);
            if (!video && cardUi != null) {
                cardUi.setVisibility(View.VISIBLE); // 切回语音时确保 UI 可见
                uiHidden = false;
                if (cardBg != null) cardBg.setAlpha(0.38f);   // 20261003da：背景透明度一并复位
                if (eyeBtn != null) eyeBtn.setImageResource(R.drawable.bm_eye_open);
            }
        } catch (Throwable t) {}
    }

    /* 形态切换：显隐三个容器 + 窗口尺寸（2号 = 自然尺寸 × 缩放） */
    private void switchForm(int f) {
        form = f;
        if (overlayRoot == null || layoutParams == null || windowManager == null) return;
        try {
            if (squareView != null) squareView.setVisibility(f == 0 ? View.VISIBLE : View.GONE);
            if (barView != null) barView.setVisibility(f == 1 ? View.VISIBLE : View.GONE);
            if (cardHost != null) cardHost.setVisibility(f == 2 ? View.VISIBLE : View.GONE);
            if (f == 2) {
                applyCardWindowSize();
            } else {
                layoutParams.width = WindowManager.LayoutParams.WRAP_CONTENT;
                layoutParams.height = WindowManager.LayoutParams.WRAP_CONTENT;
            }
            windowManager.updateViewLayout(overlayRoot, layoutParams);
        } catch (Throwable t) {}
    }

    /** 2号窗口尺寸 = 自然尺寸 × 缩放。
     *  20261004 变形修复：真机（ColorOS）上 setScaleX/Y（View 属性，立即生效）与
     *  updateViewLayout（WMS relayout 事务）是两条更新轨——快速连续拖拽缩放手柄时，
     *  relayout 事务会被节流/合并/丢失，而 scale 已生效 → 「窗口尺寸 ≠ 内容视觉尺寸」
     *  的稳定态变形（内容偏在窗口一角、另一侧大片空白）。修复 = 每次更新后延迟一帧
     *  再校准重发一次（repost=false 不再续 post，杜绝循环），稳定态必然对齐。 */
    private void applyCardWindowSize() {
        applyCardWindowSize(true);
    }

    private void applyCardWindowSize(boolean repost) {
        try {
            if (overlayRoot == null || layoutParams == null || windowManager == null || cardFixed == null) return;
            int w = (int) (cardNaturalW * cardScale);
            int h = (int) (cardNaturalH * cardScale);
            layoutParams.width = w;
            layoutParams.height = h;
            // 20261004df：放大到最大（1.15 倍）后不能缩小的修复——窗口带 FLAG_LAYOUT_NO_LIMITS
            // 允许越出屏幕，用户把窗口拖到屏幕边缘附近再放大时，右下角的缩放手柄会整体或
            // 大部跑出屏外，摸不到手柄就「不能缩小」。每次窗口尺寸更新前把 x/y 钳回屏内
            // （只收右/下缘，不动用户拖放的自由）。
            clampCardWindowToScreen();
            // 20261004dh：放大到最大后眼睛/手柄点不到的真正根因——cardFixed 用 setScaleX/Y
            // 视觉放大（pivot=左上角），但父容器 cardHost 的**布局尺寸**始终是 cardNaturalW×H
            // （296×344），从未跟随放大。眼睛(TOP|END)/手柄(BOTTOM|END) 视觉上被 scale 推到
            // natural×scale 的右/下边缘，即落在 cardHost 布局边界之外；而 ViewGroup 触摸分发
            // （isTransformedTouchPointInView）按**布局边界**判断，落在边界外的触摸点根本不分发
            // 下去 → 眼睛/手柄视觉可见却点不到（挂断/切换按钮在 cardUi 内、位于布局边界内故正常，
            // 与实测症状完全吻合）。修复 = 同步把 cardHost 布局尺寸放大到 natural×scale，
            // 让触摸分发边界与视觉边界对齐（cardFixed 布局保持 natural + setScaleX/Y 不变，
            // 视觉正好铺满放大后的 cardHost，等比缩放效果不变）。
            if (cardHost != null) {
                FrameLayout.LayoutParams hostLp = (FrameLayout.LayoutParams) cardHost.getLayoutParams();
                if (hostLp == null) hostLp = new FrameLayout.LayoutParams(w, h);
                hostLp.width = w;
                hostLp.height = h;
                cardHost.setLayoutParams(hostLp);
            }
            cardFixed.setScaleX(cardScale);
            cardFixed.setScaleY(cardScale);
            windowManager.updateViewLayout(overlayRoot, layoutParams);
            if (repost && overlayRoot != null) {
                final View rootRef = overlayRoot;
                rootRef.post(() -> {
                    try { if (form == 2) applyCardWindowSize(false); } catch (Throwable t) {}
                });
            }
        } catch (Throwable t) {}
    }

    /** 20261004df：把 2 号窗口右/下缘收回屏内（配合缩放修复，见 applyCardWindowSize 注释）。
     *  20261004dg：补左/上缘（x/y ≥ 0）——拖动路径无钳制，把窗口拖出左/上屏后右上角
     *  小眼睛会整颗跑出屏（点不到眼睛），与「放大后不能缩小」同类的可达性陷阱；
     *  与 JS 版浮窗（6px 边距全窗钳回视口）行为对齐。 */
    private void clampCardWindowToScreen() {
        try {
            if (layoutParams == null) return;
            android.util.DisplayMetrics dm = android.content.res.Resources.getSystem().getDisplayMetrics();
            int screenW = dm.widthPixels;
            int screenH = dm.heightPixels;
            if (layoutParams.width > 0 && layoutParams.x + layoutParams.width > screenW) {
                layoutParams.x = Math.max(0, screenW - layoutParams.width);
            }
            if (layoutParams.height > 0 && layoutParams.y + layoutParams.height > screenH) {
                layoutParams.y = Math.max(0, screenH - layoutParams.height);
            }
            if (layoutParams.x < 0) layoutParams.x = 0;
            if (layoutParams.y < 0) layoutParams.y = 0;
        } catch (Throwable t) {}
    }

    /* ============ 计时 ============ */

    private void startTicking() {
        stopTicking();
        try {
            startElapsed = SystemClock.elapsedRealtime();
            tickHandler = new Handler(Looper.getMainLooper());
            tickRunnable = new Runnable() {
                @Override
                public void run() {
                    try {
                        int s = baseSec + (int) ((SystemClock.elapsedRealtime() - startElapsed) / 1000);
                        String t = fmtDur(s);
                        // 20261004dj：时间显示残缺修复——fmtDur 恒输出 %02d:%02d（秒位恒两位），
                        // 真机截图出现「02:0」/长条时间行整行不显示，文本本身不可能缺位，是 ColorOS
                        // 悬浮窗每秒 setText 的局部重绘残缺（与 20261004db 的 surface 停更同族）。
                        // 三件套加固：SPANNABLE 强制走 Spannable 重绘路径（部分 ROM setText 不刷字
                        // 的已知 workaround）+ invalidate 全量重绘 + minWidth 锁文本区稳定。
                        if (squareTime != null) { squareTime.setText(t, TextView.BufferType.SPANNABLE); squareTime.invalidate(); }
                        if (barTime != null) { barTime.setText(t, TextView.BufferType.SPANNABLE); barTime.invalidate(); }
                        if (cardTimer != null) { cardTimer.setText(t, TextView.BufferType.SPANNABLE); cardTimer.invalidate(); }
                        // 20261004：2号卡片缩放失步自愈——每秒校验窗口尺寸/视图缩放是否与 cardScale
                        // 一致（拖拽中 relayout 丢失的残留），不一致就按当前 cardScale 重新对齐一次
                        if (form == 2 && layoutParams != null && overlayRoot != null && cardFixed != null) {
                            int wantW = (int) (cardNaturalW * cardScale);
                            int wantH = (int) (cardNaturalH * cardScale);
                            boolean sizeOff = layoutParams.width != wantW || layoutParams.height != wantH;
                            boolean scaleOff = Math.abs(cardFixed.getScaleX() - cardScale) > 0.001f
                                    || Math.abs(cardFixed.getScaleY() - cardScale) > 0.001f;
                            // 20261004df：出屏自愈——拖动路径（onTouch MOVE 直接 updateViewLayout）
                            // 不经过 applyCardWindowSize 的钳制，用户把窗口拖到屏缘外时右下角
                            // 缩放手柄会跑出屏摸不到（"放大到最大就不能缩小"的另一半根因）。
                            // 每秒巡检出屏就拉回（只收右/下缘，不动拖放自由）。
                            // 20261004dg：左/上缘一并检出（x<0/y<0 时眼睛不可达）。
                            boolean posOff = false;
                            try {
                                android.util.DisplayMetrics dm = android.content.res.Resources.getSystem().getDisplayMetrics();
                                posOff = layoutParams.x + layoutParams.width > dm.widthPixels
                                        || layoutParams.y + layoutParams.height > dm.heightPixels
                                        || layoutParams.x < 0
                                        || layoutParams.y < 0;
                            } catch (Throwable t2) {}
                            if (sizeOff || scaleOff || posOff) applyCardWindowSize(false);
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

    private String fmtDur(int s) {
        // 20261004：恢复全「分:秒」显示（取消 1 小时进位），与 JS formatDurShort 保持一致；
        // 分钟数自然增长（如 114:23），不再切「X小时Y分」。
        return String.format("%02d:%02d", s / 60, s % 60);
    }

    /* ============ 通用小部件 ============ */

    /** 圆形文字按钮（底色圆 + 居中字符） */
    private TextView circleTextBtn(String text, int sizePx, int bgColor, float sp, int textColor) {
        TextView tv = new TextView(getContext());
        tv.setText(text);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        tv.setTextColor(textColor);
        tv.setGravity(Gravity.CENTER);
        GradientDrawable bg = new GradientDrawable();
        bg.setShape(GradientDrawable.OVAL);
        bg.setColor(bgColor);
        tv.setBackground(bg);
        return tv;
    }

    /** 头像槽：圆形裁切容器，含「首字占位」与「图片」两个子 View（按需切换） */
    private FrameLayout makeAvatar(int sizePx, int strokeDp) {
        FrameLayout slot = new FrameLayout(getContext());
        GradientDrawable bg = new GradientDrawable();
        bg.setShape(GradientDrawable.OVAL);
        bg.setColor(0xFF7C5CFC);
        if (strokeDp > 0) bg.setStroke(dp(strokeDp), 0xFF7C5CFC);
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
        letter.setTextColor(Color.WHITE);
        letter.setTextSize(TypedValue.COMPLEX_UNIT_SP, Math.max(12, sizePx / dp(1) * 0.42f));
        letter.setGravity(Gravity.CENTER);
        slot.addView(letter, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        ImageView img = new ImageView(getContext());
        img.setTag("bm-av-img");
        img.setScaleType(ImageView.ScaleType.CENTER_CROP);
        img.setVisibility(View.GONE);
        slot.addView(img, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        return slot;
    }

    /** 头像上屏：有图用圆形裁切图，无图回落首字 */
    private void setAvatarBitmap(FrameLayout slot, Bitmap bmp, String name) {
        if (slot == null) return;
        try {
            ImageView img = slot.findViewWithTag("bm-av-img");
            TextView letter = slot.findViewWithTag("bm-av-letter");
            if (bmp != null && img != null) {
                RoundedBitmapDrawable rd = RoundedBitmapDrawableFactory.create(getContext().getResources(), bmp);
                rd.setCircular(true);
                img.setImageDrawable(rd);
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

    /** dataURL → 采样压缩 Bitmap；失败返回 null（绝不抛异常） */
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

    /** 通知 JS 层事件（onHangup / onKindChange）；全路径吞异常 */
    private void fireJsEvent(String name, JSObject data) {
        try {
            if (getActivity() != null) {
                getActivity().runOnUiThread(() -> {
                    try { notifyListeners(name, data != null ? data : new JSObject()); } catch (Throwable t) {}
                });
            } else {
                try { notifyListeners(name, data != null ? data : new JSObject()); } catch (Throwable t) {}
            }
        } catch (Throwable t) {}
    }

    /** 延后一帧移除悬浮窗（避免在触摸/点击分发中同步 removeView） */
    private void postRemove() {
        try {
            if (overlayRoot != null) overlayRoot.post(() -> { try { removeOverlay(); } catch (Throwable t) {} });
            else removeOverlay();
        } catch (Throwable t) {
            try { removeOverlay(); } catch (Throwable t2) {}
        }
    }

    private void removeOverlay() {
        try {
            if (viewAttached && overlayRoot != null && windowManager != null) {
                windowManager.removeView(overlayRoot);
            }
        } catch (Throwable t) {}
        overlayRoot = null;
        viewAttached = false;
        windowManager = null;
        squareView = null;
        barView = null;
        cardHost = null;
        cardFixed = null;
        cardBg = null;
        cardUi = null;
        squareTime = null;
        barTime = null;
        cardTimer = null;
        cardStatus = null;
        squareAvatar = null;
        barAvatar = null;
        cardAvatar = null;
        barNameView = null;
        eyeBtn = null;
        muteBtn = null;
        bgBitmap = null;
        uiHidden = false;
        muted = false;
        cardScale = 1f;
        form = 0;
    }

    /** 回到应用：优先 moveToFront（不重建 Activity / WebView / 不重播开屏），
        失败再 launchIntent 兜底；悬浮窗移除一律延后一帧。
        20261030：双击进入时先 fireJsEvent("onEnterApp") 通知 JS 恢复通话界面，
        悬浮窗移除延后一帧（postRemove）——JS 收到事件后 hide 原生窗 + 重建软件内通话，
        通话本体（_callActive）在 JS 内存里不丢，通话不断。 */
    private void bringAppToFront() {
        try {
            fireJsEvent("onEnterApp", new JSObject());
            postRemove(); // 先安排移除（延后一帧，不在触摸分发中移除窗口）
            android.app.ActivityManager am = (android.app.ActivityManager) getContext().getSystemService(Context.ACTIVITY_SERVICE);
            if (am != null) {
                java.util.List<android.app.ActivityManager.AppTask> tasks = null;
                try { tasks = am.getAppTasks(); } catch (Throwable t) { tasks = null; }
                if (tasks != null && !tasks.isEmpty()) {
                    try { tasks.get(0).moveToFront(); return; } catch (Throwable t) { /* 落到兜底 */ }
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
