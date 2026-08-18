/**
 * 审计卡片要说清**哪些声明这台机器真的拦得住**。
 *
 * 点「启用」是一次授权，而授权的前提是知道那份声明有多少是真的。今天出网拦不住
 * （`confineEgress` 全仓只有接口没有实现），不说出来的话用户的同意建立在假前提上
 * ——那比没有声明更糟。
 *
 * 判据是结构标志，不断言文案。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { PluginPane } from '@/PluginPane.js';
import { auditViewOf } from '@/plugin-commands.js';

afterEach(() => {
  cleanup();
});

const WIRE_AUDIT = {
  manifest: {
    id: '@me/demo',
    name: '示例',
    capabilities: ['workspace-read', 'network'],
  },
  policy: { mode: 'read-only', network: true, subprocess: false, askUser: false },
  enforcement: { files: 'enforced', network: 'unenforceable' },
};

describe('审计卡片上的强制力', () => {
  it('解析得出这台机器拦得住什么', () => {
    const view = auditViewOf('@me/demo', WIRE_AUDIT);

    expect([view?.enforcement?.files, view?.enforcement?.network]).toEqual([
      'enforced',
      'unenforceable',
    ]);
  });

  it('点启用时摆出来——拦不住的那条尤其要摆', async () => {
    render(
      <PluginPane
        plugins={[{ id: '@me/demo', enabled: false }]}
        onAudit={async () => auditViewOf('@me/demo', WIRE_AUDIT)}
        onSetEnabled={() => undefined}
      />,
    );

    fireEvent.click(document.querySelector('[data-plugin-enable="@me/demo"]') as Element);

    await waitFor(() => {
      expect(document.querySelector('[data-plugin-enforcement]')).not.toBeNull();
    });
    expect(
      document.querySelector('[data-plugin-enforcement]')?.getAttribute('data-plugin-enforcement'),
    ).toBe('files:enforced,network:unenforceable');
  });

  it('老宿主不回这一段时照旧能审计——只是少一行', async () => {
    const view = auditViewOf('@me/demo', {
      manifest: WIRE_AUDIT.manifest,
      policy: WIRE_AUDIT.policy,
    });
    render(
      <PluginPane
        plugins={[{ id: '@me/demo', enabled: false }]}
        onAudit={async () => view}
        onSetEnabled={() => undefined}
      />,
    );

    fireEvent.click(document.querySelector('[data-plugin-enable="@me/demo"]') as Element);

    await waitFor(() => {
      expect(document.querySelector('[data-plugin-enable-confirm="@me/demo"]')).not.toBeNull();
    });
    expect(document.querySelector('[data-plugin-enforcement]')).toBeNull();
  });
});
