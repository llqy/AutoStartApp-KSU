package com.autostart;

import android.content.Context;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;

import java.io.File;
import java.io.FileOutputStream;
import java.lang.reflect.Method;

/**
 * 「静默启动 / 无界面启动」守护进程。
 *
 * 通过 app_process 以 root 身份运行，创建一块私人虚拟显示器（VIRTUAL_DISPLAY_FLAG_OWN_CONTENT_ONLY：
 * 不镜像物理屏幕、不会显示在任何真实屏幕上），并长期持有它；ctl.sh 随后用
 * `am start --display <该虚拟屏幕的 id> -n <组件>` 把应用启动到这块虚拟屏幕上。
 *
 * 效果：应用认为自己正常在前台运行（进程常驻、Activity 完成启动与绘制），但手机物理屏幕上
 * 什么界面都不会出现；只要本进程活着，虚拟屏幕和上面的应用就一直保持运行。
 *
 * 用法：
 *   CLASSPATH=applist.dex /system/bin/app_process /system/bin com.autostart.Headless \
 *       <displayIdFile> <pidFile> [width height dpi]
 *
 * 成功时把虚拟屏幕 id 写入 displayIdFile、自身 pid 写入 pidFile，并在 stderr 打印 HEADLESS_READY。
 */
public class Headless {

    private static final int DEFAULT_WIDTH = 540;
    private static final int DEFAULT_HEIGHT = 1200;
    private static final int DEFAULT_DPI = 240;

    public static void main(String[] args) {
        String idFile = args.length > 0 ? args[0] : "/data/adb/autostart_app/headless.display";
        String pidFile = args.length > 1 ? args[1] : "/data/adb/autostart_app/headless.pid";

        try {
            bypassHiddenApi();
            if (Looper.myLooper() == null) {
                Looper.prepareMainLooper();
            }

            int w = args.length > 2 ? parseInt(args[2], DEFAULT_WIDTH) : DEFAULT_WIDTH;
            int h = args.length > 3 ? parseInt(args[3], DEFAULT_HEIGHT) : DEFAULT_HEIGHT;
            int dpi = args.length > 4 ? parseInt(args[4], DEFAULT_DPI) : DEFAULT_DPI;
            if (w < 64) w = DEFAULT_WIDTH;
            if (h < 64) h = DEFAULT_HEIGHT;
            if (dpi < 72) dpi = DEFAULT_DPI;

            Context ctx = getSystemContext();
            DisplayManager dm = (DisplayManager) ctx.getSystemService(Context.DISPLAY_SERVICE);
            if (dm == null) throw new IllegalStateException("DisplayManager unavailable");

            // 用一个 ImageReader 的 Surface 接收虚拟屏幕画面并立刻丢弃：
            // SurfaceFlinger 有消费者就不会反压应用绘制，画面也只会进这个 Surface，不会输出到任何真实屏幕。
            final ImageReader reader = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2);
            HandlerThread drainThread = new HandlerThread("autostart-drain");
            drainThread.start();
            reader.setOnImageAvailableListener(new ImageReader.OnImageAvailableListener() {
                @Override
                public void onImageAvailable(ImageReader r) {
                    try {
                        Image img = r.acquireLatestImage();
                        if (img != null) img.close();
                    } catch (Throwable ignored) {
                    }
                }
            }, new Handler(drainThread.getLooper()));

            VirtualDisplay vd = dm.createVirtualDisplay(
                    "autostart-headless", w, h, dpi, reader.getSurface(),
                    DisplayManager.VIRTUAL_DISPLAY_FLAG_OWN_CONTENT_ONLY);
            if (vd == null || vd.getDisplay() == null) {
                throw new IllegalStateException("createVirtualDisplay returned null");
            }
            int displayId = vd.getDisplay().getDisplayId();

            // 先写 pid 再写 display id：ctl.sh 以 display id 文件出现作为「准备就绪」的信号
            writeFileAtomic(pidFile, String.valueOf(android.os.Process.myPid()));
            writeFileAtomic(idFile, String.valueOf(displayId));
            System.err.println("HEADLESS_READY display=" + displayId + " w=" + w + " h=" + h
                    + " dpi=" + dpi + " pid=" + android.os.Process.myPid()
                    + " uid=" + android.os.Process.myUid());

            // 常驻：本进程活着，虚拟屏幕就存在，启动在上面的应用就一直保持运行
            while (true) {
                try {
                    Thread.sleep(60000L);
                } catch (InterruptedException ignored) {
                }
            }
        } catch (Throwable t) {
            try {
                System.err.println("HEADLESS_FAIL " + t);
                t.printStackTrace();
            } catch (Throwable ignored) {
            }
            deleteQuietly(idFile);
            deleteQuietly(pidFile);
            System.exit(1);
        }
    }

    private static int parseInt(String s, int def) {
        try {
            return Integer.parseInt(s.trim());
        } catch (Throwable t) {
            return def;
        }
    }

    private static void writeFileAtomic(String path, String content) throws Exception {
        File dst = new File(path);
        File parent = dst.getParentFile();
        if (parent != null && !parent.exists()) parent.mkdirs();
        File tmp = new File(path + ".tmp");
        FileOutputStream fos = new FileOutputStream(tmp);
        try {
            fos.write(content.getBytes("UTF-8"));
            fos.flush();
            try { fos.getFD().sync(); } catch (Throwable ignored) {}
        } finally {
            try { fos.close(); } catch (Throwable ignored) {}
        }
        if (!tmp.renameTo(dst)) {
            // 极少数文件系统不允许覆盖式 rename：退回直接写
            FileOutputStream f2 = new FileOutputStream(dst);
            try {
                f2.write(content.getBytes("UTF-8"));
                f2.flush();
            } finally {
                try { f2.close(); } catch (Throwable ignored) {}
            }
            deleteQuietly(tmp.getAbsolutePath());
        }
    }

    private static void deleteQuietly(String path) {
        try {
            new File(path).delete();
        } catch (Throwable ignored) {
        }
    }

    /**
     * Standard "free reflection" hidden-API bypass, so ActivityThread and friends
     * can be used from an app_process launched class.
     */
    private static void bypassHiddenApi() {
        try {
            Method forName = Class.class.getDeclaredMethod("forName", String.class);
            Method getDeclaredMethod = Class.class.getDeclaredMethod("getDeclaredMethod",
                    String.class, Class[].class);
            Class<?> vmRuntime = (Class<?>) forName.invoke(null, "dalvik.system.VMRuntime");
            Method getRuntime = (Method) getDeclaredMethod.invoke(vmRuntime, "getRuntime", null);
            Method setExemptions = (Method) getDeclaredMethod.invoke(vmRuntime,
                    "setHiddenApiExemptions", new Class[]{String[].class});
            Object runtime = getRuntime.invoke(null);
            setExemptions.invoke(runtime, new Object[]{new String[]{"L"}});
        } catch (Throwable ignored) {
        }
    }

    private static Context getSystemContext() throws Exception {
        Class<?> at = Class.forName("android.app.ActivityThread");
        Method systemMain = at.getDeclaredMethod("systemMain");
        Object thread = systemMain.invoke(null);
        Method getSystemContext = at.getDeclaredMethod("getSystemContext");
        Context ctx = (Context) getSystemContext.invoke(thread);
        if (ctx == null) throw new IllegalStateException("system context is null");
        return ctx;
    }
}