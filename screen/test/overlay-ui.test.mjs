import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { DEFAULT_UI_CONFIG, registerOverlayUiPanel } from '../src/overlay-ui.js';

function openPanel(save, config = DEFAULT_UI_CONFIG) {
  let panel, initial;
  const ctx = { inject: (_deps, ready) => ready({ dshGo: {
    panel: (id, spec) => { assert.equal(id, 'overlay-ui'); panel = spec; },
  } }) };
  registerOverlayUiPanel(ctx, { read: () => config, save });
  panel.data({}, (data) => { initial = data; });
  return { panel, initial };
}

function event(data, edits = {}) {
  const values = Object.fromEntries(Object.entries({ ...data[data.key], ...edits })
    .map(([name, value]) => [`data.${data.key}.${name}`, value]));
  return { locale: 'zh', value: { values } };
}

test('native draft shows direct controls without any write on open', () => {
  const { panel, initial } = openPanel(() => assert.fail('open cannot save'), {
    ...DEFAULT_UI_CONFIG, accent: '#123456', idleAlpha: 0.62,
  });
  const view = panel.view({}, { locale: 'zh', components: ['form', 'slider', 'select', 'collapsible'] });
  assert.equal(view.children[1].submit, 'apply');
  assert.deepEqual(view.children[1].children, { $: 'data.fieldsZh' });
  assert.equal(initial.fieldsZh.find((field) => field.label === '主题配色').value, '#123456');
  assert.ok(initial.fieldsZh[2].options.some(({ value }) => value === '#123456'));
  assert.equal(initial.fieldsZh[4].value, 62);
  assert.ok(!JSON.stringify(initial.fieldsZh).includes('onChange'));
  assert.match(panel.view({}, { components: ['text'] }).children[0].text, /更新/);
});

test('Apply makes one save with exact values and does not change shape when icon changes', async () => {
  const calls = [];
  const { panel, initial } = openPanel(async (patch, options) => {
    calls.push([patch, options]);
    return { config: patch, saved: true, pushed: true };
  });
  const effects = await panel.actions.apply({}, event(initial, {
    ballMode: 'preview', ballIcon: 'pulse', accent: 'dusk', ballSizeDp: 55, idleAlphaPercent: 63,
  }));
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0][0], {
    ...DEFAULT_UI_CONFIG, ballMode: 'preview', ballIcon: 'pulse', accent: 'dusk', ballSizeDp: 55, idleAlpha: 0.63,
  });
  assert.ok(calls[0][1].timeoutMs < 3000);
  assert.equal(effects[0].data.key, initial.key);
  assert.match(effects[1].text, /已保存并同步/);
});

test('Restore defaults replaces even a dirty draft and waits for Apply', async () => {
  let writes = 0;
  const { panel, initial } = openPanel(async (patch) => {
    writes++;
    return { config: patch, saved: true, pushed: true };
  }, { ...DEFAULT_UI_CONFIG, accent: 'dusk' });
  const [{ data }] = await panel.actions.restoreDraft({}, { value: { key: initial.key } });
  assert.notEqual(data.key, initial.key);
  assert.equal(data[initial.key], null);
  assert.equal(data.fieldsZh[2].bind, `data.${data.key}.accent`);
  assert.equal(data.fieldsZh[2].value, 'mist');
  assert.equal(writes, 0);
  await panel.actions.apply({}, event(data));
  assert.equal(writes, 1);
});

test('save failure and device failure are both explicit and keep form values', async () => {
  for (const [result, pattern] of [
    [{ saved: false, pushed: false }, /本地保存失败/],
    [{ saved: true, pushed: false }, /未确认同步/],
  ]) {
    const { panel, initial } = openPanel(async () => result);
    const effects = await panel.actions.apply({}, event(initial, { accent: 'amber' }));
    assert.match(effects[1].text, pattern);
    assert.deepEqual(Object.keys(effects[0].data), ['statusZh', 'statusEn']);
  }
});

test('invalid values do not write settings', async () => {
  const { panel, initial } = openPanel(() => assert.fail('invalid cannot save'));
  for (const edits of [{ ballSizeDp: 900 }, { ballMode: 'image', customImagePath: '' }]) {
    const effects = await panel.actions.apply({}, event(initial, edits));
    assert.match(effects[1].text, /未应用/);
  }
});

const execFileAsync = promisify(execFile);

for (const [kind, explicit, mismatch] of [
  ['explicit serial overrides migrated port', true, false],
  ['migrated port is used without an explicit serial', false, false],
  ['mismatched device read-back reports local save only', false, true],
]) {
  test(`native Apply through real save: ${kind}`, { skip: process.platform === 'win32' }, async () => {
    const home = await mkdtemp(join(tmpdir(), 'dsh-overlay-ui-'));
    try {
      const stateDir = join(home, 'plugin-adb');
      const bin = join(home, 'bin');
      const argsLog = join(home, 'adb-args.json');
      const target = explicit ? 'test-device' : '127.0.0.1:7555';
      await mkdir(stateDir);
      await mkdir(bin);
      await writeFile(join(stateDir, 'state.json'), JSON.stringify({ port: 7555 }));
      await writeFile(join(bin, 'adb'), `#!${process.execPath}
const { writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
writeFileSync(process.env.FAKE_ADB_LOG, JSON.stringify(args), { flag: 'wx' });
if (args.length !== 4 || args[0] !== '-s' || args[1] !== process.env.FAKE_ADB_TARGET || args[2] !== 'shell') {
  process.exit(1);
}
const payload = args[3].match(/printf '%s' '([A-Za-z0-9+/=]+)'/);
if (!payload || !args[3].endsWith('cat /data/local/tmp/dshframe/ui-config.json')) process.exit(2);
console.log(process.env.FAKE_ADB_MISMATCH === '1' ? '{}' : Buffer.from(payload[1], 'base64').toString('utf8'));
`, { mode: 0o755 });

      const entry = new URL('../src/overlay-ui.js', import.meta.url).href;
      const { stdout } = await execFileAsync(process.execPath, ['--input-type=module', '-e', `
import { registerOverlayUiPanel } from ${JSON.stringify(entry)};
let panel, initial;
registerOverlayUiPanel({ inject: (_deps, ready) => ready({
  dshGo: { panel: (_id, spec) => { panel = spec; } },
}) });
panel.data({}, (data) => { initial = data; });
const values = Object.fromEntries(Object.entries({ ...initial[initial.key], ballSizeDp: 57 })
  .map(([name, value]) => ['data.' + initial.key + '.' + name, value]));
const effects = await panel.actions.apply({}, { locale: 'zh', value: { values } });
console.log(effects[1].text);
`], {
        env: {
          ...process.env, PATH: [bin, process.env.PATH].join(delimiter),
          DSH_HOME: home, DSH_ADB_STATE_DIR: stateDir, ADB_TARGET: explicit ? target : '',
          FAKE_ADB_LOG: argsLog, FAKE_ADB_TARGET: target, FAKE_ADB_MISMATCH: mismatch ? '1' : '0',
        },
        timeout: 5000,
      });
      const local = JSON.parse(await readFile(join(home, 'plugin-screen', 'overlay-ui.json'), 'utf8'));
      assert.deepEqual(local, { ...DEFAULT_UI_CONFIG, ballSizeDp: 57 });
      const args = JSON.parse(await readFile(argsLog, 'utf8'));
      assert.deepEqual(args.slice(0, 3), ['-s', target, 'shell']);
      const [, payload] = args[3].match(/printf '%s' '([A-Za-z0-9+/=]+)'/);
      assert.deepEqual(JSON.parse(Buffer.from(payload, 'base64').toString('utf8')), local);
      assert.match(stdout, mismatch ? /本地已保存，未确认同步/ : /已保存并同步/);
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });
}
