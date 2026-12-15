/**
 * overlay-ui.js — 悬浮窗 UI 热配置 + DSH Go 原生配置面板（ctx.dshGo.panel）。
 *
 * 独立模块，避免侵入 vd.js / tools.js 大文件，便于后续同步上游更新。
 * 配置文件同步写入：
 *   1) 本地持久化：$DSH_HOME/plugin-screen/overlay-ui.json
 *   2) 安卓热加载：/data/local/tmp/dshframe/ui-config.json（APK 按 mtime 秒级生效）
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { atomicWriteSync } from './atomic-write.js';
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

async function pushToAndroid(cfg, timeoutMs) {
  const payload = JSON.stringify(cfg);
  const b64 = Buffer.from(payload, 'utf8').toString('base64');
  const target = await adbTarget();
  const args = target ? ['-s', target, 'shell'] : ['shell'];
  const stage = `${REMOTE_CONFIG_PATH}.${randomUUID()}.tmp`;
  const cmd = [
    `trap 'rm -f ${stage}' EXIT`,
    'mkdir -p /data/local/tmp/dshframe',
    '(chmod 777 /data/local/tmp/dshframe 2>/dev/null || true)',
    `printf '%s' '${b64}' | base64 -d > ${stage}`,
    `chmod 644 ${stage}`,
    `mv -f ${stage} ${REMOTE_CONFIG_PATH}`,
    `cat ${REMOTE_CONFIG_PATH}`,
  ].join(' && ');
  try {
    const { stdout } = await execFileAsync('adb', [...args, cmd], { timeout: timeoutMs });
    return stdout.trim() === payload
      ? { pushed: true }
      : { pushed: false, error: 'device readback mismatch' };
  } catch (e) {
    return { pushed: false, error: String(e?.code || (e?.killed ? 'device timeout' : 'adb error')) };
  }
}

export async function saveUiConfig(patch, { timeoutMs = 6000 } = {}) {
  const next = sanitizeUiConfig({ ...getUiConfigSync(), ...(patch || {}) });
  try {
    mkdirSync(dirname(LOCAL_CONFIG_PATH), { recursive: true });
    atomicWriteSync(LOCAL_CONFIG_PATH, JSON.stringify(next, null, 2) + '\n');
  } catch (e) {
    return { config: getUiConfigSync(), saved: false, pushed: false, error: e.code || 'write failed' };
  }
  return { config: next, saved: true, ...await pushToAndroid(next, timeoutMs) };
}

export async function resetUiConfig() {
  return saveUiConfig({ ...DEFAULT_UI_CONFIG });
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
    return { text: formatConfigText(r.config, syncMessage(r, false)) };
  }
  const hasPatch = Object.keys(args || {}).some((k) => k !== 'action' && args[k] !== undefined);
  if (act === 'set' || hasPatch) {
    const r = await saveUiConfig(args);
    return { text: formatConfigText(r.config, syncMessage(r, false)) };
  }
  return { text: formatConfigText(getUiConfigSync()) };
}

// A panel invoke has a 3s budget in DSH Go. Leave room for the bridge.
const PANEL_SYNC_TIMEOUT_MS = 2200;
const draftPattern = /^(draft_\d+)$/;
const bind = ($) => ({ $ });
const tr = (en, zh, english) => en ? english : zh;
const panelEnglish = (locale) => String(locale || '').startsWith('en');

const EN_LABELS = {
  ballMode: { icon: 'Icon', dot: 'Dot', preview: 'Live thumbnail', image: 'Custom image' },
  ballIcon: { spark: 'Spark', bot: 'AI mask', screen: 'Screen', pulse: 'Pulse' },
  accent: { mist: 'Mist', daiqing: 'Indigo', dusk: 'Dusk', turquoise: 'Turquoise', amber: 'Amber', graphite: 'Graphite' },
  barStyle: { island: 'Island', glass: 'Glass', minimal: 'Minimal' },
  motionStyle: { emphasized: 'Emphasized', snappy: 'Snappy', spring: 'Spring', off: 'Off' },
};

function syncMessage(result, en) {
  if (!result.saved) return tr(en, '本地保存失败，未推送到手机。', 'Save failed; nothing was sent.');
  if (!result.pushed) return tr(en, '本地已保存，未确认同步到手机。', 'Saved locally; phone sync unconfirmed.');
  return tr(en, '已保存并同步设置到手机。', 'Settings saved and sent to phone.');
}

// Keep the schema, visible fields and submitted-value validation in one place.
const choice = (field, values) => ({ type: 'select', values, field });
const slider = (min, max, step = 1) => ({ type: 'slider', min, max, step });
const fields = [
  ['ballMode', '悬浮球形态', 'Ball shape', choice('ballMode', BALL_MODES)],
  ['ballIcon', '球内图标（纯图标形态）', 'Icon (Icon shape)', choice('ballIcon', BALL_ICONS)],
  ['accent', '主题配色', 'Accent', choice('accent', ACCENT_PRESETS)],
  ['ballSizeDp', '悬浮球直径（dp）', 'Diameter (dp)', slider(36, 72)],
  ['idleAlphaPercent', '闲置不透明度（%）', 'Idle opacity (%)', slider(25, 100)],
  ['idleFadeSec', '悬浮球淡化等待（秒，0 为常亮）', 'Ball fade delay (s, 0 = never)', slider(0, 60)],
  ['barStyle', '展开态顶栏', 'Expanded bar', choice('barStyle', BAR_STYLES)],
  ['barAutoFadeSec', '顶栏淡化等待（秒，0 为常驻）', 'Bar fade delay (s, 0 = never)', slider(0, 60)],
  ['motionStyle', '动效手感', 'Motion', choice('motionStyle', MOTION_STYLES)],
  ['cornerRadiusDp', '展开态圆角（dp）', 'Window corner radius (dp)', slider(8, 24)],
  ['edgeEnabled', '边缘状态光效', 'Edge glow', { type: 'toggle' }],
  ['showScreenBadge', '显示屏号', 'Display number', { type: 'toggle' }],
  ['customImagePath', '自定义图片的手机路径', 'Custom image path on phone', { type: 'textField', maxLength: 512 }],
];

const isHex = (value) => typeof value === 'string' && /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value);
const asDraft = ({ idleAlpha, ...cfg }) => ({ ...cfg, idleAlphaPercent: Math.round(idleAlpha * 100) });

function renderFields(cfg, key, en) {
  const draft = asDraft(cfg);
  const controls = fields.map(([name, zh, english, spec]) => {
    const { values, field, ...control } = spec;
    if (values) {
      const choices = field === 'accent' && isHex(cfg.accent) ? [...values, cfg.accent] : values;
      control.options = choices.map((value) => ({ value, label: (en ? EN_LABELS : LABELS)[field][value] || value }));
    }
    return { ...control, label: tr(en, zh, english), bind: `data.${key}.${name}`, value: draft[name] };
  });
  return [
    ...controls.slice(0, 5),
    { type: 'collapsible', label: tr(en, '高级设置', 'Advanced'), children: controls.slice(5) },
  ];
}

function panelData(cfg, key, statusZh, statusEn) {
  return { key, [key]: asDraft(cfg), fieldsZh: renderFields(cfg, key, false),
    fieldsEn: renderFields(cfg, key, true), statusZh, statusEn };
}

function parseSubmission(values) {
  if (!values || typeof values !== 'object' || Object.keys(values).length !== fields.length) return null;
  const key = Object.keys(values)[0]?.split('.')[1];
  if (!draftPattern.test(key || '')) return null;
  const patch = {};
  for (const [name, , , spec] of fields) {
    const value = values[`data.${key}.${name}`];
    if (spec.values) {
      if (!spec.values.includes(value) && !(name === 'accent' && isHex(value))) return null;
    } else if (spec.type === 'slider') {
      if (!Number.isInteger(value) || value < spec.min || value > spec.max) return null;
    } else if (spec.type === 'toggle') {
      if (typeof value !== 'boolean') return null;
    } else if (typeof value !== 'string' || value.length > spec.maxLength) return null;
    if (name === 'idleAlphaPercent') patch.idleAlpha = value / 100;
    else patch[name] = value;
  }
  if (patch.ballMode === 'image' && !patch.customImagePath.trim().startsWith('/')) return null;
  return { key, patch };
}

function overlayPanelView(_scope, caps) {
  const en = panelEnglish(caps?.locale);
  const title = tr(en, '悬浮窗外观', 'Overlay Appearance');
  if (Array.isArray(caps?.components) && !['form', 'slider', 'select', 'collapsible'].every((c) => caps.components.includes(c))) {
    return { v: 2, type: 'stack', title, children: [
      { type: 'text', text: tr(en, '请更新 DSH Go 以编辑原生表单。', 'Update DSH Go to edit this form.') },
    ] };
  }
  return { v: 2, type: 'stack', title, children: [
    { type: 'text', text: bind(en ? 'data.statusEn' : 'data.statusZh') },
    { type: 'form', label: tr(en, '悬浮球设置', 'Floating ball settings'),
      submit: 'apply', submitLabel: tr(en, '应用', 'Apply'),
      children: bind(en ? 'data.fieldsEn' : 'data.fieldsZh') },
    { type: 'actions', items: [
      { label: tr(en, '恢复默认', 'Restore defaults'), icon: 'refresh',
        action: { id: 'restoreDraft', args: { key: bind('data.key') } } },
    ] },
  ] };
}

/** 注册 DSH Go 手机端原生配置面板（仅在宿主提供 dshGo 服务时挂载）。 */
export function registerOverlayUiPanel(ctx, { read = getUiConfigSync, save = saveUiConfig } = {}) {
  if (!ctx || typeof ctx.inject !== 'function') return;
  let generation = 0;
  const nextKey = () => `draft_${++generation}`;
  const feedback = (data, event) => [{ type: 'patch', data },
    { type: 'toast', text: panelEnglish(event?.locale) ? data.statusEn : data.statusZh }];
  try {
    ctx.inject(['dshGo'], (c) => {
      if (!c?.dshGo?.panel) return;
      c.dshGo.panel('overlay-ui', {
        view: overlayPanelView,
        data: (_scope, emit) => {
          emit(panelData(read(), nextKey(), '选好后点「应用」，再同步到手机。', 'Edit, then tap Apply to sync.'));
        },
        actions: {
          restoreDraft: (_scope, event) => {
            // The host retains dirty fields when remote values change. Use new
            // bindings to discard the old draft without writing any settings.
            const data = panelData(DEFAULT_UI_CONFIG, nextKey(),
              '已填入默认值，点「应用」才会生效。', 'Defaults loaded. Tap Apply to save.');
            const oldKey = event?.value?.key;
            if (typeof oldKey === 'string' && draftPattern.test(oldKey)) data[oldKey] = null;
            return feedback(data, event);
          },
          apply: async (_scope, event) => {
            const submission = parseSubmission(event?.value?.values);
            if (!submission) return feedback({
              statusZh: '未应用：请检查设置或自定义图片路径。',
              statusEn: 'Not applied. Check values or image path.',
            }, event);
            const { key, patch } = submission;
            const result = await save(patch, { timeoutMs: PANEL_SYNC_TIMEOUT_MS });
            const zh = syncMessage(result, false), en = syncMessage(result, true);
            // Keep the submitted values available for correction or a retry
            // if persistence or the device handoff did not complete.
            const data = result.saved && result.pushed
              ? panelData(result.config, key, zh, en)
              : { statusZh: zh, statusEn: en };
            return feedback(data, event);
          },
        },
      });
    });
  } catch { /* 非 DSH Go 宿主环境（如纯 MCP）静默跳过 */ }
}
