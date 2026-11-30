// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BasicProfileFields } from '@/surface/BasicProfileFields.js';
import { CreateDialog } from '@/surface/CreateDialog.js';
import { ProfileView } from '@/surface/ProfileView.js';
import { createPort } from '@/surface/port.js';
import type { Companion } from '@/types.js';
import styles from '@/surface/basic-profile-fields.module.css';

afterEach(cleanup);
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('ResizeObserver', ResizeObserverStub);
const computed = window.getComputedStyle.bind(window);
window.getComputedStyle = (element) => computed(element);
Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  value: () => ({
    matches: false,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  }),
});

it('头像与字段各自分组，标签包含输入控件，编辑与输入法事件正确转发', () => {
  const onName = vi.fn();
  const onInstructions = vi.fn();
  const start = vi.fn();
  const end = vi.fn();
  const view = render(
    <BasicProfileFields
      name="测试名称"
      instructions="初始指令"
      avatar={undefined}
      autoFocus
      onName={onName}
      onInstructions={onInstructions}
      onAvatar={vi.fn()}
      onCompositionStart={start}
      onCompositionEnd={end}
    />,
  );
  const root = view.container.querySelector('[data-basic-profile-fields]')!;
  expect(root.classList.contains(styles.fields!)).toBe(true);
  expect(root.firstElementChild?.classList.contains(styles.avatar!)).toBe(true);
  const labels = Array.from(root.querySelectorAll('label'));
  expect(labels).toHaveLength(2);
  expect(labels.every((label) => label.classList.contains(styles.field!))).toBe(true);
  const name = screen.getByRole('textbox', { name: '伙伴名称' });
  const instructions = screen.getByRole('textbox', { name: '人设与指令' });
  expect(labels[0]!.contains(name)).toBe(true);
  expect(labels[1]!.contains(instructions)).toBe(true);
  expect(document.activeElement).toBe(name);
  fireEvent.change(name, { target: { value: '更新名称' } });
  expect(onName).toHaveBeenCalledWith('更新名称');
  expect(onInstructions).not.toHaveBeenCalled();
  fireEvent.compositionStart(instructions);
  fireEvent.change(instructions, { target: { value: '更新指令' } });
  fireEvent.compositionEnd(instructions);
  expect(start).toHaveBeenCalledOnce();
  expect(end).toHaveBeenCalledOnce();
  expect(onInstructions).toHaveBeenCalledWith('更新指令');
});

const companion: Companion = {
  id: 'actor-one',
  name: '核对助理',
  revision: 1,
  workspaceId: 'workspace-one',
  followed: true,
  canonicalSessionId: 'session-one',
  conversationId: 'conversation-one',
  status: 'active',
  definition: {
    schemaVersion: 1,
    definitionId: 'role-one',
    hash: 'snapshot-one',
    persona: {
      name: '核对助理',
      description: '测试定义',
      body: '核对处理结果',
      tools: [],
      source: 'fixture',
    },
  },
};
it('新建与资料编辑真实入口使用同一字段容器，不引入初始写入', async () => {
  const call = vi.fn(async (method: string) => ({ method }));
  const callControl = vi.fn(async () => []);
  const port = createPort(
    { call, callControl, onLocation: () => () => undefined },
    'workspace-one',
  );
  const created = render(
    <CreateDialog port={port} onClose={vi.fn()} onCreated={vi.fn(async () => undefined)} />,
  );
  const name = await screen.findByRole('textbox', { name: '伙伴名称' });
  const root = name.closest('[data-basic-profile-fields]')!;
  expect(root.classList.contains(styles.fields!)).toBe(true);
  expect(root.querySelectorAll('label')).toHaveLength(1);
  created.unmount();
  const edited = render(
    <ProfileView
      port={port}
      companion={companion}
      view="profile"
      navigate={vi.fn()}
      refreshed={vi.fn(async () => undefined)}
    />,
  );
  const editRoot = edited.container.querySelector('[data-basic-profile-fields]')!;
  expect(editRoot.className).toBe(root.className);
  expect(editRoot.querySelectorAll('label')).toHaveLength(2);
  expect(callControl).not.toHaveBeenCalled();
  expect(call.mock.calls.every(([method]) => method === 'surface.report')).toBe(true);
});

it('父级重绘不推迟已编辑资料的保存，持久化后才清除脏状态', async () => {
  vi.useFakeTimers();
  try {
    const callControl = vi.fn(async (method: string) => {
      if (method === 'companions.update') {
        return { ...companion, revision: companion.revision + 1 };
      }
      return [];
    });
    const port = createPort({ call: vi.fn(async () => null), callControl }, 'workspace-one');
    const props = { port, companion, view: 'profile', navigate: vi.fn() };
    const view = render(<ProfileView {...props} refreshed={async () => undefined} />);
    fireEvent.change(screen.getByRole('textbox', { name: '伙伴名称' }), {
      target: { value: '更新后的伙伴' },
    });
    expect(port.editingState().dirty).toBe(true);
    for (let index = 0; index < 2; index += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      view.rerender(<ProfileView {...props} refreshed={async () => undefined} />);
    }
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(
      callControl.mock.calls.filter(([method]) => method === 'companions.update'),
    ).toHaveLength(1);
    expect(port.editingState()).toMatchObject({ dirty: false, pendingWrites: 0 });
  } finally {
    cleanup();
    vi.useRealTimers();
  }
});

it('能力缺省继承目录状态，编辑写入独立工具子集且全局关闭项保持禁用', async () => {
  vi.useFakeTimers();
  try {
    const callControl = vi.fn(async (method: string) => {
      if (method === 'companions.tools') {
        return [
          { id: 'Read', name: 'Read', available: true, toolNames: ['Read'] },
          { id: 'Bash', name: 'Bash', available: false, toolNames: ['Bash'] },
          { id: 'extension', name: '扩展能力', available: true, toolNames: ['extension.action'] },
        ];
      }
      return method === 'companions.update' ? { ...companion, revision: 2 } : [];
    });
    const port = createPort({ call: vi.fn(async () => null), callControl }, 'workspace-one');
    await act(async () => {
      render(
        <ProfileView
          port={port}
          companion={companion}
          view="capabilities"
          navigate={vi.fn()}
          refreshed={async () => {}}
        />,
      );
    });
    const switches = screen.getAllByRole('switch');
    expect(switches).toHaveLength(3);
    expect(switches.map((one) => one.getAttribute('aria-checked'))).toEqual([
      'true',
      'false',
      'true',
    ]);
    expect(switches.map((one) => (one as HTMLButtonElement).disabled)).toEqual([
      false,
      true,
      false,
    ]);
    fireEvent.click(switches[0]!);
    expect(port.editingState().dirty).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(callControl).toHaveBeenCalledWith(
      'companions.update',
      expect.objectContaining({
        tools: ['extension.action'],
      }),
    );
    expect(port.editingState()).toMatchObject({ dirty: false, pendingWrites: 0 });
  } finally {
    cleanup();
    vi.useRealTimers();
  }
});
