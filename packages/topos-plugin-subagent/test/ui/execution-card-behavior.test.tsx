import { cleanup, fireEvent, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExecutionCard } from '@/ui/ExecutionCard';
import type { ExecutionView } from '@/ui/projection';
import type { UiServices } from '@topos/ui-extension';
afterEach(cleanup);
type GuiRow = Omit<ExecutionView, 'preview'> & { preview?: string | undefined };
function ProcessCard(props: { row: GuiRow; services?: UiServices }) {
  return (
    <ExecutionCard
      row={{ ...props.row, preview: props.row.preview ?? '' }}
      services={props.services ?? {}}
    />
  );
}
const subagentRow: GuiRow = {
  id: 'subagent-child',
  workId: 'child',
  frozen: false,
  name: 'researcher',
  preview: 'inspect',
  status: 'running',
};
const roomyRow: GuiRow = { ...subagentRow, preview: '第一行\n第二行' };
describe('插件执行卡', () => {
  it('过程区按 kind 分卡，子代理摆预制专家的中文名', () => {
    render(<ProcessCard row={subagentRow} />);
    expect(document.querySelector('[data-row="subagent"]')?.getAttribute('data-status')).toBe(
      'running',
    );
    const title = document.querySelector('[data-process-title]');
    expect(title?.getAttribute('data-process-title')).toBe('课题研究员');
  });
  it('用户自己写的专家原样显示标识——硬造中文名比露出标识更糟', () => {
    render(<ProcessCard row={{ ...subagentRow, name: 'sre-oncall' }} />);
    const title = document.querySelector('[data-process-title]');
    expect(title?.getAttribute('data-process-title')).toBe('sre-oncall');
  });
  it('缺专家名时标题回退到 preview，不把唯一正文藏进空 details', () => {
    render(<ProcessCard row={{ ...subagentRow, name: undefined }} />);
    const title = document.querySelector('[data-process-title]');
    expect(title?.getAttribute('data-process-title')).toBe('inspect');
    expect(document.querySelector('details')).toBeNull();
  });
  it('专家名和 preview 都缺时标题退到类别词，绝不摆行标识', () => {
    render(
      <ProcessCard
        row={{ ...subagentRow, name: undefined, preview: undefined, id: 'subagent-child' }}
      />,
    );
    const title = document
      .querySelector('[data-process-title]')
      ?.getAttribute('data-process-title');

    expect(title).toBe('子代理');
    expect(title?.includes('subagent-child')).toBe(false);
    // 标题已经是那个词了，标签就不再说第二遍。
    expect(document.querySelector('[data-process-tag]')).toBeNull();
  });
  it('interrupted 与 failed 分值', () => {
    const { unmount } = render(<ProcessCard row={{ ...subagentRow, status: 'interrupted' }} />);
    expect(document.querySelector('[data-row="subagent"]')?.getAttribute('data-status')).toBe(
      'interrupted',
    );
    unmount();
    render(<ProcessCard row={{ ...subagentRow, status: 'failed' }} />);
    expect(document.querySelector('[data-row="subagent"]')?.getAttribute('data-status')).toBe(
      'failed',
    );
  });
  it('有 locator 才渲染打开资料库入口', () => {
    const onOpenLibrary = vi.fn();
    render(
      <ProcessCard
        row={{ ...subagentRow, locator: 'sha256:9f2b' }}
        services={{
          navigation: {
            openReference: onOpenLibrary,
            openRoute: () => undefined,
            openSettings: () => undefined,
            compose: () => undefined,
          },
        }}
      />,
    );
    const open = document.querySelector('[data-open-library]');
    expect(open).not.toBeNull();
    expect(document.querySelector('[data-row="subagent"]')?.getAttribute('data-locator')).toBe(
      'sha256:9f2b',
    );
    fireEvent.click(open as HTMLElement);
    expect(onOpenLibrary).toHaveBeenCalledWith('file', { id: 'sha256:9f2b', label: 'inspect' });
  });
  it('没有 locator 不装成可点', () => {
    render(<ProcessCard row={subagentRow} services={{}} />);
    expect(document.querySelector('[data-open-library]')).toBeNull();
    expect(
      document.querySelector('[data-row="subagent"]')?.getAttribute('data-locator'),
    ).toBeNull();
  });
  it('子卡带 data-parent，不解析 id', () => {
    render(<ProcessCard row={{ ...subagentRow, parentId: 'root' }} />);
    expect(document.querySelector('[data-row="subagent"]')?.getAttribute('data-parent')).toBe(
      'root',
    );
  });
});
describe('过程卡片可折叠', () => {
  it('运行中的默认展开，点头部就收起', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(<ProcessCard row={roomyRow} />);
    expect(document.querySelector('[data-process-content]')).not.toBeNull();
    await user.click(document.querySelector('[data-process-toggle]') as HTMLElement);
    expect(document.querySelector('[data-process-content]')).toBeNull();
  });

  it('已完成的默认收起，点头部才展开', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(<ProcessCard row={{ ...roomyRow, status: 'completed', frozen: true }} />);
    expect(document.querySelector('[data-process-content]')).toBeNull();
    await user.click(document.querySelector('[data-process-toggle]') as HTMLElement);
    expect(document.querySelector('[data-process-content]')).not.toBeNull();
  });

  it('折叠状态各卡片各管各的，不是一个全局开关', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(
      <>
        <ProcessCard row={{ ...roomyRow, id: 'subagent-a', parentId: 'a' }} />
        <ProcessCard row={{ ...roomyRow, id: 'subagent-b', parentId: 'b' }} />
      </>,
    );
    const first = document.querySelector('[data-parent="a"]');
    const second = document.querySelector('[data-parent="b"]');
    await user.click(first?.querySelector('[data-process-toggle]') as HTMLElement);
    expect(first?.querySelector('[data-process-content]')).toBeNull();
    expect(second?.querySelector('[data-process-content]')).not.toBeNull();
  });
});
