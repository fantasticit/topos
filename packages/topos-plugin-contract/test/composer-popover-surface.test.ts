/**
 * 输入框工具条浮层扩展的声明与上报契约（U13 / 硬切 C1，design §23.11）。
 *
 * `popover` 布局只对 `composer-addon` 槽合法；上报沿用 G5 的 `surface.report`，增两个可选字段：
 * `progress`（0–1 的有限数，平台据此画圆环）与 `label`（≤ 60 字的读屏名）。
 */
import { describe, expect, it } from 'vitest';

import {
  parseSurfacePlatformRequest,
  parseToposPluginManifest,
  SURFACE_REPORT_LABEL_MAX_LENGTH,
} from '@/index.js';

function manifestWith(surface: Readonly<Record<string, unknown>>): string {
  return JSON.stringify({
    name: '@fixture/popover-owner',
    version: '0.0.1',
    toposPlugin: {
      protocol: '1.0',
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key: 'popover-owner',
        title: '夹具',
        description: '输入框浮层夹具。',
        defaultEnabled: true,
        dependencies: [],
        requires: [],
        modelSlots: [],
      },
      declares: {
        tools: [],
        prompts: [],
        controls: [],
        surfaces: [surface],
        appActions: [],
        events: [],
        interceptors: [],
        backgroundServices: [],
        providedSlots: [],
        consumedSlots: [],
      },
    },
  });
}

const POPOVER = {
  id: 'fixture-meter',
  title: '夹具计量',
  icon: 'gauge',
  slot: 'composer-addon',
  layout: 'popover',
  entry: 'dist/surfaces/meter.html',
  lifecycle: 'runtime',
} as const;

it('独立输入动作可声明 inline action 位置，且两种凭证操作严格验参', () => {
  const surface = { ...POPOVER, layout: 'inline', composerPlacement: 'action' };
  expect(parseToposPluginManifest(manifestWith(surface)).declares.surfaces).toEqual([surface]);
  const ticket = { draftId: 'draft', revision: 1, capture: 1, from: 0, to: 0 };
  expect(parseSurfacePlatformRequest('composer.submitInput', { ticket, text: '任务' })).toEqual({
    capability: 'composer.submitInput',
    input: { ticket, text: '任务' },
  });
  expect(
    parseSurfacePlatformRequest('composer.submitInput', { ticket, text: '任务', extra: 1 }),
  ).toBeNull();
  expect(parseSurfacePlatformRequest('composer.presentInput', { active: true })).toEqual({
    capability: 'composer.presentInput',
    input: { active: true },
  });
  expect(parseSurfacePlatformRequest('composer.presentInput', { active: 'true' })).toBeNull();
});

describe('输入框工具条浮层的声明', () => {
  it('composer-addon 槽可以声明 popover 布局', () => {
    expect(parseToposPluginManifest(manifestWith(POPOVER)).declares.surfaces).toEqual([POPOVER]);
  });

  it('popover 布局只对 composer-addon 槽合法', () => {
    for (const slot of ['route', 'settings', 'transcript-card', 'conversation-overlay']) {
      expect(() => parseToposPluginManifest(manifestWith({ ...POPOVER, slot }))).toThrow(
        /popover.*composer-addon/,
      );
    }
  });
});

describe('输入框工具条浮层的上报', () => {
  it('progress 收 0–1 的有限数，label 收不超过上限的非空文本', () => {
    expect(
      parseSurfacePlatformRequest('surface.report', { progress: 0.625, label: '已使用 62.5%' }),
    ).toEqual({ capability: 'surface.report', input: { progress: 0.625, label: '已使用 62.5%' } });
    expect(parseSurfacePlatformRequest('surface.report', { progress: 0 })).not.toBeNull();
    expect(parseSurfacePlatformRequest('surface.report', { progress: 1 })).not.toBeNull();
    expect(
      parseSurfacePlatformRequest('surface.report', {
        label: '字'.repeat(SURFACE_REPORT_LABEL_MAX_LENGTH),
      }),
    ).not.toBeNull();
  });

  it.each([
    ['progress 小于 0', { progress: -0.01 }],
    ['progress 大于 1', { progress: 1.01 }],
    ['progress 非有限数', { progress: Number.NaN }],
    ['progress 不是数', { progress: '50%' }],
    ['label 为空白', { label: '  ' }],
    ['label 超长', { label: '字'.repeat(SURFACE_REPORT_LABEL_MAX_LENGTH + 1) }],
    ['label 不是文本', { label: 3 }],
  ])('%s 时整条拒收', (_name, input) => {
    expect(parseSurfacePlatformRequest('surface.report', { height: 10, ...input })).toBeNull();
  });
});

describe('输入框工具条浮层的收起请求', () => {
  it('surface.dismiss 只收空参数；夹带任何字段都整条拒收', () => {
    expect(parseSurfacePlatformRequest('surface.dismiss', {})).toEqual({
      capability: 'surface.dismiss',
      input: {},
    });
    expect(parseSurfacePlatformRequest('surface.dismiss', { target: 'other' })).toBeNull();
    expect(parseSurfacePlatformRequest('surface.dismiss', null)).toBeNull();
  });
});

it('浮层扩展声明入口位置，拒收跨槽与跨布局字段', () => {
  const addon = {
    id: 'status-pane',
    title: '状态',
    icon: 'circle',
    slot: 'composer-addon',
    layout: 'popover',
    entry: 'dist/surface.js',
    lifecycle: 'runtime',
  };
  for (const composerTrigger of ['status', 'menu']) {
    const parsed = parseToposPluginManifest(manifestWith({ ...addon, composerTrigger }));
    expect(parsed.declares.surfaces[0]).toMatchObject({ composerTrigger });
  }
  for (const invalid of [
    { composerTrigger: 'other' },
    { composerTrigger: 'status', layout: 'inline' },
    { composerTrigger: 'status', slot: 'route', layout: 'page' },
  ]) {
    expect(() => parseToposPluginManifest(manifestWith({ ...addon, ...invalid }))).toThrow();
  }
});
