package com.dsh.overlay;

import android.graphics.Color;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileReader;

/**
 * 热配置模型 —— 对齐 DSH Go 灵动岛（Island）视觉规范。
 *
 * 从 /data/local/tmp/dshframe/ui-config.json 读取配置，按文件 mtime 热刷新，
 * 无需重启悬浮窗即可实时切换形态、尺寸、配色、透明度与动效。
 */
final class UiConfig {

    static final String CONFIG_PATH = "/data/local/tmp/dshframe/ui-config.json";

    // ── DSH Go 官方灵动岛中性色（OverlayLook.kt） ──
    static final int SURFACE_TOP    = 0xFF212228;
    static final int SURFACE_BOTTOM = 0xFF131418;
    static final int HAIRLINE       = 0x17FFFFFF;
    static final int RIM            = 0x2EFFFFFF;
    static final int INK            = 0xFFF4F5F8;
    static final int MUTED          = 0xBDFFFFFF;
    static final int FAINT          = 0x8FFFFFFF;
    static final int TONAL          = 0x1CFFFFFF;
    static final int ON_ACCENT      = 0xFF121318;
    static final int DANGER         = 0xFFFF8F86;
    static final int DANGER_SOFT    = 0xFF4E2D2C;
    static final int AMBER_WARN     = 0xFFF5B971;

    // ── DSH Go 官方 6 套强调色（提亮适配深墨岛底） ──
    static final int ACCENT_MIST      = 0xFF97B1F0; // 雾蓝（默认）
    static final int ACCENT_DAIQING   = 0xFF67C3B6; // 黛青
    static final int ACCENT_DUSK      = 0xFFB69DF8; // 暮紫
    static final int ACCENT_TURQUOISE = 0xFF4FD1C5; // 松石
    static final int ACCENT_AMBER     = 0xFFF5B971; // 琥珀
    static final int ACCENT_GRAPHITE  = 0xFFA6ACB8; // 石墨

    // ── 悬浮球（收起态） ──
    String ballMode = "icon";          // icon | dot | image | preview
    int ballSizeDp = 48;               // 36..72，默认 48dp（与 DSH Go OverlayBall.kt 一致）
    String ballIcon = "spark";         // spark | bot | screen | pulse
    String customImagePath = "";       // ballMode=image 时的本地图片路径
    float idleAlpha = 0.78f;           // 0.25..1.0，闲置淡化不透明度
    int idleFadeSec = 4;               // 0..60，0 表示常亮不淡化
    boolean showScreenBadge = true;    // 多屏时显示迷你屏号角标

    // ── 展开态悬浮窗 ──
    int cornerRadiusDp = 16;           // 8..24，默认 16dp
    String barStyle = "island";        // island | glass | minimal
    int barAutoFadeSec = 3;            // 0..60，0 表示顶栏常驻不淡化

    // ── 配色、光效与动效 ──
    String accent = "mist";            // mist | daiqing | dusk | turquoise | amber | graphite | #RRGGBB
    int accentColor = ACCENT_MIST;
    String motionStyle = "emphasized"; // emphasized | snappy | spring | off
    boolean edgeEnabled = true;

    private long lastMtime = -1L;
    private long lastSize = -1L;
    private boolean lastExists = false;

    UiConfig() {
        reloadIfChanged();
    }

    /** 检查配置文件是否变更；变更时重新解析并返回 true。 */
    synchronized boolean reloadIfChanged() {
        File f = new File(CONFIG_PATH);
        boolean exists = f.exists() && f.isFile();
        if (!exists) {
            if (!lastExists && lastMtime == 0L) return false;
            lastExists = false;
            lastMtime = 0L;
            lastSize = 0L;
            resetDefaults();
            return true;
        }
        long mt = f.lastModified();
        long sz = f.length();
        if (lastExists && mt == lastMtime && sz == lastSize) return false;
        lastExists = true;
        lastMtime = mt;
        lastSize = sz;
        applyFile(f);
        return true;
    }

    private void resetDefaults() {
        ballMode = "icon";
        ballSizeDp = 48;
        ballIcon = "spark";
        customImagePath = "";
        idleAlpha = 0.78f;
        idleFadeSec = 4;
        showScreenBadge = true;
        cornerRadiusDp = 16;
        barStyle = "island";
        barAutoFadeSec = 3;
        accent = "mist";
        accentColor = ACCENT_MIST;
        motionStyle = "emphasized";
        edgeEnabled = true;
    }

    private void applyFile(File f) {
        resetDefaults();
        StringBuilder sb = new StringBuilder();
        BufferedReader br = null;
        try {
            br = new BufferedReader(new FileReader(f));
            String line;
            while ((line = br.readLine()) != null) {
                sb.append(line).append('\n');
                if (sb.length() > 16384) break;
            }
            JSONObject j = new JSONObject(sb.toString());

            String bm = j.optString("ballMode", ballMode).trim().toLowerCase();
            if ("icon".equals(bm) || "dot".equals(bm) || "image".equals(bm) || "preview".equals(bm)) {
                ballMode = bm;
            }
            ballSizeDp = clampInt(j.optInt("ballSizeDp", ballSizeDp), 36, 72);

            String bi = j.optString("ballIcon", ballIcon).trim().toLowerCase();
            if ("spark".equals(bi) || "bot".equals(bi) || "screen".equals(bi) || "pulse".equals(bi)) {
                ballIcon = bi;
            }
            customImagePath = j.optString("customImagePath", "").trim();

            double ia = j.optDouble("idleAlpha", idleAlpha);
            if (!Double.isNaN(ia) && !Double.isInfinite(ia)) {
                idleAlpha = Math.max(0.25f, Math.min(1.0f, (float) ia));
            }
            idleFadeSec = clampInt(j.optInt("idleFadeSec", idleFadeSec), 0, 60);
            showScreenBadge = j.optBoolean("showScreenBadge", showScreenBadge);

            cornerRadiusDp = clampInt(j.optInt("cornerRadiusDp", cornerRadiusDp), 8, 24);
            String bs = j.optString("barStyle", barStyle).trim().toLowerCase();
            if ("island".equals(bs) || "glass".equals(bs) || "minimal".equals(bs)) {
                barStyle = bs;
            }
            barAutoFadeSec = clampInt(j.optInt("barAutoFadeSec", barAutoFadeSec), 0, 60);

            String ac = j.optString("accent", accent).trim();
            if (!ac.isEmpty()) {
                accent = ac;
                accentColor = resolveAccent(ac);
            }

            String ms = j.optString("motionStyle", motionStyle).trim().toLowerCase();
            if ("emphasized".equals(ms) || "snappy".equals(ms) || "spring".equals(ms) || "off".equals(ms)) {
                motionStyle = ms;
            }
            edgeEnabled = j.optBoolean("edgeEnabled", edgeEnabled);
        } catch (Throwable ignored) {
            // 配置写坏时回退默认，绝不影响悬浮窗正常显示
        } finally {
            try { if (br != null) br.close(); } catch (Throwable ignored) { }
        }
    }

    static int resolveAccent(String name) {
        if (name == null) return ACCENT_MIST;
        String low = name.trim().toLowerCase();
        switch (low) {
            case "mist":      return ACCENT_MIST;
            case "daiqing":   return ACCENT_DAIQING;
            case "dusk":      return ACCENT_DUSK;
            case "turquoise": return ACCENT_TURQUOISE;
            case "amber":     return ACCENT_AMBER;
            case "graphite":  return ACCENT_GRAPHITE;
            default:
                if (low.startsWith("#")) {
                    try { return Color.parseColor(low); } catch (Throwable ignored) { }
                }
                return ACCENT_MIST;
        }
    }

    private static int clampInt(int v, int lo, int hi) {
        return Math.max(lo, Math.min(hi, v));
    }
}
