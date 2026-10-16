// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { type McpServerRow } from '@/surface/model/mcp-types.js';
import { McpEditor, emptyMcpEditor, mcpEditorOf } from '@/surface/ui/McpEditor.js';
import { McpServerCard } from '@/surface/ui/McpServerCard.js';
import { McpServerDetail } from '@/surface/ui/McpServerDetail.js';

afterEach(cleanup);

const stdio: McpServerRow = {
  id: 'local',
  name: '本地服务',
  enabled: true,
  toolApproval: 'ask',
  transport: 'stdio',
  command: 'node',
};

function renderEditor(row: McpServerRow | undefined) {
  const onSave = vi.fn(async (_draft: Record<string, unknown>) => undefined);
  render(
    <McpEditor
      state={
        row === undefined
          ? { ...emptyMcpEditor(), id: 'local', name: '本地服务', command: 'node' }
          : mcpEditorOf(row)
      }
      onClose={() => undefined}
      onSave={onSave}
    />,
  );
  return onSave;
}

async function saveAndDraft(
  user: ReturnType<typeof userEvent.setup>,
  onSave: ReturnType<typeof vi.fn>,
): Promise<Record<string, unknown>> {
  await user.click(document.querySelector('[data-mcp-editor-save="true"]')!);
  await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
  return onSave.mock.calls[0]?.[0] as Record<string, unknown>;
}

async function pickLoading(user: ReturnType<typeof userEvent.setup>, value: string) {
  await user.click(document.querySelector('[data-mcp-field="tool-loading"] [role="combobox"]')!);
  const option = await waitFor(() => {
    const found = [...document.querySelectorAll('.ant-select-item-option')].find(
      (item) => item.querySelector(`[data-mcp-tool-loading-option="${value}"]`) !== null,
    );
    if (found === undefined) {
      throw new Error('下拉尚未展开');
    }
    return found;
  });
  await user.click(option);
}

function helpValue(): string | null | undefined {
  return document
    .querySelector('[data-mcp-tool-loading-help]')
    ?.getAttribute('data-mcp-tool-loading-help');
}

function advancedOpen(): boolean {
  return (document.querySelector('[data-mcp-editor-advanced]') as HTMLDetailsElement).open;
}

describe('MCP 编辑器「工具加载」一格', () => {
  it('新建服务按按需加载呈现、高级选项收起，保存草稿不带这一格', async () => {
    const user = userEvent.setup();
    const onSave = renderEditor(undefined);

    expect(helpValue()).toBe('deferred');
    expect(advancedOpen()).toBe(false);
    expect(await saveAndDraft(user, onSave)).not.toHaveProperty('toolLoading');
  });

  it('旧配置从未写过这一格：按按需呈现，未改动保存时不写入任何值', async () => {
    const user = userEvent.setup();
    const onSave = renderEditor(stdio);

    expect(helpValue()).toBe('deferred');
    expect(await saveAndDraft(user, onSave)).not.toHaveProperty('toolLoading');
  });

  it('已存全部加载：高级选项展开，未改动保存时原值透传', async () => {
    const user = userEvent.setup();
    const onSave = renderEditor({ ...stdio, toolLoading: 'eager' });

    expect(helpValue()).toBe('eager');
    expect(advancedOpen()).toBe(true);
    expect(await saveAndDraft(user, onSave)).toMatchObject({ toolLoading: 'eager' });
  });

  it('任一超时有值时高级选项同样展开', () => {
    renderEditor({ ...stdio, callTimeoutMs: 30000 });
    expect(advancedOpen()).toBe(true);
  });

  it('改选全部加载后说明随之切换，保存草稿带所选值', async () => {
    const user = userEvent.setup();
    const onSave = renderEditor(stdio);

    await pickLoading(user, 'eager');

    expect(helpValue()).toBe('eager');
    expect(await saveAndDraft(user, onSave)).toMatchObject({ toolLoading: 'eager' });
  });

  it('改回缺省并保存、父组件换进新状态后，高级选项不自行收起', async () => {
    const user = userEvent.setup();
    const eager = { ...stdio, toolLoading: 'eager' as const };
    let saved: McpServerRow = eager;
    const onSave = vi.fn(async (draft: Record<string, unknown>) => {
      saved = { ...eager, toolLoading: draft.toolLoading as 'eager' | 'deferred' };
    });
    const view = render(
      <McpEditor state={mcpEditorOf(eager)} onClose={() => undefined} onSave={onSave} />,
    );
    expect(advancedOpen()).toBe(true);

    await pickLoading(user, 'deferred');
    await user.click(document.querySelector('[data-mcp-editor-save="true"]')!);
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    view.rerender(
      <McpEditor state={mcpEditorOf(saved)} onClose={() => undefined} onSave={onSave} />,
    );

    expect(advancedOpen()).toBe(true);
  });

  it('说明经 aria-describedby 关联到下拉，不进标签', () => {
    renderEditor(stdio);
    const help = document.querySelector('[data-mcp-tool-loading-help]')!;
    const combobox = document.querySelector('[data-mcp-field="tool-loading"] [role="combobox"]')!;

    expect(help.closest('label')).toBeNull();
    expect(help.id).not.toBe('');
    expect(combobox.getAttribute('aria-describedby')?.split(' ')).toContain(help.id);
  });

  it('从全部加载改回按需加载，保存草稿显式带按需', async () => {
    const user = userEvent.setup();
    const onSave = renderEditor({ ...stdio, toolLoading: 'eager' });

    await pickLoading(user, 'deferred');

    expect(await saveAndDraft(user, onSave)).toMatchObject({ toolLoading: 'deferred' });
  });
});

function renderCard(row: McpServerRow) {
  render(
    <McpServerCard
      server={row}
      onView={() => undefined}
      onOpenTools={() => undefined}
      onEdit={() => undefined}
      onEnabled={async () => undefined}
      onActivate={async () => ({ ok: true, servers: [], diagnostics: [], tools: [] })}
      onTest={async () => ({ ok: true, servers: [], diagnostics: [], tools: [] })}
      onRemove={async () => undefined}
    />,
  );
}

describe('MCP 服务卡片「工具加载」', () => {
  it.each([
    ['未写过', stdio],
    ['显式按需', { ...stdio, toolLoading: 'deferred' as const }],
  ])('%s：事实行不摆这一格', (_label, row) => {
    renderCard(row);
    expect(document.querySelector('[data-mcp-card-tool-loading]')).toBeNull();
  });

  it('全部加载：事实行多出这一格', () => {
    renderCard({ ...stdio, toolLoading: 'eager' });
    const fact = document.querySelector('[data-mcp-card-tool-loading]');
    expect(fact?.closest('[data-mcp-facts]')).not.toBeNull();
  });
});

describe('MCP 服务详情「工具加载」', () => {
  it.each([
    [stdio, 'deferred'],
    [{ ...stdio, toolLoading: 'eager' as const }, 'eager'],
  ])('两种取值都写出有效值', (row, expected) => {
    render(
      <McpServerDetail
        server={row}
        onBack={() => undefined}
        onEdit={() => undefined}
        onTest={async () => undefined}
        onOpenTools={() => undefined}
      />,
    );
    expect(
      document
        .querySelector('[data-mcp-detail-tool-loading]')
        ?.getAttribute('data-mcp-detail-tool-loading'),
    ).toBe(expected);
  });
});
