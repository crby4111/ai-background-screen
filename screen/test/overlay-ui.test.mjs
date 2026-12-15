import assert from 'node:assert/strict';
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
