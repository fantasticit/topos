/**
 * 插件页上「未生效的命令」挂到哪张卡（design §23.6「归属」与验收映射）。
 *
 * 判据全部落在结构属性上：哪张卡（`data-catalog-plugin` / `data-capability-package` /
 * `data-catalog-orphan`）里出现了哪条 `data-command-rejected`。理由文本只断言它
 * **引用了谁、没有泄露谁**（数据），不断言措辞。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PluginsPane } from '@/app/composition/AppPanes.js';
import type { PluginCatalogRow } from '@/features/capabilities/data/index.js';
import type { RejectedSlashCommand } from '@/features/capabilities/model/index.js';
import type { CapabilityRow } from '@/platform/host/contracts/capability-listings.js';

afterEach(() => {
  cleanup();
});

function catalogRow(id: string, title: string): PluginCatalogRow {
  return {
    id,
    version: '1.0.0',
    digest: `sha256-${id}`,
    source: 'bundled',
    state: 'active',
    capability: { title, description: `${title}的说明。`, icon: null },
    surfaces: [],
  };
}

function capabilityRow(id: string, packageName: string, title: string): CapabilityRow {
  return { id, packageName, title, enabled: true, selfEnabled: true };
}

const NOTES = '@fixture/plugin-notes';
const SCHEDULE = '@fixture/plugin-schedule';
const MEMORY = '@fixture/plugin-recall';
const PIPELINE = '@fixture/plugin-pipeline';
const STRANGER = '@fixture/plugin-stranger';

/** 示例插件甲与示例插件乙只在目录组有卡；丙、丁只在能力组有卡。 */
const CATALOG = [catalogRow(NOTES, '示例插件甲'), catalogRow(SCHEDULE, '示例插件乙')];
const CAPABILITIES = [
  capabilityRow('recall', MEMORY, '示例插件丙'),
  capabilityRow('pipeline', PIPELINE, '示例插件丁'),
];

function rejection(
  pluginId: string,
  name: string,
  code: RejectedSlashCommand['code'],
  counterparts: readonly string[] = [],
): RejectedSlashCommand {
  return { pluginId, name, code, counterparts };
}

function renderPane(rejected: readonly RejectedSlashCommand[]) {
  render(
    <PluginsPane
      pluginCatalog={CATALOG}
      capabilities={CAPABILITIES}
      commandRejections={rejected}
      pluginCommandsRead="ok"
      onSetCapabilityEnabled={vi.fn()}
    />,
  );
}

function rejectedIn(selector: string): string[] {
  return [...document.querySelectorAll(`${selector} [data-command-rejected]`)].map(
    (one) => one.getAttribute('data-command-rejected') ?? '',
  );
}

describe('未生效的命令按提供方归属', () => {
  it('插件页直接呈现内容组，不重复显示单项页签', () => {
    renderPane([]);

    expect(document.querySelector('[role="tablist"]')).toBeNull();
    expect(document.querySelector('[data-plugin-page-content]')).not.toBeNull();
  });

  it('缺省态：读取成功且无被拒命令时，没有段落、没有组尾卡、没有错误提示', () => {
    renderPane([]);

    expect(document.querySelectorAll('[data-command-rejections]').length).toBe(0);
    expect(document.querySelector('[data-catalog-orphan]')).toBeNull();
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it('提供方在「可配置的插件」组有卡 → 挂进那张卡，且不在能力卡重复出现', () => {
    renderPane([rejection(NOTES, 'help', 'builtin-conflict')]);

    expect(rejectedIn(`[data-catalog-plugin="${NOTES}"]`)).toEqual(['help']);
    expect(rejectedIn('[data-capability-group]')).toEqual([]);
    expect(rejectedIn('[data-catalog-orphan]')).toEqual([]);
  });

  it('提供方只在「内置插件」组有卡 → 挂进那张能力卡', () => {
    renderPane([rejection(MEMORY, 'plan', 'reserved-conflict', [PIPELINE])]);

    expect(rejectedIn(`[data-capability-package="${MEMORY}"]`)).toEqual(['plan']);
    expect(rejectedIn('[data-plugin-catalog-group] [data-catalog-plugin]')).toEqual([]);
  });

  it('提供方哪一组都没有卡 → 落到组尾无主卡，理由里不出现插件 id', () => {
    renderPane([rejection(STRANGER, 'export', 'invalid')]);

    expect(rejectedIn('[data-catalog-orphan]')).toEqual(['export']);
    const text = document.querySelector('[data-catalog-orphan]')?.textContent ?? '';
    expect(text.includes(STRANGER)).toBe(false);
  });

  it('只有组尾卡时「可配置的插件」组也要出现', () => {
    render(
      <PluginsPane
        capabilities={CAPABILITIES}
        commandRejections={[rejection(STRANGER, 'export', 'invalid')]}
        pluginCommandsRead="ok"
      />,
    );

    expect(
      document.querySelector('[data-plugin-catalog-group] [data-catalog-orphan]'),
    ).not.toBeNull();
  });

  it('两插件撞名：两条记录分别落在两张卡，各自引用对方的显示名称、不出现插件 id', () => {
    renderPane([
      rejection(NOTES, 'summary', 'plugin-conflict', [SCHEDULE]),
      rejection(SCHEDULE, 'summary', 'plugin-conflict', [NOTES]),
    ]);

    const notes = document.querySelector(
      `[data-catalog-plugin="${NOTES}"] [data-command-rejected]`,
    );
    const schedule = document.querySelector(
      `[data-catalog-plugin="${SCHEDULE}"] [data-command-rejected]`,
    );
    expect(notes?.textContent?.includes('示例插件乙')).toBe(true);
    expect(schedule?.textContent?.includes('示例插件甲')).toBe(true);
    expect(notes?.textContent).not.toBe(schedule?.textContent);
    const page = document.querySelector('[data-view="plugins"]')?.textContent ?? '';
    expect(page.includes(NOTES) || page.includes(SCHEDULE)).toBe(false);
  });
});

describe('命令表读取失败', () => {
  it.each(['failed', 'stale'] as const)('%s 时页签正文顶部出现错误提示与「重试」', (read) => {
    render(
      <PluginsPane
        capabilities={CAPABILITIES}
        pluginCommandsRead={read}
        onRetryPluginCommands={vi.fn(async () => undefined)}
      />,
    );

    const alert = document.querySelector('[role="alert"][data-plugin-commands-error]');
    expect(alert?.getAttribute('data-plugin-commands-error')).toBe(
      read === 'stale' ? 'stale' : 'empty',
    );
    expect(alert?.querySelector('[data-plugin-commands-retry]')).not.toBeNull();
    // 错误提示排在两组之前，是正文里第一个可操作反馈。
    const body = document.querySelector('[data-plugin-page-content]');
    expect(body?.firstElementChild?.getAttribute('role')).toBe('alert');
  });

  it('pending 与 ok 时没有错误提示', () => {
    render(<PluginsPane capabilities={CAPABILITIES} pluginCommandsRead="pending" />);

    expect(document.querySelector('[data-plugin-commands-error]')).toBeNull();
  });
});
