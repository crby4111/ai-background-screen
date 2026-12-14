package com.dsh.overlay;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.LinearGradient;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.graphics.Shader;
import android.view.View;

import java.io.File;

/**
 * 收起态悬浮球视图 —— 对齐 DSH Go 灵动岛（OverlayLook.kt + OverlayBall.kt）视觉语言。
 *
 * 支持 4 种球内模式（由 UiConfig 热控制）：
 *   - icon    : 深墨岛渐变底 + 顶部微高光沿 + Phosphor 风格 24 网格矢量图标（默认，清爽省电）
 *   - dot     : 深墨岛渐变底 + 极简柔和状态核心光点
 *   - image   : 圆形裁剪的本地自定义图片头像
 *   - preview : 透明内核，透出下层圆形裁剪的实时微缩画面，仅保留外圈玻璃描边
 */
class FloatingBallView extends View {

    private final float d;
    private final Paint bgPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint rimPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint topRimPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint iconPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint badgeBgPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint badgeTextPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint imgPaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);

    private final RectF ovalRect = new RectF();
    private final RectF arcRect = new RectF();
    private final Path glyphPath = new Path();
    private final Matrix glyphMatrix = new Matrix();
    private final Matrix shaderMatrix = new Matrix();

    private String ballMode = "icon";
    private String ballIcon = "spark";
    private int accentColor = UiConfig.ACCENT_MIST;
    private boolean reconnecting = false;
    private String badgeText = "";
    private boolean showBadge = false;

    private String customImgPath = "";
    private long customImgMtime = -1L;
    private Bitmap customBitmap = null;
    private BitmapShader customShader = null;

    private int cachedH = -1;

    FloatingBallView(Context c) {
        super(c);
        d = c.getResources().getDisplayMetrics().density;

        rimPaint.setStyle(Paint.Style.STROKE);
        rimPaint.setStrokeWidth(dp(1f));
        rimPaint.setColor(UiConfig.HAIRLINE);

        topRimPaint.setStyle(Paint.Style.STROKE);
        topRimPaint.setStrokeWidth(dp(1.1f));
        topRimPaint.setStrokeCap(Paint.Cap.ROUND);
        topRimPaint.setColor(UiConfig.RIM);

        badgeBgPaint.setStyle(Paint.Style.FILL);
        badgeBgPaint.setColor(0xEB131418);

        badgeTextPaint.setColor(UiConfig.INK);
        badgeTextPaint.setTextAlign(Paint.Align.CENTER);
        badgeTextPaint.setFakeBoldText(true);
    }

    private float dp(float v) { return v * d; }

    void applyConfig(UiConfig cfg) {
        if (cfg == null) return;
        ballMode = cfg.ballMode;
        ballIcon = cfg.ballIcon;
        accentColor = cfg.accentColor;
        if ("image".equals(ballMode)) {
            loadCustomImageIfNeeded(cfg.customImagePath);
        }
        invalidate();
    }

    void setReconnecting(boolean on) {
        if (reconnecting == on) return;
        reconnecting = on;
        invalidate();
    }

    void setBadge(String text, boolean visible) {
        String next = text == null ? "" : text;
        if (next.equals(badgeText) && showBadge == visible) return;
        badgeText = next;
        showBadge = visible;
        invalidate();
    }

    private void loadCustomImageIfNeeded(String path) {
        if (path == null || path.isEmpty()) {
            customImgPath = "";
            customImgMtime = -1L;
            customBitmap = null;
            customShader = null;
            return;
        }
        try {
            File f = new File(path);
            if (!f.exists() || !f.isFile()) return;
            long mt = f.lastModified();
            if (path.equals(customImgPath) && mt == customImgMtime && customBitmap != null) return;
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(path, bounds);
            int maxDim = Math.max(bounds.outWidth, bounds.outHeight);
            int sample = 1;
            while (maxDim / sample > 256) sample *= 2;
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sample;
            Bitmap bm = BitmapFactory.decodeFile(path, opts);
            if (bm != null) {
                customBitmap = bm;
                customShader = new BitmapShader(bm, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
                customImgPath = path;
                customImgMtime = mt;
            }
        } catch (Throwable ignored) { }
    }

    @Override
    protected void onDraw(Canvas cv) {
        int w = getWidth(), h = getHeight();
        if (w <= 0 || h <= 0) return;

        float cx = w * 0.5f;
        float cy = h * 0.5f;
        float r = Math.min(w, h) * 0.5f;

        if (cachedH != h) {
            cachedH = h;
            bgPaint.setShader(new LinearGradient(
                    0f, 0f, 0f, h,
                    UiConfig.SURFACE_TOP, UiConfig.SURFACE_BOTTOM,
                    Shader.TileMode.CLAMP));
        }

        boolean isPreview = "preview".equals(ballMode);
        boolean isImage = "image".equals(ballMode) && customBitmap != null && customShader != null;

        // 1. 球体底面
        if (isImage) {
            float bw = customBitmap.getWidth(), bh = customBitmap.getHeight();
            float scale = Math.max(w / bw, h / bh);
            float dx = (w - bw * scale) * 0.5f;
            float dy = (h - bh * scale) * 0.5f;
            shaderMatrix.reset();
            shaderMatrix.setScale(scale, scale);
            shaderMatrix.postTranslate(dx, dy);
            customShader.setLocalMatrix(shaderMatrix);
            imgPaint.setShader(customShader);
            cv.drawCircle(cx, cy, r - dp(0.5f), imgPaint);
            if (reconnecting) {
                Paint dim = new Paint(Paint.ANTI_ALIAS_FLAG);
                dim.setColor(0x88131418);
                cv.drawCircle(cx, cy, r - dp(0.5f), dim);
            }
        } else if (!isPreview) {
            // DSH Go 灵动岛深墨渐变实体
            cv.drawCircle(cx, cy, r - dp(0.5f), bgPaint);
        }

        // 2. 极细玻璃描边 + 顶部微高光沿（DSH Go hairline + top rim）
        float inset = dp(1f);
        ovalRect.set(inset, inset, w - inset, h - inset);
        cv.drawOval(ovalRect, rimPaint);
        arcRect.set(inset + dp(0.4f), inset + dp(0.4f), w - inset - dp(0.4f), h - inset - dp(0.4f));
        cv.drawArc(arcRect, -145f, 110f, false, topRimPaint);

        // 3. 球内主图形
        int fg = reconnecting ? UiConfig.AMBER_WARN : accentColor;
        if (!isPreview && !isImage) {
            if ("dot".equals(ballMode)) {
                drawMinimalDot(cv, cx, cy, r, fg);
            } else {
                drawVectorGlyph(cv, cx, cy, r, fg);
            }
        } else if (reconnecting) {
            // preview/image 重连态：中心画一个小琥珀点提示
            iconPaint.setStyle(Paint.Style.FILL);
            iconPaint.setColor(UiConfig.AMBER_WARN);
            cv.drawCircle(cx, cy, r * 0.16f, iconPaint);
        }

        // 4. 多屏迷你角标（仅多屏且开启时）
        if (showBadge && !badgeText.isEmpty()) {
            drawBadge(cv, w, h, r);
        }
    }

    private void drawMinimalDot(Canvas cv, float cx, float cy, float r, int fg) {
        iconPaint.setStyle(Paint.Style.FILL);
        iconPaint.setColor(fg);
        iconPaint.setAlpha(46);
        cv.drawCircle(cx, cy, r * 0.42f, iconPaint);
        iconPaint.setAlpha(255);
        cv.drawCircle(cx, cy, r * 0.21f, iconPaint);
    }

    /** 在 24×24 网格上绘制 Phosphor 风格矢量图标并居中缩放。 */
    private void drawVectorGlyph(Canvas cv, float cx, float cy, float r, int fg) {
        float box = r * 0.94f; // 约占直径 47%
        float scale = box / 24f;
        float ox = cx - box * 0.5f;
        float oy = cy - box * 0.5f;

        glyphMatrix.reset();
        glyphMatrix.setScale(scale, scale);
        glyphMatrix.postTranslate(ox, oy);

        if ("bot".equals(ballIcon)) {
            // 极简 AI 视觉面罩图标
            iconPaint.setStyle(Paint.Style.STROKE);
            iconPaint.setStrokeWidth(Math.max(dp(1.5f), 1.85f * scale));
            iconPaint.setStrokeCap(Paint.Cap.ROUND);
            iconPaint.setStrokeJoin(Paint.Join.ROUND);
            iconPaint.setColor(fg);

            glyphPath.reset();
            glyphPath.addRoundRect(new RectF(4f, 6.5f, 20f, 18.5f), 4.2f, 4.2f, Path.Direction.CW);
            glyphPath.moveTo(12f, 6.5f);
            glyphPath.lineTo(12f, 3.6f);
            glyphPath.transform(glyphMatrix);
            cv.drawPath(glyphPath, iconPaint);

            iconPaint.setStyle(Paint.Style.FILL);
            cv.drawCircle(ox + 9.2f * scale, oy + 12.5f * scale, 1.35f * scale, iconPaint);
            cv.drawCircle(ox + 14.8f * scale, oy + 12.5f * scale, 1.35f * scale, iconPaint);
        } else if ("screen".equals(ballIcon)) {
            // 极简副屏/手机图标
            iconPaint.setStyle(Paint.Style.STROKE);
            iconPaint.setStrokeWidth(Math.max(dp(1.5f), 1.85f * scale));
            iconPaint.setStrokeCap(Paint.Cap.ROUND);
            iconPaint.setStrokeJoin(Paint.Join.ROUND);
            iconPaint.setColor(fg);

            glyphPath.reset();
            glyphPath.addRoundRect(new RectF(6.5f, 3.5f, 17.5f, 20.5f), 2.8f, 2.8f, Path.Direction.CW);
            glyphPath.moveTo(10.2f, 17.5f);
            glyphPath.lineTo(13.8f, 17.5f);
            glyphPath.transform(glyphMatrix);
            cv.drawPath(glyphPath, iconPaint);
        } else if ("pulse".equals(ballIcon)) {
            // 极简三竖条脉冲波形
            iconPaint.setStyle(Paint.Style.STROKE);
            iconPaint.setStrokeWidth(Math.max(dp(1.8f), 2.3f * scale));
            iconPaint.setStrokeCap(Paint.Cap.ROUND);
            iconPaint.setColor(fg);

            glyphPath.reset();
            glyphPath.moveTo(7.5f, 9.5f);  glyphPath.lineTo(7.5f, 14.5f);
            glyphPath.moveTo(12f, 6f);     glyphPath.lineTo(12f, 18f);
            glyphPath.moveTo(16.5f, 9.5f); glyphPath.lineTo(16.5f, 14.5f);
            glyphPath.transform(glyphMatrix);
            cv.drawPath(glyphPath, iconPaint);
        } else {
            // 默认 spark：DSH Go 标志性圆润四角星芒 + 伴星
            iconPaint.setStyle(Paint.Style.FILL);
            iconPaint.setColor(fg);

            glyphPath.reset();
            // 主星（居中略偏左下）
            glyphPath.moveTo(11.2f, 3.8f);
            glyphPath.cubicTo(11.6f, 8.8f, 14.2f, 11.4f, 19.2f, 11.8f);
            glyphPath.cubicTo(14.2f, 12.2f, 11.6f, 14.8f, 11.2f, 19.8f);
            glyphPath.cubicTo(10.8f, 14.8f, 8.2f, 12.2f, 3.2f, 11.8f);
            glyphPath.cubicTo(8.2f, 11.4f, 10.8f, 8.8f, 11.2f, 3.8f);
            glyphPath.close();

            // 右上伴星
            glyphPath.moveTo(18.2f, 3.6f);
            glyphPath.cubicTo(18.4f, 5.2f, 19.2f, 6.0f, 20.8f, 6.2f);
            glyphPath.cubicTo(19.2f, 6.4f, 18.4f, 7.2f, 18.2f, 8.8f);
            glyphPath.cubicTo(18.0f, 7.2f, 17.2f, 6.4f, 15.6f, 6.2f);
            glyphPath.cubicTo(17.2f, 6.0f, 18.0f, 5.2f, 18.2f, 3.6f);
            glyphPath.close();

            glyphPath.transform(glyphMatrix);
            cv.drawPath(glyphPath, iconPaint);
        }
    }

    private void drawBadge(Canvas cv, int w, int h, float r) {
        float textSize = Math.max(dp(8f), r * 0.34f);
        badgeTextPaint.setTextSize(textSize);
        float tw = badgeTextPaint.measureText(badgeText);
        float bw = Math.max(dp(14f), tw + dp(6f));
        float bh = dp(13f);
        float bx = w - bw - dp(2f);
        float by = h - bh - dp(2f);
        RectF br = new RectF(bx, by, bx + bw, by + bh);
        cv.drawRoundRect(br, bh * 0.5f, bh * 0.5f, badgeBgPaint);
        Paint stroke = new Paint(Paint.ANTI_ALIAS_FLAG);
        stroke.setStyle(Paint.Style.STROKE);
        stroke.setStrokeWidth(dp(0.8f));
        stroke.setColor(UiConfig.RIM);
        cv.drawRoundRect(br, bh * 0.5f, bh * 0.5f, stroke);

        Paint.FontMetrics fm = badgeTextPaint.getFontMetrics();
        float ty = br.centerY() - (fm.ascent + fm.descent) * 0.5f;
        cv.drawText(badgeText, br.centerX(), ty, badgeTextPaint);
    }
}
