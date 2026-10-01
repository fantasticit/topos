import { describe, expect, it } from 'vitest';

import { parseSurfacePlatformRequest, SURFACE_PLATFORM_CAPABILITIES } from '@/index.js';

describe('插件界面平台能力契约', () => {
  it('能力名是闭合词表，并解析各自的严格参数', () => {
    expect(SURFACE_PLATFORM_CAPABILITIES).toEqual([
      'workspace.current',
      'workspace.list',
      'workspace.select',
      'composer.insertText',
      'catalog.read',
      'preference.read',
      'preference.write',
      'navigation.targets',
      'navigation.open',
      'appearance.tokens',
      'appearance.installThemePack',
      'appearance.applyTheme',
      'control.call',
    ]);
    expect(parseSurfacePlatformRequest('workspace.current', {})).toEqual({
      capability: 'workspace.current',
      input: {},
    });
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
      parseSurfacePlatformRequest('preference.write', {
        key: 'keepAwake',
        value: true,
      }),
    ).toEqual({
      capability: 'preference.write',
      input: { key: 'keepAwake', value: true },
    });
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
  });

  it('拒绝未知能力、空字段、数组参数与多余字段', () => {
    expect(parseSurfacePlatformRequest('app.compose', { text: '内容' })).toBeNull();
    expect(parseSurfacePlatformRequest('composer.insertText', { text: '' })).toBeNull();
    expect(parseSurfacePlatformRequest('workspace.current', { extra: true })).toBeNull();
    expect(
      parseSurfacePlatformRequest('control.call', { method: 'fixture.read', params: [] }),
    ).toBeNull();
    expect(parseSurfacePlatformRequest('catalog.read', { kind: 'private-store' })).toBeNull();
    expect(
      parseSurfacePlatformRequest('preference.write', { key: 'unknown', value: true }),
    ).toBeNull();
    expect(parseSurfacePlatformRequest('appearance.tokens', { extra: true })).toBeNull();
    expect(parseSurfacePlatformRequest('appearance.installThemePack', { pack: [] })).toBeNull();
    expect(parseSurfacePlatformRequest('appearance.applyTheme', { appearance: null })).toBeNull();
  });
});
