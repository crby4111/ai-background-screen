package com.dsh.overlay;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PathMeasure;
import android.graphics.RectF;
import android.os.SystemClock;
import android.view.View;

/**
 * 悬浮窗 / 悬浮球边缘光效层 —— 同时支持圆形轨迹（收起态悬浮球）与圆角矩形轨迹（展开态悬浮窗）。
 *
 * 保留全部既有可访问性与省电硬约束：
 *   1. 红绿色盲友好：每种状态拥有独立运动节奏（流光、双弧合拢、不对称呼吸、双拍脉冲、低频闪）。
 *   2. 待机静态绘制：不触发持续重绘，零额外耗电。
 *   3. 严重告警闪烁频率 < 3Hz（WCAG 2.3.1 合规）。
 *   4. 30fps 限帧 + 路径几何缓存。
 */
class EdgeView extends View {

    static final int MODE_STANDBY = -1;   // 待机：静态柔和描边
    static final int MODE_IDLE = 0;       // 完全隐藏
    static final int MODE_WORKING = 1;    // 环绕流光
    static final int MODE_DONE = 2;       // 完成：双向合拢 + 淡出
    static final int MODE_WARNING = 3;    // 警告：不对称慢呼吸
    static final int MODE_ERROR = 4;      // 出错：双拍脉冲
    static final int MODE_CRITICAL = 5;   // 严重：粗红边低频闪（<3Hz）

    private int mode = MODE_STANDBY;
    private int color = Color.TRANSPARENT;
    private int accentColor = UiConfig.ACCENT_MIST;
    private float intensity = 1f;
    private long endsAt = 0;
    private long startedAt = 0;

    private boolean circular = true;
    private float cornerRadiusDp = 16f;
    private boolean edgeEnabled = true;
    private boolean reconnecting = false;

    private final Paint stroke = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint halo = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint tail = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF rect = new RectF();
    private final Path boxPath = new Path();
    private final PathMeasure measure = new PathMeasure();
    private final Path segPath = new Path();
    private final float d;

    private float cachedPer = 0;
    private int cachedW = -1, cachedH = -1;
    private boolean cachedCircular = false;
    private float cachedCorner = -1f;

    EdgeView(Context c) {
        super(c);
        d = c.getResources().getDisplayMetrics().density;

        stroke.setStyle(Paint.Style.STROKE);
        stroke.setStrokeWidth(dp(2.2f));
        stroke.setStrokeCap(Paint.Cap.ROUND);

        halo.setStyle(Paint.Style.STROKE);
        halo.setStrokeWidth(dp(6.5f));

        tail.setStyle(Paint.Style.STROKE);
        tail.setStrokeWidth(dp(2.8f));
        tail.setStrokeCap(Paint.Cap.ROUND);

        setWillNotDraw(false);
    }

    private float dp(float v) { return v * d; }

    void setCircular(boolean isCircle) {
        if (circular == isCircle) return;
        circular = isCircle;
        cachedW = -1;
        invalidate();
    }

    void setCornerRadiusDp(float rDp) {
        if (Math.abs(cornerRadiusDp - rDp) < 0.1f) return;
        cornerRadiusDp = rDp;
        cachedW = -1;
        invalidate();
    }

    void setAccentColor(int col) {
        if (accentColor == col) return;
        accentColor = col;
        invalidate();
    }

    void setEdgeEnabled(boolean enabled) {
        if (edgeEnabled == enabled) return;
        edgeEnabled = enabled;
        setWillNotDraw(!enabled && mode == MODE_IDLE);
        invalidate();
    }

    void setReconnecting(boolean on) {
        if (reconnecting == on) return;
        reconnecting = on;
        if (on) startedAt = SystemClock.uptimeMillis();
        invalidate();
    }

    void setMode(int m, int col, float inten, long durationMs) {
        boolean wasIdle = (mode == MODE_IDLE);
        boolean sameMode = (mode == m);
        if (!sameMode) {
            mode = m;
            startedAt = SystemClock.uptimeMillis();
            endsAt = durationMs > 0 ? startedAt + durationMs : 0;
        } else if (durationMs > 0) {
            endsAt = startedAt + durationMs;
        }
        color = col;
        intensity = Math.max(0f, Math.min(1f, inten));

        boolean nowHidden = (m == MODE_IDLE);
        if (wasIdle == nowHidden) { invalidate(); return; }
        setWillNotDraw(nowHidden);
        invalidate();
    }

    int getMode() { return mode; }
    boolean isIdle() { return mode == MODE_IDLE; }
    boolean isStandby() { return mode == MODE_STANDBY; }

    private void drawShape(Canvas cv, float r, Paint p) {
        if (circular) cv.drawOval(rect, p);
        else cv.drawRoundRect(rect, r, r, p);
    }

    @Override
    protected void onDraw(Canvas cv) {
        if (mode == MODE_IDLE) return;
        if (!edgeEnabled && !reconnecting) return;

        int w = getWidth(), h = getHeight();
        if (w <= 0 || h <= 0) return;

        long now = SystemClock.uptimeMillis();
        if (!reconnecting && endsAt > 0 && now >= endsAt) {
            setMode(MODE_STANDBY, Color.TRANSPARENT, 1f, 0);
            return;
        }

        float shortSide = Math.min(w, h);
        float swBase = circular
                ? Math.max(dp(1.8f), Math.min(dp(2.6f), shortSide * 0.048f))
                : Math.max(dp(1.8f), Math.min(dp(2.6f), shortSide * 0.022f));
        float inset = circular
                ? Math.max(dp(1.4f), swBase * 0.65f)
                : Math.max(dp(1.5f), swBase * 0.6f);
        float r = circular ? (shortSide * 0.5f - inset) : Math.max(dp(4f), dp(cornerRadiusDp) - inset);
        rect.set(inset, inset, w - inset, h - inset);

        // 重连态：柔和琥珀呼吸环（不论当前是不是待机）
        if (reconnecting) {
            float tRec = (now - startedAt) / 1000f;
            float s = (float) (0.5 + 0.5 * Math.sin(tRec * 2 * Math.PI / 1.8f));
            stroke.setStrokeWidth(swBase);
            stroke.setColor(UiConfig.AMBER_WARN);
            stroke.setAlpha(Math.round(115 + 125 * s));
            drawShape(cv, r, stroke);
            postInvalidateDelayed(33);
            return;
        }

        if (mode == MODE_STANDBY) {
            drawStandby(cv, r, swBase);
            return;
        }

        float fade = 1f;
        if (endsAt > 0 && endsAt - now < 400) fade = Math.max(0f, (endsAt - now) / 400f);

        if (cachedW != w || cachedH != h || cachedCircular != circular || Math.abs(cachedCorner - r) > 0.5f) {
            cachedW = w;
            cachedH = h;
            cachedCircular = circular;
            cachedCorner = r;
            boxPath.reset();
            if (circular) boxPath.addOval(rect, Path.Direction.CW);
            else boxPath.addRoundRect(rect, r, r, Path.Direction.CW);
            measure.setPath(boxPath, false);
            cachedPer = measure.getLength();
        }
        float per = cachedPer;
        float t = (now - startedAt) / 1000f;
        int alpha = Math.round(255 * intensity * fade);
        int activeCol = (color == Color.TRANSPARENT) ? accentColor : color;

        stroke.setStrokeWidth(swBase);
        tail.setStrokeWidth(swBase * 1.25f);
        halo.setStrokeWidth(circular ? dp(4.5f) : dp(6.5f));

        switch (mode) {
            case MODE_WORKING:  drawWorking(cv, t, alpha, r, per, activeCol); break;
            case MODE_DONE:     drawDone(cv, t, alpha, r, per, activeCol);    break;
            case MODE_WARNING:  drawWarning(cv, t, alpha, r, activeCol);      break;
            case MODE_ERROR:    drawError(cv, t, alpha, r, activeCol);        break;
            case MODE_CRITICAL: drawCritical(cv, t, alpha, r, activeCol);     break;
            default: return;
        }
        postInvalidateDelayed(33);
    }

    /** 待机：静态柔和 DSH Go 强调色细环（不持续重绘，零耗电）。 */
    private void drawStandby(Canvas cv, float r, float sw) {
        stroke.setColor(accentColor);
        stroke.setStrokeWidth(sw);
        stroke.setAlpha(circular ? 185 : 155);
        drawShape(cv, r, stroke);
    }

    /** working：沿圆形/边框匀速流光 + 柔和底轨。 */
    private void drawWorking(Canvas cv, float t, int alpha, float r, float per, int col) {
        int beamCol = (mode == MODE_WORKING && col == 0xFF4DD0E1) ? accentColor : col;
        stroke.setColor(beamCol);
        stroke.setAlpha(Math.round(alpha * 0.22f));
        drawShape(cv, r, stroke);

        final int SEG = 16;
        final float LEN = 0.24f;
        float head = (t * 0.85f) % 1f;
        for (int i = 0; i < SEG; i++) {
            float f = i / (float) SEG;
            float a = head - f * LEN;
            if (a < 0) a += 1f;
            int al = Math.round(alpha * (1f - f) * 0.92f);
            if (al <= 4) continue;
            float start = a * per;
            float len = Math.max(per * 0.014f, per * LEN / SEG * 1.45f);
            float end = Math.min(per, start + len);
            segPath.reset();
            measure.getSegment(start, end, segPath, true);
            tail.setColor(beamCol);
            tail.setAlpha(al);
            cv.drawPath(segPath, tail);
        }
    }

    /** done：两束光从底部沿左右两侧上行，在顶部合拢后整圈轻亮淡出。 */
    private void drawDone(Canvas cv, float t, int alpha, float r, float per, int col) {
        final float DUR = 0.9f;
        float k = Math.min(1f, t / DUR);
        float e = ease(k);

        stroke.setColor(col);
        stroke.setAlpha(Math.round(alpha * 0.22f));
        drawShape(cv, r, stroke);

        float half = per * 0.5f;
        float startD = per * 0.5f;
        final int N = 12;
        for (int i = 0; i < N; i++) {
            float f = i / (float) N;
            int al = Math.round(alpha * (1f - f * 0.5f) * 0.9f);
            if (al <= 4) continue;
            float len = Math.max(per * 0.01f, per * 0.032f);
            float s1 = startD - half * e - f * len;
            float e1 = s1 + len;
            if (s1 >= 0) {
                segPath.reset();
                measure.getSegment(Math.max(0, s1), Math.min(per, e1), segPath, true);
                tail.setColor(col); tail.setAlpha(al);
                cv.drawPath(segPath, tail);
            }
            float s2 = startD + half * e + f * len;
            float e2 = s2 - len;
            if (s2 <= per) {
                segPath.reset();
                measure.getSegment(Math.max(0, e2), Math.min(per, s2), segPath, true);
                tail.setColor(col); tail.setAlpha(al);
                cv.drawPath(segPath, tail);
            }
        }
        if (k >= 1f) {
            float f2 = Math.max(0f, 1f - (t - DUR) / 1.4f);
            stroke.setColor(col);
            stroke.setAlpha(Math.round(alpha * 0.65f * f2));
            drawShape(cv, r, stroke);
        }
    }

    /** warning：不对称慢呼吸（快起慢落）。 */
    private void drawWarning(Canvas cv, float t, int alpha, float r, int col) {
        final float PERIOD = 2.6f;
        float phase = (t % PERIOD) / PERIOD;
        float k = (phase < 0.28f) ? (phase / 0.28f) : (1f - (phase - 0.28f) / 0.72f);
        stroke.setColor(col);
        stroke.setAlpha(Math.round(alpha * (0.28f + 0.54f * k)));
        drawShape(cv, r, stroke);
        halo.setColor(col);
        halo.setAlpha(Math.round(alpha * 0.28f * k));
        drawShape(cv, r, halo);
    }

    /** error：双拍「咚-咚」脉冲。 */
    private void drawError(Canvas cv, float t, int alpha, float r, int col) {
        final float PERIOD = 1.36f;
        float phase = (t % PERIOD) / PERIOD;
        float k;
        if (phase < 0.22f) k = 1f - (phase / 0.22f) * 0.35f;
        else if (phase < 0.34f) k = 0.12f;
        else if (phase < 0.56f) k = 1f - ((phase - 0.34f) / 0.22f) * 0.45f;
        else k = 0.10f;
        stroke.setColor(col);
        stroke.setAlpha(Math.round(alpha * (0.25f + 0.72f * k)));
        drawShape(cv, r, stroke);
        halo.setColor(col);
        halo.setAlpha(Math.round(alpha * 0.45f * k));
        drawShape(cv, r, halo);
    }

    /** critical：低频红闪（1.43Hz < 3Hz，符合 WCAG 2.3.1）。 */
    private void drawCritical(Canvas cv, float t, int alpha, float r, int col) {
        float shortSide = Math.min(getWidth(), getHeight());
        float strokeW = Math.min(dp(5f), Math.max(dp(2f), shortSide * 0.04f));
        float haloW = Math.min(dp(10f), Math.max(dp(3.5f), shortSide * 0.065f));
        float s = (float) (0.5 + 0.5 * Math.sin(t * 2 * Math.PI / 0.7f));
        stroke.setStrokeWidth(strokeW);
        stroke.setColor(col);
        stroke.setAlpha(Math.round(alpha * (0.55f + 0.45f * s)));
        drawShape(cv, r, stroke);
        halo.setStrokeWidth(haloW);
        halo.setColor(col);
        halo.setAlpha(Math.round(alpha * 0.55f * s));
        drawShape(cv, r, halo);
    }

    private static float ease(float x) {
        return x * x * (3 - 2 * x);
    }
}
