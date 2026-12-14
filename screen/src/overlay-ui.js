/**
 * overlay-ui.js — 悬浮窗 UI 热配置 + DSH Go 原生配置面板（ctx.dshGo.panel）。
 *
 * 独立模块，避免侵入 vd.js / tools.js 大文件，便于后续同步上游更新。
 * 配置文件同步写入：
 *   1) 本地持久化：$DSH_HOME/plugin-screen/overlay-ui.json
 *   2) 安卓热加载：/data/local/tmp/dshframe/ui-config.json（APK 按 mtime 秒级生效）
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { adbTarget } from './target.js';

const execFileAsync = promisify(execFile);

const LOCAL_CONFIG_PATH = join(
  process.env.DSH_HOME || join(homedir(), '.dsh'),
  'plugin-screen',
  'overlay-ui.json',
);
const REMOTE_CONFIG_PATH = '/data/local/tmp/dshframe/ui-config.json';

export const BALL_MODES = ['icon', 'dot', 'preview', 'image'];
export const BALL_SIZES = [40, 44, 48, 52, 56];
export const BALL_ICONS = ['spark', 'bot', 'screen', 'pulse'];
export const ACCENT_PRESETS = ['mist', 'daiqing', 'dusk', 'turquoise', 'amber', 'graphite'];
export const BAR_STYLES = ['island', 'glass', 'minimal'];
export const MOTION_STYLES = ['emphasized', 'snappy', 'spring', 'off'];

export const DEFAULT_UI_CONFIG = Object.freeze({
  ballMode: 'icon',
  ballSizeDp: 48,
  ballIcon: 'spark',
  customImagePath: '',
  accent: 'mist',
  idleAlpha: 0.78,
  idleFadeSec: 4,
  showScreenBadge: true,
  cornerRadiusDp: 16,
  barStyle: 'island',
  barAutoFadeSec: 3,
  motionStyle: 'emphasized',
  edgeEnabled: true,
});

const LABELS = {
  ballMode: { icon: '纯图标（默认）', dot: '极简光点', preview: '实时缩略图', image: '自定义图片' },
  ballIcon: { spark: '星芒', bot: 'AI 面罩', screen: '副屏', pulse: '脉冲波' },
  accent: { mist: '雾蓝', daiqing: '黛青', dusk: '暮紫', turquoise: '松石', amber: '琥珀', graphite: '石墨' },
  barStyle: { island: '灵动岛', glass: '液态玻璃', minimal: '极简半透' },
  motionStyle: { emphasized: 'DSH 强调曲线', snappy: '利落短阻尼', spring: '弹性过冲', off: '关闭动效' },
};

function clampInt(v, lo, hi, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, Math.round(n)));
}

function clampFloat(v, lo, hi, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.max(lo, Math.min(hi, n)) * 100) / 100;
}

export function sanitizeUiConfig(raw = {}) {
  const cur = { ...DEFAULT_UI_CONFIG };
  if (BALL_MODES.includes(raw.ballMode)) cur.ballMode = raw.ballMode;
  cur.ballSizeDp = clampInt(raw.ballSizeDp, 36, 72, cur.ballSizeDp);
  if (BALL_ICONS.includes(raw.ballIcon)) cur.ballIcon = raw.ballIcon;
  if (typeof raw.customImagePath === 'string') cur.customImagePath = raw.customImagePath.trim().slice(0, 512);
  if (typeof raw.accent === 'string') {
    const a = raw.accent.trim();
    if (ACCENT_PRESETS.includes(a.toLowerCase())) cur.accent = a.toLowerCase();
    else if (/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(a)) cur.accent = a;
  }
  cur.idleAlpha = clampFloat(raw.idleAlpha, 0.25, 1.0, cur.idleAlpha);
  cur.idleFadeSec = clampInt(raw.idleFadeSec, 0, 60, cur.idleFadeSec);
  if (typeof raw.showScreenBadge === 'boolean') cur.showScreenBadge = raw.showScreenBadge;
  cur.cornerRadiusDp = clampInt(raw.cornerRadiusDp, 8, 24, cur.cornerRadiusDp);
  if (BAR_STYLES.includes(raw.barStyle)) cur.barStyle = raw.barStyle;
  cur.barAutoFadeSec = clampInt(raw.barAutoFadeSec, 0, 60, cur.barAutoFadeSec);
  if (MOTION_STYLES.includes(raw.motionStyle)) cur.motionStyle = raw.motionStyle;
  if (typeof raw.edgeEnabled === 'boolean') cur.edgeEnabled = raw.edgeEnabled;
  return cur;
}

export function getUiConfigSync() {
  try {
    if (existsSync(LOCAL_CONFIG_PATH)) {
      const parsed = JSON.parse(readFileSync(LOCAL_CONFIG_PATH, 'utf8'));
      return sanitizeUiConfig(parsed);
    }
  } catch { /* 损坏时回退默认 */ }
  return { ...DEFAULT_UI_CONFIG };
}

/** 给 tools.js 收起态宽度判定调用，取代写死的 36dp。 */
export function getBallSizeDp() {
  return getUiConfigSync().ballSizeDp;
}

async function pushToAndroid(cfg) {
  const payload = JSON.stringify(cfg);
  const b64 = Buffer.from(payload, 'utf8').toString('base64');
  const target = adbTarget();
  const args = target ? ['-s', target, 'shell'] : ['shell'];
  const cmd = [
    'mkdir -p /data/local/tmp/dshframe',
    'chmod 777 /data/local/tmp/dshframe 2>/dev/null || true',
    `printf '%s' '${b64}' | base64 -d > ${REMOTE_CONFIG_PATH}.tmp`,
    `chmod 644 ${REMOTE_CONFIG_PATH}.tmp 2>/dev/null || true`,
    `mv -f ${REMOTE_CONFIG_PATH}.tmp ${REMOTE_CONFIG_PATH}`,
  ].join(' && ');
  try {
    await execFileAsync('adb', [...args, cmd], { timeout: 6000 });
    return { pushed: true };
  } catch (e) {
    return { pushed: false, error: String(e?.message || e).slice(0, 160) };
  }
}

export async function saveUiConfig(patch) {
  const next = sanitizeUiConfig({ ...getUiConfigSync(), ...(patch || {}) });
  try {
    mkdirSync(dirname(LOCAL_CONFIG_PATH), { recursive: true });
    writeFileSync(LOCAL_CONFIG_PATH, JSON.stringify(next, null, 2) + '\n', 'utf8');
  } catch { /* 本地落盘失败仍继续推到手机 */ }
  const sync = await pushToAndroid(next);
  return { config: next, ...sync };
}

export async function resetUiConfig() {
  return saveUiConfig({ ...DEFAULT_UI_CONFIG });
}

function cycle(list, cur) {
  const i = list.indexOf(cur);
  return list[(i < 0 ? 0 : i + 1) % list.length];
}

function formatConfigText(cfg, syncNote = '') {
  const accentName = LABELS.accent[cfg.accent] || cfg.accent;
  return [
    `悬浮球：${LABELS.ballMode[cfg.ballMode] || cfg.ballMode} · ${cfg.ballSizeDp}dp · 图标 ${LABELS.ballIcon[cfg.ballIcon] || cfg.ballIcon}`,
    `主题配色：${accentName}（DSH Go 灵动岛）`,
    `闲置淡化：${cfg.idleFadeSec > 0 ? `${cfg.idleFadeSec}s 后降至 ${Math.round(cfg.idleAlpha * 100)}%` : '常亮'}`,
    `展开窗口：圆角 ${cfg.cornerRadiusDp}dp · 顶栏 ${LABELS.barStyle[cfg.barStyle] || cfg.barStyle}${cfg.barAutoFadeSec > 0 ? `（${cfg.barAutoFadeSec}s 自动淡化）` : '（常驻）'}`,
    `动效与光环：${LABELS.motionStyle[cfg.motionStyle] || cfg.motionStyle} · 边缘光环 ${cfg.edgeEnabled ? '开' : '关'}`,
    syncNote,
  ].filter(Boolean).join('\n');
}

/** DSH 对话工具声明：vdisplay_overlay_ui */
export function overlayUiSpec() {
  return {
    name: 'vdisplay_overlay_ui',
    description: '查看或热修改悬浮球/悬浮窗的外观配置（写入 /data/local/tmp/dshframe/ui-config.json，约 1 秒内热生效，无需重启悬浮窗）。',
    parameters: {
      action: { type: 'string', description: 'get（查看，默认）| set（修改）| reset（恢复 DSH Go 默认风格）' },
      ballMode: { type: 'string', description: '收起态悬浮球模式：icon（纯图标）| dot（极简光点）| preview（实时缩略图）| image（自定义图片）' },
      ballSizeDp: { type: 'integer', description: '悬浮球直径 dp（36–72，默认 48）' },
      ballIcon: { type: 'string', description: 'ballMode=icon 时的矢量图标：spark | bot | screen | pulse' },
      customImagePath: { type: 'string', description: 'ballMode=image 时的手机本地图片绝对路径' },
      accent: { type: 'string', description: '主题色：mist（雾蓝）| daiqing（黛青）| dusk（暮紫）| turquoise（松石）| amber（琥珀）| graphite（石墨）或 #RRGGBB' },
      idleAlpha: { type: 'number', description: '悬浮球闲置不透明度（0.25–1.0，默认 0.78）' },
      idleFadeSec: { type: 'integer', description: '静止几秒后淡化（0=常亮，默认 4）' },
      showScreenBadge: { type: 'boolean', description: '多屏时是否在球角显示迷你屏号' },
      cornerRadiusDp: { type: 'integer', description: '展开态圆角 dp（8–24，默认 16）' },
      barStyle: { type: 'string', description: '展开态顶栏材质：island | glass | minimal' },
      barAutoFadeSec: { type: 'integer', description: '展开态顶栏无操作自动淡化秒数（0=常驻，默认 3）' },
      motionStyle: { type: 'string', description: '动效手感：emphasized | snappy | spring | off' },
      edgeEnabled: { type: 'boolean', description: '是否开启边缘状态光环' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string' } } },
      render: (r) => (r && r.text) || '',
    },
  };
}

export async function overlayUiTool(args = {}) {
  const act = String(args?.action || 'get').toLowerCase();
  if (act === 'reset') {
    const r = await resetUiConfig();
    return { text: formatConfigText(r.config, r.pushed ? '✅ 已恢复 DSH Go 默认风格并热同步到手机' : `⚠️ 本地已保存，ADB 同步失败：${r.error}`) };
  }
  const hasPatch = Object.keys(args || {}).some((k) => k !== 'action' && args[k] !== undefined);
  if (act === 'set' || hasPatch) {
    const r = await saveUiConfig(args);
    return { text: formatConfigText(r.config, r.pushed ? '✅ 已热同步到悬浮窗（约 1 秒内生效）' : `⚠️ 本地已保存，ADB 同步失败：${r.error}`) };
  }
  return { text: formatConfigText(getUiConfigSync()) };
}

/** 注册 DSH Go 手机端原生配置面板（仅在宿主提供 dshGo 服务时挂载）。 */
export function registerOverlayUiPanel(ctx) {
  if (!ctx || typeof ctx.inject !== 'function') return;
  try {
    ctx.inject(['dshGo'], (c) => {
      if (!c?.dshGo?.panel) return;
      c.dshGo.panel('overlay-ui', {
        view: (_scope, caps) => {
          const en = String(caps?.locale || '').startsWith('en');
          return {
            v: 2,
            type: 'stack',
            title: en ? 'Overlay Appearance' : '悬浮窗外观（DSH Go 风格）',
            children: [
              {
                type: 'keyValue',
                items: [
                  [en ? 'Ball Mode' : '悬浮球形态', { $: 'data.ballMode' }],
                  [en ? 'Ball Size' : '悬浮球直径', { $: 'data.ballSize' }],
                  [en ? 'Icon' : '球内图标', { $: 'data.ballIcon' }],
                  [en ? 'Accent' : '主题配色', { $: 'data.accent' }],
                  [en ? 'Idle Fade' : '闲置半透明', { $: 'data.idleFade' }],
                  [en ? 'Window Bar' : '展开态顶栏', { $: 'data.barFade' }],
                  [en ? 'Motion' : '动效手感', { $: 'data.motion' }],
                ],
              },
              {
                type: 'actions',
                items: [
                  { label: en ? 'Switch Ball Mode' : '切换球形态', action: 'cycleBallMode', icon: 'sparkles' },
                  { label: en ? 'Ball Size' : '切换球大小', action: 'cycleBallSize', icon: 'maximize' },
                  { label: en ? 'Switch Icon' : '切换图标', action: 'cycleBallIcon', icon: 'image' },
                  { label: en ? 'Accent Theme' : '切换主题色', action: 'cycleAccent', icon: 'palette' },
                  { label: en ? 'Toggle Idle Fade' : '切换闲置淡化', action: 'toggleIdleFade', icon: 'eye' },
                  { label: en ? 'Toggle Bar Fade' : '切换顶栏淡化', action: 'toggleBarFade', icon: 'sliders' },
                  { label: en ? 'Motion Style' : '切换动效', action: 'cycleMotion', icon: 'activity' },
                  { label: en ? 'Reset Default' : '恢复默认', action: 'reset', icon: 'refresh' },
                ],
              },
            ],
          };
        },
        data: (_scope, emit) => {
          const push = () => {
            const cfg = getUiConfigSync();
            emit({
              ballMode: LABELS.ballMode[cfg.ballMode] || cfg.ballMode,
              ballSize: `${cfg.ballSizeDp}dp`,
              ballIcon: LABELS.ballIcon[cfg.ballIcon] || cfg.ballIcon,
              accent: LABELS.accent[cfg.accent] || cfg.accent,
              idleFade: cfg.idleFadeSec > 0 ? `${cfg.idleFadeSec}s → ${Math.round(cfg.idleAlpha * 100)}%` : '常亮',
              barFade: `${LABELS.barStyle[cfg.barStyle] || cfg.barStyle} · ${cfg.barAutoFadeSec > 0 ? `${cfg.barAutoFadeSec}s 淡化` : '常驻'}`,
              motion: LABELS.motionStyle[cfg.motionStyle] || cfg.motionStyle,
            });
          };
          push();
          const timer = setInterval(push, 2000);
          return () => clearInterval(timer);
        },
        actions: {
          cycleBallMode: async () => {
            const cur = getUiConfigSync();
            const next = cycle(['icon', 'dot', 'preview'], cur.ballMode);
            await saveUiConfig({ ballMode: next });
            return { toast: `球形态：${LABELS.ballMode[next]}`, refresh: true };
          },
          cycleBallSize: async () => {
            const cur = getUiConfigSync();
            const next = cycle(BALL_SIZES, cur.ballSizeDp);
            await saveUiConfig({ ballSizeDp: next });
            return { toast: `球直径：${next}dp`, refresh: true };
          },
          cycleBallIcon: async () => {
            const cur = getUiConfigSync();
            const next = cycle(BALL_ICONS, cur.ballIcon);
            await saveUiConfig({ ballIcon: next, ballMode: 'icon' });
            return { toast: `图标：${LABELS.ballIcon[next]}`, refresh: true };
          },
          cycleAccent: async () => {
            const cur = getUiConfigSync();
            const next = cycle(ACCENT_PRESETS, cur.accent);
            await saveUiConfig({ accent: next });
            return { toast: `主题色：${LABELS.accent[next]}`, refresh: true };
          },
          toggleIdleFade: async () => {
            const cur = getUiConfigSync();
            const nextSec = cur.idleFadeSec > 0 ? 0 : 4;
            await saveUiConfig({ idleFadeSec: nextSec });
            return { toast: nextSec > 0 ? '闲置 4 秒自动淡化' : '悬浮球常亮', refresh: true };
          },
          toggleBarFade: async () => {
            const cur = getUiConfigSync();
            const nextSec = cur.barAutoFadeSec > 0 ? 0 : 3;
            await saveUiConfig({ barAutoFadeSec: nextSec });
            return { toast: nextSec > 0 ? '顶栏 3 秒自动淡化' : '顶栏常驻显示', refresh: true };
          },
          cycleMotion: async () => {
            const cur = getUiConfigSync();
            const next = cycle(MOTION_STYLES, cur.motionStyle);
            await saveUiConfig({ motionStyle: next });
            return { toast: `动效：${LABELS.motionStyle[next]}`, refresh: true };
          },
          reset: async () => {
            await resetUiConfig();
            return { toast: '已恢复 DSH Go 默认风格', refresh: true };
          },
        },
      });
    });
  } catch { /* 非 DSH Go 宿主环境（如纯 MCP）静默跳过 */ }
}
