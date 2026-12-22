package com.autostart;

import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.res.Resources;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.os.Looper;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.FileReader;
import java.io.FileWriter;
import java.lang.reflect.Method;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Device-side helper for the AutoStart KernelSU module.
 * Run with: app_process /system/bin com.autostart.AppList <outJson> <iconDir> [iconPx]
 *
 * Outputs a JSON list of every launchable app (package, label, system flag)
 * and writes PNG icons to <iconDir>/<package>.png
 *
 * The "system" flag covers both classic system-partition apps and
 * vendor preinstalled data-apps (MIUI / HyperOS installs e.g. 时钟、日历、相册
 * under /data/app/<NamedDir>/ instead of /data/app/~~random==/).
 *
 * 除普通可启动应用外，还会收录系统自带、但没有桌面图标（无 LAUNCHER 入口）的隐藏入口，
 * 例如「音质音效」com.miui.misound/.HeadsetSettingsActivity。
 * 这类条目的 JSON 里多一个 "c" 字段（完整组件名 pkg/.Activity），启动时按组件名直接拉起。
 */
public class AppList {

    /** APK 位于这些分区时视为系统应用 */
    private static final String[] SYSTEM_PREFIXES = {
            "/system/", "/system_ext/", "/product/", "/vendor/", "/odm/",
            "/mi_ext/", "/cust/", "/preload/", "/oem/"
    };

    /** 隐藏入口候选里要跳过的活动类名关键字（调试页、透明中转、彩蛋等，不是给用户用的入口） */
    private static final String[] HIDDEN_SKIP_CLASS = {
            "Debug", "Transparent", "Trampoline", "Router", "Dessert",
            "Somnambulator", "ConfirmDialog", "Monkey"
    };

    public static void main(String[] args) {
        long t0 = System.currentTimeMillis();
        try {
            bypassHiddenApi();
            if (Looper.myLooper() == null) {
                Looper.prepareMainLooper();
            }

            String outJson = args.length > 0 ? args[0] : "/data/local/tmp/apps.json";
            String iconDir = args.length > 1 ? args[1] : "";
            int iconPx = args.length > 2 ? Integer.parseInt(args[2]) : 96;

            try { Typeface tf0 = Typeface.create("sans-serif", Typeface.NORMAL); if (System.getenv("APPLIST_DEBUG") != null) System.err.println("typeface ok"); } catch (Throwable tt) { if (System.getenv("APPLIST_DEBUG") != null) System.err.println("typeface fail " + tt); }
            Context ctx = getSystemContext();
            PackageManager pm = ctx.getPackageManager();
            List<ApplicationInfo> installed = pm.getInstalledApplications(0);

            Map<String, AppEntry> apps = new LinkedHashMap<>();
            int icons = 0;
            Set<String> preinstall = loadPreinstallPackages();

            String homePkg = "";
            try {
                Intent homeIntent = new Intent(Intent.ACTION_MAIN);
                homeIntent.addCategory(Intent.CATEGORY_HOME);
                ResolveInfo hr = pm.resolveActivity(homeIntent, PackageManager.MATCH_DEFAULT_ONLY);
                if (hr != null && hr.activityInfo != null && hr.activityInfo.packageName != null) {
                    homePkg = hr.activityInfo.packageName;
                }
            } catch (Throwable ignored) {}

            File iconFolder = null;
            if (!iconDir.isEmpty()) {
                iconFolder = new File(iconDir);
                if (!iconFolder.exists()) iconFolder.mkdirs();
            }

            for (ApplicationInfo ai : installed) {
                try {
                    if (ai == null || ai.packageName == null) continue;
                    String pkg = ai.packageName;
                    if (apps.containsKey(pkg)) continue;

                    Intent launch = pm.getLaunchIntentForPackage(pkg);
                    boolean system = isSystemApp(ai, preinstall);
                    String comp = "";
                    String label;

                    if (launch == null) {
                        // 没有桌面入口：只有系统应用里、带 MAIN 活动的隐藏入口才收录（如 音质音效）
                        if (!system) continue;
                        HiddenEntry he = findHiddenEntry(pm, pkg, ai, homePkg);
                        if (he == null) continue;
                        comp = he.comp;
                        label = he.label;
                    } else {
                        try {
                            CharSequence cs = pm.getApplicationLabel(ai);
                            label = cs == null ? pkg : cs.toString().trim();
                        } catch (Throwable t) {
                            label = pkg;
                        }
                        if (label == null || label.isEmpty()) label = pkg;
                    }

                    String iconName = safeName(pkg) + ".png";
                    boolean iconOk = false;
                    if (iconFolder != null) {
                        File outFile = new File(iconFolder, iconName);
                        if (!outFile.exists()) {
                            try {
                                if (System.getenv("APPLIST_DEBUG") != null) System.err.println("ICON get " + pkg);
                                Drawable d = loadIconDrawable(pm, ai);
                                if (System.getenv("APPLIST_DEBUG") != null) System.err.println("ICON draw " + pkg + " type=" + (d == null ? "null" : d.getClass().getName()));
                                if (d != null) {
                                    Bitmap bmp = Bitmap.createBitmap(iconPx, iconPx, Bitmap.Config.ARGB_8888);
                                    Canvas canvas = new Canvas(bmp);
                                    d.setBounds(0, 0, iconPx, iconPx);
                                    d.draw(canvas);
                                    FileOutputStream fos = new FileOutputStream(outFile);
                                    bmp.compress(Bitmap.CompressFormat.PNG, 100, fos);
                                    fos.close();
                                    bmp.recycle();
                                }
                            } catch (Throwable t) {
                                if (System.getenv("APPLIST_DEBUG") != null) System.err.println("ICON fail " + pkg + " " + t);
                            }
                        }
                        if (outFile.exists() && outFile.length() > 0) {
                            iconOk = true;
                            icons++;
                        }
                    }

                    apps.put(pkg, new AppEntry(pkg, label, system, iconOk ? iconName : "", comp));
                } catch (Throwable ignored) {
                }
            }

            StringBuilder sb = new StringBuilder(apps.size() * 64 + 64);
            sb.append("{\"apps\":[");
            boolean first = true;
            for (AppEntry e : apps.values()) {
                if (!first) sb.append(',');
                first = false;
                sb.append("{\"p\":");
                jsonStr(sb, e.pkg);
                sb.append(",\"n\":");
                jsonStr(sb, e.label);
                sb.append(",\"s\":").append(e.system ? 1 : 0);
                sb.append(",\"i\":");
                jsonStr(sb, e.icon);
                if (e.comp != null && !e.comp.isEmpty()) {
                    sb.append(",\"c\":");
                    jsonStr(sb, e.comp);
                }
                sb.append('}');
            }
            sb.append("]}");

            File outFile = new File(outJson);
            File parent = outFile.getParentFile();
            if (parent != null && !parent.exists()) parent.mkdirs();
            FileWriter fw = new FileWriter(outFile, false);
            fw.write(sb.toString());
            fw.close();

            long ms = System.currentTimeMillis() - t0;
            int sysCount = 0;
            int hidCount = 0;
            for (AppEntry e : apps.values()) {
                if (e.system) sysCount++;
                if (e.comp != null && !e.comp.isEmpty()) hidCount++;
            }
            System.err.println("OK apps=" + apps.size() + " sys=" + sysCount + " hidden=" + hidCount + " icons=" + icons + " ms=" + ms);
        } catch (Throwable t) {
            t.printStackTrace();
            System.exit(1);
        }
    }

    /**
     * 取应用图标：依次尝试 getDrawable(id, null) → getDrawableForDensity(id, 480, null)
     * → getDrawable(id, newTheme()) → ai.loadIcon(pm) → 默认图标。
     * 新版系统上 getDrawable(id, null) 常抛 NotFoundException；MIUI 的 SymbolDrawable
     * 在 app_process 里绘制会触发 native 崩溃，需要跳过。
     */
    private static Drawable loadIconDrawable(PackageManager pm, ApplicationInfo ai) {
        Drawable d = null;
        if (ai.icon != 0) {
            Resources res = null;
            try { res = pm.getResourcesForApplication(ai); } catch (Throwable ignored) {}
            if (res != null) {
                // 1) 老方式：旧机型上一直可用
                try {
                    Drawable t = res.getDrawable(ai.icon, null);
                    if (isSymbol(t)) return null;
                    if (t != null) d = t;
                } catch (Throwable ignored) {}
                // 2) 带主题
                if (d == null) {
                    try {
                        Drawable t = res.getDrawable(ai.icon, res.newTheme());
                        if (isSymbol(t)) return null;
                        if (t != null) d = t;
                    } catch (Throwable ignored) {}
                }
                // 3) 按密度取（部分自适应图标只能这样取到）
                if (d == null) {
                    try {
                        Drawable t = res.getDrawableForDensity(ai.icon, 480, null);
                        if (isSymbol(t)) return null;
                        if (t != null) d = t;
                    } catch (Throwable ignored) {}
                }
            }
        }
        // 4) 标准 API
        if (d == null) {
            try {
                Drawable t = ai.loadIcon(pm);
                if (isSymbol(t)) return null;
                if (t != null) d = t;
            } catch (Throwable ignored) {}
        }
        // 5) 默认图标兜底
        if (d == null) {
            try {
                Drawable t = pm.getDefaultActivityIcon();
                if (!isSymbol(t) && t != null) d = t;
            } catch (Throwable ignored) {}
        }
        return d;
    }

    private static boolean isSymbol(Drawable d) {
        return d != null && d.getClass().getName().contains("SymbolDrawable");
    }

    /**
     * 系统应用判定：
     * 1) 系统标记 FLAG_SYSTEM / FLAG_UPDATED_SYSTEM_APP
     * 2) APK 位于系统分区（system / system_ext / product / vendor ...）
     * 3) MIUI / HyperOS 预装清单 /data/app/preinstall_package_path 里的包
     * 4) 装在 /data/app/<固定目录名>/ 下的预装数据应用（普通安装是 /data/app/~~随机串==/）
     */
    private static boolean isSystemApp(ApplicationInfo ai, Set<String> preinstall) {
        if ((ai.flags & ApplicationInfo.FLAG_SYSTEM) != 0) return true;
        if ((ai.flags & ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) != 0) return true;

        String path = ai.sourceDir;
        if (path == null || path.isEmpty()) return false;
        for (String prefix : SYSTEM_PREFIXES) {
            if (path.startsWith(prefix)) return true;
        }
        if (preinstall != null && preinstall.contains(ai.packageName)) return true;

        if (path.startsWith("/data/app/")) {
            int slash = path.indexOf('/', 10);
            if (slash > 10) {
                String dir = path.substring(10, slash);
                if (!dir.startsWith("~~") && !dir.startsWith("vmdl")) return true;
            }
        }
        return false;
    }

    /** 读取 MIUI / HyperOS 的预装应用清单（每行 "包名:apk路径"），文件不存在时返回空集合 */
    private static Set<String> loadPreinstallPackages() {
        Set<String> set = new HashSet<>();
        File f = new File("/data/app/preinstall_package_path");
        if (!f.isFile() || !f.canRead()) return set;
        BufferedReader br = null;
        try {
            br = new BufferedReader(new FileReader(f));
            String line;
            while ((line = br.readLine()) != null) {
                line = line.trim();
                if (line.isEmpty() || line.charAt(0) == '#') continue;
                int c = line.indexOf(':');
                String pkg = (c > 0 ? line.substring(0, c) : line).trim();
                if (!pkg.isEmpty()) set.add(pkg);
            }
        } catch (Throwable ignored) {
        } finally {
            if (br != null) {
                try { br.close(); } catch (Throwable ignored) {}
            }
        }
        return set;
    }

    private static class AppEntry {
        final String pkg;
        final String label;
        final boolean system;
        final String icon;
        final String comp; // 隐藏入口的组件名（pkg/.Activity），普通应用为 ""

        AppEntry(String pkg, String label, boolean system, String icon, String comp) {
            this.pkg = pkg;
            this.label = label;
            this.system = system;
            this.icon = icon;
            this.comp = comp == null ? "" : comp;
        }
    }

    private static class HiddenEntry {
        final String comp;
        final String label;

        HiddenEntry(String comp, String label) {
            this.comp = comp;
            this.label = label;
        }
    }

    /**
     * 在系统包里找一个「隐藏入口」：没有 LAUNCHER 入口（桌面无图标），但有 MAIN 活动，
     * 例如 音质音效 com.miui.misound/.HeadsetSettingsActivity。
     * 返回组件名 + 该活动的名称（取不到时退回应用名）；没有合适入口时返回 null。
     */
    private static HiddenEntry findHiddenEntry(PackageManager pm, String pkg, ApplicationInfo ai, String homePkg) {
        if (homePkg != null && homePkg.equals(pkg)) return null; // 桌面本身不算

        List<ResolveInfo> list;
        try {
            Intent mi = new Intent(Intent.ACTION_MAIN);
            mi.setPackage(pkg);
            list = pm.queryIntentActivities(mi, 0);
        } catch (Throwable t) {
            return null;
        }
        if (list == null || list.isEmpty()) return null;

        for (ResolveInfo ri : list) {
            try {
                ActivityInfo act = ri == null ? null : ri.activityInfo;
                if (act == null || act.name == null) continue;
                if (!act.exported) continue;

                boolean skip = false;
                for (String kw : HIDDEN_SKIP_CLASS) {
                    if (act.name.contains(kw)) { skip = true; break; }
                }
                if (skip) continue;

                String comp = pkg + "/" + shortClassName(pkg, act.name);

                String label = null;
                try {
                    CharSequence cs = act.loadLabel(pm);
                    if (cs != null) label = cs.toString().trim();
                } catch (Throwable ignored) {}
                // 活动没设 label 时 loadLabel 会退回类名，这种不算有效名称，改用应用名
                if (label != null && (label.isEmpty() || isClassNameLike(label, pkg, act.name))) label = null;
                if (label == null) {
                    try {
                        CharSequence cs = pm.getApplicationLabel(ai);
                        if (cs != null) label = cs.toString().trim();
                    } catch (Throwable ignored) {}
                }
                // 应用名也拿不到（同样是类名）就跳过这个候选，不收录没有可读名称的入口
                if (label == null || label.isEmpty() || isClassNameLike(label, pkg, act.name)) continue;

                return new HiddenEntry(comp, label);
            } catch (Throwable ignored) {
            }
        }
        return null;
    }

    /** 名称是否只是类名 / 包名（label 资源缺失时的回退值），这类名称不该展示在列表里 */
    private static boolean isClassNameLike(String label, String pkg, String actName) {
        if (label == null) return true;
        if (label.equals(pkg) || label.equals(actName)) return true;
        return label.startsWith(pkg + ".");
    }

    /** com.miui.misound.HeadsetSettingsActivity → .HeadsetSettingsActivity（与系统 Brief 格式一致） */
    private static String shortClassName(String pkg, String cls) {
        if (cls.startsWith(pkg + ".")) return cls.substring(pkg.length());
        return cls;
    }

    private static String safeName(String pkg) {
        StringBuilder sb = new StringBuilder(pkg.length());
        for (int i = 0; i < pkg.length(); i++) {
            char c = pkg.charAt(i);
            if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')
                    || c == '.' || c == '_' || c == '-') {
                sb.append(c);
            } else {
                sb.append('_');
            }
        }
        return sb.toString();
    }

    private static void jsonStr(StringBuilder sb, String s) {
        if (s == null) {
            sb.append("null");
            return;
        }
        sb.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': sb.append("\\\""); break;
                case '\\': sb.append("\\\\"); break;
                case '\n': sb.append("\\n"); break;
                case '\r': sb.append("\\r"); break;
                case '\t': sb.append("\\t"); break;
                default:
                    if (c < 0x20) {
                        sb.append(String.format("\\u%04x", (int) c));
                    } else {
                        sb.append(c);
                    }
            }
        }
        sb.append('"');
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