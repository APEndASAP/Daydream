package com.bairimeng.background;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import java.util.List;

/**
 * 白日梦后台主动消息「到期广播接收器」。
 *
 * 触发来源：
 *   1. AlarmManager 精确闹钟到点（ACTION_TASK_DUE）；
 *   2. BOOT_COMPLETED / LOCKED_BOOT_COMPLETED（进程重启后重排未完成闹钟）。
 *
 * 核心约束（审计要求）：
 *   - 不依赖静态插件实例做「任务是否完成」判断或「跨进程恢复」——一律先读 BmTaskStore（SharedPreferences）；
 *   - 静态实例只用于「进程存活且 WebView 已初始化」时把到期事件实时推给 JS；
 *   - WebView 不存在 / 插件实例为 null / 进程刚重启 → 保留 pending 任务 + 发引导通知兜底，
 *     绝不做任何「假装完成」的标记。
 */
public class BmBackgroundReceiver extends BroadcastReceiver {

    private static final String CHANNEL_ID = "bm-background";
    /** 四季内容类任务类别：与私聊（proactive/summon/...）完全分开，且不产生任何通知 */
    private static final String SEASON_NOTE_KIND = "seasonNote";   // 四季 · 留言
    private static final String SEASON_CARE_KIND = "seasonCare";   // 四季 · 照料
    /* 20261205：私聊「主动消息」任务（随机固定间隔 / 固定间隔共用）。
       这类任务的通知由 JS 那边原有的 LocalNotifications 预排闹钟负责（那条链路没动），
       这里只负责「唤醒 JS 生成消息 / 回前台补处理」。
       如果这里也弹一张引导通知，同一时刻就会冒出两条一模一样的「TA 发来消息」，
       所以它同样进「不发引导通知」名单。 */
    private static final String PROACTIVE_MSG_KIND = "proactiveMsg";
    private static final String CHANNEL_NAME = "白日梦后台消息";

    /** 四季的「内容类」任务（留言 / 照料）：只在四季里留痕，不属于通知类 */
    private static boolean isSeasonContentKind(String kind) {
        return SEASON_NOTE_KIND.equals(kind) || SEASON_CARE_KIND.equals(kind);
    }

    /** 通知由别的链路负责、这里绝不能再弹的任务（避免同一时刻双通知） */
    private static boolean isSilentKind(String kind) {
        return isSeasonContentKind(kind) || PROACTIVE_MSG_KIND.equals(kind);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        try {
            String action = intent == null ? null : intent.getAction();

            // 开机/重启：读任务表，重排所有「未完成且未过期」的闹钟
            // 注：ACTION_QUICKBOOT_POWERON 是部分厂商（华为/小米等）的快速开机广播，非标准 SDK 常量，
            //     必须用字符串字面量匹配，否则编译期找不到 Intent.ACTION_QUICKBOOT_POWERON。
            if (Intent.ACTION_BOOT_COMPLETED.equals(action)
                    || Intent.ACTION_LOCKED_BOOT_COMPLETED.equals(action)
                    || "android.intent.action.QUICKBOOT_POWERON".equals(action)) {
                reschedulePending(context);
                return;
            }

            // 到期闹钟
            if (BmBackgroundPlugin.ACTION_TASK_DUE.equals(action)) {
                String taskId = intent.getStringExtra("taskId");
                if (taskId == null || taskId.isEmpty()) return;
                onTaskDue(context, taskId);
            }
        } catch (Throwable t) {
            android.util.Log.e("BmBackground", "onReceive failed: " + t.getMessage());
        }
    }

    /** 到期处理：先读任务表判 done，再决定推 JS 还是兜底通知。 */
    private void onTaskDue(Context context, String taskId) {
        // 1. 独立读任务表（权威），不依赖插件实例
        BmTaskStore.BgTask task = BmTaskStore.get(context, taskId);
        if (task == null || "done".equals(task.state)) {
            return; // 已清理/已完成 → 幂等跳过
        }

        // 2. 尝试通过插件实例推事件（进程存活 + WebView 已初始化的通信捷径）
        //    emitDue 内部判实例/桥/WebView 存活，任一缺失返回 false → 走兜底通知
        boolean pushed = BmBackgroundPlugin.emitDue(taskId, task.charId, task.dueAt);
        if (pushed) {
            /* 20261223d：到点把事件推给 JS 后，短暂持一把 CPU 唤醒锁——
               主动消息要在后台完成「生成 / 落库 / 掷目光 / 目光拉回前台」，若 CPU 立刻睡下去，
               JS 的异步链路会停在半路，拉回就失效了。只对「真的推给了 JS」的任务持锁 45 秒，
               超时自动释放；WebView 不在（pushed=false）不持锁。 */
            try {
                android.os.PowerManager pm = (android.os.PowerManager) context
                        .getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    android.os.PowerManager.WakeLock wl = pm.newWakeLock(
                            android.os.PowerManager.PARTIAL_WAKE_LOCK, "bairimeng:bgtask");
                    wl.setReferenceCounted(false);
                    wl.acquire(45000);
                }
            } catch (Throwable t) {}
        }
        if (!pushed) {
            // WebView 不可用 → 保留 pending 等回前台 recoverDue 处理。
            // 四季的内容类任务（kind=seasonNote / seasonCare）玩家明确要求**不是通知类**，
            // 不许弹任何通知，也不许借用私聊那条「TA 发来消息」的引导通知。
            // 20261205：主动消息任务（kind=proactiveMsg）同理——它的通知由 JS 的 LocalNotifications
            //   预排闹钟负责，这里再弹就是同一时刻两条一样的通知。
            if (!isSilentKind(task.kind)) {
                sendGuideNotification(context, task);
            }
        }
    }

    /** 引导通知兜底：不含真实内容，只引导用户打开查看（真实内容由回前台 JS 补处理）。 */
    private void sendGuideNotification(Context context, BmTaskStore.BgTask task) {
        try {
            ensureChannel(context);
            String title = (task.name == null || task.name.isEmpty() ? "访客" : task.name) + " 发来消息";
            String body = "给你发来了新消息，打开看看吧";

            Intent launch = new Intent(Intent.ACTION_MAIN);
            launch.setComponent(new ComponentName(context, "com.bairimeng.app.MainActivity"));
            launch.addCategory(Intent.CATEGORY_LAUNCHER);
            launch.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                piFlags |= PendingIntent.FLAG_IMMUTABLE;
            }
            PendingIntent contentIntent = PendingIntent.getActivity(context, task.taskId.hashCode(), launch, piFlags);

            Notification notification = new NotificationCompat.Builder(context, CHANNEL_ID)
                    .setSmallIcon(android.R.drawable.stat_notify_chat)
                    .setContentTitle(title)
                    .setContentText(body)
                    .setAutoCancel(true)
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                    .setContentIntent(contentIntent)
                    .build();

            NotificationManagerCompat.from(context).notify(task.taskId.hashCode(), notification);
        } catch (Throwable t) {
            android.util.Log.e("BmBackground", "sendGuideNotification failed: " + t.getMessage());
        }
    }

    /** 开机重排：把所有未完成任务的闹钟重新排上（已过期的不排，等回前台 recoverDue）。 */
    private void reschedulePending(Context context) {
        try {
            long now = System.currentTimeMillis();
            List<BmTaskStore.BgTask> list = BmTaskStore.pending(context);
            for (BmTaskStore.BgTask t : list) {
                if (t.dueAt > now) {
                    BmBackgroundPlugin.scheduleAlarm(context, t.taskId, t.dueAt);
                }
            }
        } catch (Throwable t) {
            android.util.Log.e("BmBackground", "reschedulePending failed: " + t.getMessage());
        }
    }

    private void ensureChannel(Context context) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null && nm.getNotificationChannel(CHANNEL_ID) == null) {
                    NotificationChannel ch = new NotificationChannel(CHANNEL_ID, CHANNEL_NAME, NotificationManager.IMPORTANCE_HIGH);
                    ch.setDescription("白日梦后台主动消息引导通知");
                    nm.createNotificationChannel(ch);
                }
            }
        } catch (Throwable t) {
            android.util.Log.e("BmBackground", "ensureChannel failed: " + t.getMessage());
        }
    }
}
