import { describe, expect, it } from 'vitest';

import { parseSurfacePlatformRequest, SURFACE_PLATFORM_CAPABILITIES } from '@/index.js';

describe('插件界面平台能力契约', () => {
  it('界面追加域名只接受地址，不接受伪造批准或其他插件身份', () => {
    expect(parseSurfacePlatformRequest('network.authorize', { host: 'localhost' })).toMatchObject({
      input: { host: 'localhost' },
    });
    expect(
      parseSurfacePlatformRequest('network.authorize', { host: 'localhost', approved: true }),
    ).toBeNull();
    expect(
      parseSurfacePlatformRequest('network.authorize', { host: 'localhost', pluginId: 'other' }),
    ).toBeNull();
  });

  it('Dock 只接受发行资产标识，不接受路径或额外字段', () => {
    expect(parseSurfacePlatformRequest('appearance.dockState', {})).toEqual({
      capability: 'appearance.dockState',
      input: {},
    });
    expect(
      parseSurfacePlatformRequest('appearance.selectDockIcon', { assetId: 'default' }),
    ).toEqual({ capability: 'appearance.selectDockIcon', input: { assetId: 'default' } });
    expect(
      parseSurfacePlatformRequest('appearance.selectDockIcon', { assetId: '../image.png' }),
    ).toBeNull();
    expect(
      parseSurfacePlatformRequest('appearance.selectDockIcon', {
        assetId: 'default',
        path: '/tmp/image.png',
      }),
    ).toBeNull();
  });
  it('能力名是闭合词表，并解析各自的严格参数', () => {
    expect(SURFACE_PLATFORM_CAPABILITIES).toEqual([
      'workspace.current',
      'workspace.list',
      'workspace.select',
      'composer.insertText',
      'composer.draft',
      'composer.captureInput',
      'composer.applyInput',
      'composer.submitInput',
      'composer.presentInput',
      'composer.annotate',
      'composer.openModelMenu',
      'composer.holdSend',
      'catalog.read',
      'preference.read',
      'preference.write',
      'navigation.targets',
      'navigation.open',
      'navigation.location',
      'navigation.history',
      'conversation.current',
      'conversation.list',
      'conversation.create',
      'conversation.open',
      'conversation.replay',
      'conversation.reveal',
      'input-request.current',
      'input-request.answer',
      'external.open',
      'system.openSettings',
      'network.authorize',
      'folder.pick',
      'notification.deliver',
      'notification.requestPermission',
      'appearance.tokens',
      'appearance.dockState',
      'appearance.selectDockIcon',
      'appearance.installThemePack',
      'appearance.applyTheme',
      'appearance.previewThemePack',
      'appearance.clearPreview',
      'control.call',
      'topic.subscribe',
      'topic.unsubscribe',
      'surface.report',
      'surface.dismiss',
      'surface.openPanel',
      'surface.panel',
      'process-grants.authorize',
      'process-grants.revoke',
    ]);
    expect(
      parseSurfacePlatformRequest('process-grants.revoke', {
        requests: [{ requestId: 'check', executableId: 'worker' }],
      }),
    ).toEqual({
      capability: 'process-grants.revoke',
      input: { requests: [{ requestId: 'check', executableId: 'worker' }] },
    });
    // 插件身份只由平台给：撤销请求里自带插件标识的一律拒收。
    expect(
      parseSurfacePlatformRequest('process-grants.revoke', {
        requests: [{ requestId: 'check', executableId: 'worker', pluginId: 'other' }],
      }),
    ).toBeNull();
    expect(parseSurfacePlatformRequest('process-grants.revoke', { requests: [] })).toBeNull();
    expect(parseSurfacePlatformRequest('workspace.current', {})).toEqual({
      capability: 'workspace.current',
      input: {},
    });
    expect(parseSurfacePlatformRequest('folder.pick', {})).toEqual({
      capability: 'folder.pick',
      input: {},
    });
    expect(parseSurfacePlatformRequest('folder.pick', { path: '/tmp' })).toBeNull();
    expect(
      parseSurfacePlatformRequest('process-grants.authorize', {
        requests: [{ requestId: 'check', executableId: 'worker', command: 'worker' }],
      }),
    ).toEqual({
      capability: 'process-grants.authorize',
      input: { requests: [{ requestId: 'check', executableId: 'worker', command: 'worker' }] },
    });
    expect(
      parseSurfacePlatformRequest('process-grants.authorize', {
        requests: [
          { requestId: 'check', executableId: 'worker', command: 'worker', pluginId: 'other' },
        ],
      }),
    ).toBeNull();
    expect(parseSurfacePlatformRequest('workspace.select', { workspaceId: 'one' })).toEqual({
      capability: 'workspace.select',
      input: { workspaceId: 'one' },
    });
    expect(
      parseSurfacePlatformRequest('control.call', {
        method: 'fixture.read',
        params: { value: 9 },
      }),
    ).toEqual({
      capability: 'control.call',
      input: { method: 'fixture.read', params: { value: 9 } },
    });
    expect(parseSurfacePlatformRequest('catalog.read', { kind: 'models' })).toEqual({
      capability: 'catalog.read',
      input: { kind: 'models' },
    });
    expect(
      parseSurfacePlatformRequest('catalog.read', {
        kind: 'plugin',
        id: 'fixture-records',
      }),
    ).toEqual({
      capability: 'catalog.read',
      input: { kind: 'plugin', id: 'fixture-records' },
    });
    expect(
      parseSurfacePlatformRequest('catalog.read', {
        kind: 'avatar',
        id: 'pkg-group',
        path: 'avatars/helper.png',
      }),
    ).toEqual({
      capability: 'catalog.read',
      input: { kind: 'avatar', id: 'pkg-group', path: 'avatars/helper.png' },
    });
    // 头像引用两格都必填、路径有上限、不带别的字段（design §23.22）。
    for (const input of [
      { kind: 'avatar', id: 'pkg', path: '' },
      { kind: 'avatar', path: 'a.png' },
      { kind: 'avatar', id: 'pkg', path: 'a'.repeat(513) },
      { kind: 'avatar', id: 'pkg', path: 'a.png', extra: 1 },
    ]) {
      expect(parseSurfacePlatformRequest('catalog.read', input)).toBeNull();
    }
    expect(
      parseSurfacePlatformRequest('preference.write', {
        key: 'keepAwake',
        value: true,
      }),
    ).toEqual({
      capability: 'preference.write',
      input: { key: 'keepAwake', value: true },
    });
    expect(parseSurfacePlatformRequest('conversation.reveal', { key: 'm1::w1' })).toEqual({
      capability: 'conversation.reveal',
      input: { key: 'm1::w1' },
    });
    for (const input of [{ key: '' }, { key: 'k'.repeat(129) }, { key: 'k', owner: 'x' }]) {
      expect(parseSurfacePlatformRequest('conversation.reveal', input)).toBeNull();
    }
    expect(parseSurfacePlatformRequest('surface.report', { absorbsActivity: true })).toEqual({
      capability: 'surface.report',
      input: { absorbsActivity: true },
    });
    expect(parseSurfacePlatformRequest('surface.report', { absorbsActivity: 'yes' })).toBeNull();
    expect(parseSurfacePlatformRequest('appearance.tokens', {})).toEqual({
      capability: 'appearance.tokens',
      input: {},
    });
    expect(
      parseSurfacePlatformRequest('appearance.installThemePack', {
        pack: { id: 'theme-one', tokens: { accent: '#336699' } },
      }),
    ).toEqual({
      capability: 'appearance.installThemePack',
      input: { pack: { id: 'theme-one', tokens: { accent: '#336699' } } },
    });
    expect(
      parseSurfacePlatformRequest('appearance.applyTheme', {
        appearance: { scheme: 'dark', themeId: 'theme-one' },
      }),
    ).toEqual({
      capability: 'appearance.applyTheme',
      input: { appearance: { scheme: 'dark', themeId: 'theme-one' } },
    });
    expect(
      parseSurfacePlatformRequest('appearance.previewThemePack', {
        pack: { id: 'theme-one', heroComposition: { maskOpacity: 0.5 } },
      }),
    ).toEqual({
      capability: 'appearance.previewThemePack',
      input: { pack: { id: 'theme-one', heroComposition: { maskOpacity: 0.5 } } },
    });
    expect(parseSurfacePlatformRequest('appearance.clearPreview', {})).toEqual({
      capability: 'appearance.clearPreview',
      input: {},
    });
    expect(parseSurfacePlatformRequest('conversation.current', {})).toEqual({
      capability: 'conversation.current',
      input: {},
    });
    expect(
      parseSurfacePlatformRequest('conversation.create', {
        summon: { provider: 'expert-package', id: 'ui-designer' },
        prompt: '审查当前页面',
      }),
    ).toEqual({
      capability: 'conversation.create',
      input: {
        summon: { provider: 'expert-package', id: 'ui-designer' },
        prompt: '审查当前页面',
      },
    });
    expect(
      parseSurfacePlatformRequest('conversation.create', {
        prompt: '@skill{research}',
      }),
    ).toEqual({
      capability: 'conversation.create',
      input: { prompt: '@skill{research}' },
    });
    expect(
      parseSurfacePlatformRequest('conversation.open', {
        workspaceId: 'workspace-one',
        sessionId: 'session-one',
      }),
    ).toEqual({
      capability: 'conversation.open',
      input: { workspaceId: 'workspace-one', sessionId: 'session-one' },
    });
    expect(parseSurfacePlatformRequest('conversation.replay', {})).toEqual({
      capability: 'conversation.replay',
      input: {},
    });
    expect(parseSurfacePlatformRequest('input-request.current', {})).toEqual({
      capability: 'input-request.current',
      input: {},
    });
    expect(
      parseSurfacePlatformRequest('input-request.answer', {
        action: { kind: 'choice', choiceId: 'ready', value: '继续' },
      }),
    ).toEqual({
      capability: 'input-request.answer',
      input: { action: { kind: 'choice', choiceId: 'ready', value: '继续' } },
    });
    expect(
      parseSurfacePlatformRequest('external.open', { url: 'https://127.0.0.1:9443/auth' }),
    ).toEqual({
      capability: 'external.open',
      input: { url: 'https://127.0.0.1:9443/auth' },
    });
  });

  it('拒绝未知能力、空字段、数组参数与多余字段', () => {
    expect(parseSurfacePlatformRequest('app.compose', { text: '内容' })).toBeNull();
    expect(parseSurfacePlatformRequest('composer.insertText', { text: '' })).toBeNull();
    expect(parseSurfacePlatformRequest('workspace.current', { extra: true })).toBeNull();
    expect(
      parseSurfacePlatformRequest('control.call', { method: 'fixture.read', params: [] }),
    ).toBeNull();
    expect(parseSurfacePlatformRequest('catalog.read', { kind: 'private-store' })).toBeNull();
    expect(parseSurfacePlatformRequest('catalog.read', { kind: 'plugin' })).toBeNull();
    expect(
      parseSurfacePlatformRequest('preference.write', { key: 'unknown', value: true }),
    ).toBeNull();
    expect(parseSurfacePlatformRequest('appearance.tokens', { extra: true })).toBeNull();
    expect(parseSurfacePlatformRequest('appearance.installThemePack', { pack: [] })).toBeNull();
    expect(parseSurfacePlatformRequest('appearance.applyTheme', { appearance: null })).toBeNull();
    expect(parseSurfacePlatformRequest('appearance.previewThemePack', { pack: [] })).toBeNull();
    expect(parseSurfacePlatformRequest('appearance.clearPreview', { extra: true })).toBeNull();
    expect(parseSurfacePlatformRequest('conversation.replay', { sessionId: 'forged' })).toBeNull();
    expect(
      parseSurfacePlatformRequest('conversation.create', {
        summon: { provider: '', id: 'ui-designer' },
        prompt: '',
      }),
    ).toBeNull();
    expect(
      parseSurfacePlatformRequest('input-request.answer', {
        action: { kind: 'choice', choiceId: '', value: '继续' },
      }),
    ).toBeNull();
    expect(parseSurfacePlatformRequest('external.open', { url: '' })).toBeNull();
    expect(parseSurfacePlatformRequest('system.openSettings', { section: 'microphone' })).toEqual({
      capability: 'system.openSettings',
      input: { section: 'microphone' },
    });
    expect(
      parseSurfacePlatformRequest('system.openSettings', { section: 'x-apple.systempreferences:' }),
    ).toBeNull();
    expect(
      parseSurfacePlatformRequest('system.openSettings', { section: 'microphone', url: 'x' }),
    ).toBeNull();
    expect(
      parseSurfacePlatformRequest('input-request.answer', {
        action: { kind: 'allow' },
      }),
    ).toBeNull();
    expect(
      parseSurfacePlatformRequest('conversation.open', {
        workspaceId: 'workspace-one',
        sessionId: 'session-one',
        route: 'transcript',
      }),
    ).toBeNull();
  });

  it('输入框附注与面板参数是受限小 JSON；草稿与面板读回不带参数', () => {
    expect(parseSurfacePlatformRequest('composer.draft', {})).toEqual({
      capability: 'composer.draft',
      input: {},
    });
    expect(parseSurfacePlatformRequest('composer.draft', { owner: 'x' })).toBeNull();
    expect(parseSurfacePlatformRequest('composer.annotate', { value: null })).toEqual({
      capability: 'composer.annotate',
      input: { value: null },
    });
    expect(
      parseSurfacePlatformRequest('composer.annotate', { value: { project: '/repo' } }),
    ).toEqual({ capability: 'composer.annotate', input: { value: { project: '/repo' } } });
    expect(
      parseSurfacePlatformRequest('composer.annotate', { value: { big: 'x'.repeat(5000) } }),
    ).toBeNull();
    expect(parseSurfacePlatformRequest('composer.annotate', { value: ['x'] })).toBeNull();
    expect(
      parseSurfacePlatformRequest('surface.openPanel', { surface: 'details', input: { id: 't' } }),
    ).toEqual({
      capability: 'surface.openPanel',
      input: { surface: 'details', input: { id: 't' } },
    });
    expect(parseSurfacePlatformRequest('surface.openPanel', { surface: '', input: {} })).toBeNull();
    expect(parseSurfacePlatformRequest('surface.panel', {})).toEqual({
      capability: 'surface.panel',
      input: {},
    });
    expect(parseSurfacePlatformRequest('surface.report', { caption: 'sample' })).toEqual({
      capability: 'surface.report',
      input: { caption: 'sample' },
    });
    expect(parseSurfacePlatformRequest('surface.report', { caption: 'x'.repeat(25) })).toBeNull();
  });
});

it('位置只接受有界的界面自有状态，历史方向为闭集', () => {
  expect(parseSurfacePlatformRequest('navigation.location', { value: '{}' })).not.toBeNull();
  expect(
    parseSurfacePlatformRequest('navigation.location', { value: 'x'.repeat(16385) }),
  ).toBeNull();
  expect(
    parseSurfacePlatformRequest('navigation.location', { value: '{}', owner: 'other' }),
  ).toBeNull();
  expect(parseSurfacePlatformRequest('navigation.history', { direction: 'back' })).not.toBeNull();
  expect(parseSurfacePlatformRequest('navigation.history', { direction: 'outside' })).toBeNull();
});

it('编辑检查点只接受明确布尔状态与非负安全整数', () => {
  const input = { dirty: true, composing: false, pendingWrites: 1 };
  expect(parseSurfacePlatformRequest('surface.report', input)).toEqual({
    capability: 'surface.report',
    input,
  });
  expect(parseSurfacePlatformRequest('surface.report', { dirty: 'yes' })).toBeNull();
  expect(parseSurfacePlatformRequest('surface.report', { pendingWrites: -1 })).toBeNull();
});
