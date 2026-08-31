import { describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import * as ReactDom from 'react-dom';
import * as ReactClient from 'react-dom/client';
import * as Antd from 'antd';
import { requireSharedUiModule } from '@topos/ui-extension/shared-runtime';
import { disposePluginSurface, loadPluginSurfaces } from '@/plugin-surface.js';

describe('动态插件的共享界面依赖', () => {
  it('插件求值前已提供宿主同一份公共库，多个插件不复制运行库', async () => {
    const owners = ['fixture-shared-first', 'fixture-shared-second'];
    const loaded: unknown[][] = [];
    try {
      const outcomes = await loadPluginSurfaces({
        plugins: owners.map((id) => ({ id, state: 'trusted', loaded: true })),
        probe: async () => 200,
        loadStyle: async () => vi.fn(),
        importModule: async () => {
          loaded.push([
            requireSharedUiModule('react', React.version, ['useState']).useState,
            requireSharedUiModule('react-dom/client', ReactDom.version, ['createRoot']).createRoot,
            requireSharedUiModule('antd', Antd.version, ['Button']).Button,
          ]);
          return { activateUi: () => undefined };
        },
      });
      expect(outcomes).toEqual(
        owners.map((pluginId) => ({ pluginId, loaded: true, absent: false })),
      );
      expect(loaded).toEqual(
        owners.map(() => [React.useState, ReactClient.createRoot, Antd.Button]),
      );
    } finally {
      owners.forEach(disposePluginSurface);
    }
  });

  it('版本不兼容只拒绝该插件，后续插件仍使用共享实例完成激活', async () => {
    const owners = ['fixture-incompatible', 'fixture-compatible'];
    try {
      const outcomes = await loadPluginSurfaces({
        plugins: owners.map((id) => ({ id, state: 'trusted', loaded: true })),
        probe: async () => 200,
        importModule: async (url) => {
          const version = url.includes(owners[0]!) ? '0.0.0' : React.version;
          requireSharedUiModule('react', version, ['useState']);
          return { activateUi: () => undefined };
        },
      });
      expect(
        outcomes.map(({ pluginId, loaded, absent }) => ({ pluginId, loaded, absent })),
      ).toEqual([
        { pluginId: owners[0], loaded: false, absent: false },
        { pluginId: owners[1], loaded: true, absent: false },
      ]);
      expect(outcomes[0]?.reason).toContain('0.0.0');
      expect(outcomes[0]?.reason).toContain(React.version);
    } finally {
      owners.forEach(disposePluginSurface);
    }
  });
});
