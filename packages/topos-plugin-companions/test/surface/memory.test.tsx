// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryView } from '@/surface/MemoryView.js';
import { createPort } from '@/surface/port.js';

afterEach(cleanup);
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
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
HTMLDialogElement.prototype.showModal = function () {
  this.setAttribute('open', '');
};
HTMLDialogElement.prototype.close = function () {
  this.removeAttribute('open');
};

function fixture(initial = [{ id: 'one', text: '原始记录', revision: 7 }]) {
  let records = initial;
  let failure = false;
  let refreshFailure = false;
  let background = '';
  let pause: Promise<unknown> | undefined;
  const control = vi.fn(async (method: string, params: Record<string, unknown>) => {
    if (method.endsWith('.list')) {
      if (refreshFailure) {
        throw new Error('读取失败');
      }
      return records;
    }
    if (method.endsWith('.get')) {
      return { text: background };
    }
    if (pause) {
      await pause;
    }
    if (failure) {
      throw new Error('写入失败');
    }
    if (method.endsWith('background.update')) {
      background = String(params.text);
      return {};
    }
    if (method.endsWith('.update')) {
      records = records.map((r) =>
        r.id === params.id ? { ...r, text: String(params.text), revision: r.revision + 1 } : r,
      );
    }
    if (method.endsWith('.create')) {
      records = [...records, { id: 'new', text: String(params.text), revision: 1 }];
      return records.at(-1);
    }
    if (method.endsWith('.remove')) {
      records = records.filter((r) => r.id !== params.id);
      return { removed: true };
    }
    return {};
  });
  const port = createPort({ call: vi.fn(async () => null), callControl: control }, 'w1');
  const view = render(<MemoryView port={port} companionId="actor-one" />);
  return {
    ...view,
    control,
    port,
    fail: (value: boolean) => {
      failure = value;
    },
    failRefresh: (value: boolean) => {
      refreshFailure = value;
    },
    pause: (value: Promise<unknown>) => {
      pause = value;
    },
    replace: (value: typeof records) => {
      records = value;
    },
  };
}
function action(name: string, root: ParentNode = document) {
  const node = root.querySelector<HTMLButtonElement>(`[data-memory-action="${name}"]`);
  if (!node) {
    throw new Error(`缺少动作 ${name}`);
  }
  return node;
}
async function ready() {
  await screen.findByRole('list');
}
function content() {
  return document.querySelector<HTMLTextAreaElement>('[data-memory-input]')!;
}
const writes = (f: ReturnType<typeof fixture>) =>
  f.control.mock.calls.filter(([method]) => !method.endsWith('.list') && !method.endsWith('.get'));

it('阅读态没有条目编辑框；修改只在显式保存后写入，并携带范围和修订号', async () => {
  const f = fixture();
  await ready();
  expect(content()).toBeNull();
  fireEvent.click(action('edit'));
  fireEvent.change(content(), { target: { value: '修改后的记录' } });
  fireEvent.blur(content());
  expect(writes(f)).toHaveLength(0);
  expect(f.port.editingState().dirty).toBe(true);
  fireEvent.click(action('save'));
  await waitFor(() => expect(content()).toBeNull());
  expect(writes(f)).toEqual([
    [
      'companions.memory.update',
      expect.objectContaining({
        id: 'one',
        companionId: 'actor-one',
        workspaceId: 'w1',
        expectedRevision: 7,
        text: '修改后的记录',
      }),
    ],
  ]);
  expect(f.port.editingState().dirty).toBe(false);
  expect(document.activeElement).toBe(action('edit'));
});

it('取消和 Esc 放弃修改，再进入恢复已保存内容；空白禁止保存', async () => {
  const f = fixture();
  await ready();
  fireEvent.click(action('edit'));
  fireEvent.change(content(), { target: { value: '  \n ' } });
  expect(action('save').disabled).toBe(true);
  fireEvent.click(action('cancel'));
  expect(document.activeElement).toBe(action('edit'));
  fireEvent.click(action('edit'));
  expect(content().value).toBe('原始记录');
  fireEvent.change(content(), { target: { value: '丢弃' } });
  fireEvent.keyDown(content(), { key: 'Escape' });
  expect(content()).toBeNull();
  expect(writes(f)).toHaveLength(0);
});

it('空态仍可新增，取消不写入，失焦不新增，显式保存后清草稿', async () => {
  const f = fixture([]);
  await ready();
  expect(document.querySelector('[data-memory-empty]')).not.toBeNull();
  fireEvent.click(action('add'));
  expect(action('save').disabled).toBe(true);
  fireEvent.change(content(), { target: { value: '新记录' } });
  fireEvent.blur(content());
  expect(writes(f)).toHaveLength(0);
  fireEvent.click(action('cancel'));
  fireEvent.click(action('add'));
  expect(content().value).toBe('');
  fireEvent.change(content(), { target: { value: '新记录' } });
  fireEvent.click(action('save'));
  await waitFor(() => expect(content()).toBeNull());
  expect(writes(f)[0]).toEqual([
    'companions.memory.create',
    expect.objectContaining({ text: '新记录', companionId: 'actor-one' }),
  ]);
  expect(document.activeElement).toBe(action('add'));
  expect(document.querySelectorAll('[data-memory-record]')).toHaveLength(1);
});

it('删除必须确认；取消和 Esc 不写入并回到入口', async () => {
  const f = fixture();
  await ready();
  fireEvent.click(action('delete'));
  expect(await screen.findByRole('dialog')).toBeDefined();
  expect(document.activeElement).toBe(action('cancel-delete'));
  expect(writes(f)).toHaveLength(0);
  fireEvent.click(action('cancel-delete'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(action('delete'));
  fireEvent.click(action('delete'));
  fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(writes(f)).toHaveLength(0);
  fireEvent.click(action('delete'));
  fireEvent.click(action('confirm-delete'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(writes(f)).toEqual([
    ['companions.memory.remove', expect.objectContaining({ id: 'one', expectedRevision: 7 })],
  ]);
  expect(document.activeElement).toBe(action('add'));
});

it('保存失败保留输入；先读取快照，草稿不被覆盖，再带最新修订重试', async () => {
  const f = fixture();
  await ready();
  f.fail(true);
  fireEvent.click(action('edit'));
  fireEvent.change(content(), { target: { value: '保留草稿' } });
  fireEvent.click(action('save'));
  await screen.findByRole('alert');
  expect(content().value).toBe('保留草稿');
  expect(action('save').disabled).toBe(true);
  f.replace([{ id: 'one', text: '其他来源的新值', revision: 8 }]);
  f.fail(false);
  fireEvent.click(action('reload'));
  await waitFor(() => expect(action('save').disabled).toBe(false));
  expect(content().value).toBe('保留草稿');
  expect(document.querySelector('[data-memory-latest]')).not.toBeNull();
  fireEvent.click(action('save'));
  await waitFor(() => expect(content()).toBeNull());
  expect(writes(f)[1]?.[1]).toMatchObject({ expectedRevision: 8, text: '保留草稿' });
});

it('删除失败保留确认，读取失败不关闭，重新读取后才能重试', async () => {
  const f = fixture();
  await ready();
  f.fail(true);
  fireEvent.click(action('delete'));
  fireEvent.click(action('confirm-delete'));
  await screen.findByRole('alert');
  expect(screen.getByRole('dialog')).toBeDefined();
  expect(action('confirm-delete').disabled).toBe(true);
  f.failRefresh(true);
  fireEvent.click(action('reload'));
  await waitFor(() => expect(action('reload').disabled).toBe(false));
  expect(screen.getByRole('dialog')).toBeDefined();
  f.failRefresh(false);
  f.fail(false);
  fireEvent.click(action('reload'));
  await waitFor(() => expect(action('confirm-delete').disabled).toBe(false));
  fireEvent.click(action('confirm-delete'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(writes(f)).toHaveLength(2);
});

it('写成功但刷新失败不乐观移除；重新读取发现已删除后关闭确认', async () => {
  const f = fixture();
  await ready();
  f.failRefresh(true);
  fireEvent.click(action('delete'));
  fireEvent.click(action('confirm-delete'));
  await screen.findByRole('alert');
  expect(document.querySelectorAll('[data-memory-record]')).toHaveLength(1);
  f.failRefresh(false);
  fireEvent.click(action('reload'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(writes(f)).toHaveLength(1);
});

it('进行中的写入锁定重复动作与背景写入，并报告 pendingWrites', async () => {
  const f = fixture();
  await ready();
  let release!: () => void;
  f.pause(
    new Promise<void>((resolve) => {
      release = resolve;
    }),
  );
  fireEvent.click(action('edit'));
  fireEvent.change(content(), { target: { value: '修改' } });
  fireEvent.click(action('save'));
  fireEvent.click(action('save'));
  expect(action('save').disabled).toBe(true);
  expect(action('cancel').disabled).toBe(true);
  expect(f.port.editingState().pendingWrites).toBe(1);
  expect(writes(f)).toHaveLength(1);
  await act(async () => {
    release();
  });
  await waitFor(() => expect(content()).toBeNull());
});

it('已有编辑器时其他入口不能丢弃当前草稿，组合输入上报并阻止 Esc 取消', async () => {
  fixture([
    { id: 'one', text: '一', revision: 1 },
    { id: 'two', text: '二', revision: 1 },
  ]);
  await ready();
  fireEvent.click(action('edit'));
  fireEvent.change(content(), { target: { value: '草稿' } });
  fireEvent.click(action('add'));
  expect(content().value).toBe('草稿');
  expect(document.activeElement).toBe(content());
  fireEvent.compositionStart(content());
  fireEvent.keyDown(content(), { key: 'Escape' });
  expect(content()).not.toBeNull();
  fireEvent.compositionEnd(content());
  fireEvent.keyDown(content(), { key: 'Escape' });
  expect(content()).toBeNull();
});

it('初次读取期间没有空态与派生数量，能力失败与空集合区分', async () => {
  let reject!: (reason: Error) => void;
  const port = createPort(
    {
      call: vi.fn(async () => null),
      callControl: () =>
        new Promise((_resolve, fail) => {
          reject = fail;
        }),
    },
    'w1',
  );
  render(<MemoryView port={port} companionId="actor-one" />);
  expect(document.querySelector('[data-memory-empty]')).toBeNull();
  expect(document.querySelector('[data-memory-count]')).toBeNull();
  await act(async () => {
    reject(new Error('不可用'));
  });
  expect(screen.queryByRole('list')).toBeNull();
  expect(screen.getByRole('status')).toBeDefined();
});

it('新增失败仍可恢复草稿，取消后清除 dirty；成功但刷新失败时重读不重复新增', async () => {
  const f = fixture([]);
  await ready();
  fireEvent.click(action('add'));
  fireEvent.change(content(), { target: { value: '新增草稿' } });
  f.fail(true);
  fireEvent.click(action('save'));
  await screen.findByRole('alert');
  expect(content().value).toBe('新增草稿');
  expect(f.port.editingState().dirty).toBe(true);
  fireEvent.click(action('cancel'));
  expect(f.port.editingState().dirty).toBe(false);
  fireEvent.click(action('add'));
  fireEvent.change(content(), { target: { value: '实际新增' } });
  f.fail(false);
  f.failRefresh(true);
  fireEvent.click(action('save'));
  await screen.findByRole('alert');
  expect(content().value).toBe('实际新增');
  f.failRefresh(false);
  fireEvent.click(action('reload'));
  await waitFor(() => expect(content()).toBeNull());
  expect(document.querySelectorAll('[data-memory-record]')).toHaveLength(1);
  expect(writes(f)).toHaveLength(2);
});

it('重新读取发现编辑记录已消失时保留草稿并停止写入，不自动变为新增', async () => {
  const f = fixture();
  await ready();
  fireEvent.click(action('edit'));
  fireEvent.change(content(), { target: { value: '未丢失草稿' } });
  f.fail(true);
  fireEvent.click(action('save'));
  await screen.findByRole('alert');
  f.replace([]);
  f.fail(false);
  fireEvent.click(action('reload'));
  await waitFor(() => expect(action('reload').disabled).toBe(false));
  expect(content().value).toBe('未丢失草稿');
  expect(action('save').disabled).toBe(true);
  fireEvent.click(action('save'));
  expect(writes(f)).toHaveLength(1);
  fireEvent.click(action('cancel'));
  expect(document.activeElement).toBe(action('add'));
});

it.each([0, 1, 2])('删除第 %i 条后焦点依次选择下一条或上一条', async (index) => {
  const f = fixture(
    Array.from({ length: 3 }, (_, i) => ({ id: String(i), text: `记录${i}`, revision: i + 1 })),
  );
  await ready();
  fireEvent.click(document.querySelectorAll('[data-memory-action="delete"]')[index]!);
  fireEvent.click(action('confirm-delete'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(document.activeElement?.getAttribute('data-memory-focus')).toBe(
    `edit:${index === 2 ? 1 : index + 1}`,
  );
  expect(writes(f)[0]?.[1]).toMatchObject({ id: String(index), expectedRevision: index + 1 });
});

it('删除写入期间不能重复删除或 Esc 退出，结束后才释放锁', async () => {
  const f = fixture();
  await ready();
  let release!: () => void;
  f.pause(
    new Promise<void>((resolve) => {
      release = resolve;
    }),
  );
  fireEvent.click(action('delete'));
  fireEvent.click(action('confirm-delete'));
  fireEvent.click(action('confirm-delete'));
  fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
  expect(screen.getByRole('dialog')).toBeDefined();
  expect(action('cancel-delete').disabled).toBe(true);
  expect(writes(f)).toHaveLength(1);
  expect(f.port.editingState().pendingWrites).toBe(1);
  await act(async () => {
    release();
  });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(f.port.editingState().pendingWrites).toBe(0);
});

it('removed 为 false 时保留记录与确认，禁止把未确认结果当成功', async () => {
  const f = fixture();
  await ready();
  f.control.mockImplementationOnce(async () => ({ removed: false }));
  fireEvent.click(action('delete'));
  fireEvent.click(action('confirm-delete'));
  await screen.findByRole('alert');
  expect(screen.getByRole('dialog')).toBeDefined();
  expect(document.querySelectorAll('[data-memory-record]')).toHaveLength(1);
  expect(action('confirm-delete').disabled).toBe(true);
});

it('切换角色实例丢弃前一个实例的局部编辑状态，不把旧草稿写到新范围', async () => {
  const f = fixture();
  await ready();
  fireEvent.click(action('edit'));
  fireEvent.change(content(), { target: { value: '旧角色草稿' } });
  f.rerender(<MemoryView port={f.port} companionId="actor-two" />);
  await ready();
  expect(content()).toBeNull();
  expect(writes(f)).toHaveLength(0);
  fireEvent.click(action('edit'));
  fireEvent.change(content(), { target: { value: '新角色草稿' } });
  fireEvent.click(action('save'));
  await waitFor(() => expect(content()).toBeNull());
  expect(writes(f)[0]?.[1]).toMatchObject({ companionId: 'actor-two' });
});

it('背景仍沿用失焦保存，刷新失败后重读已保存内容清除离开保护', async () => {
  const f = fixture();
  await ready();
  const background = screen.getByRole('textbox');
  fireEvent.change(background, { target: { value: '用户背景草稿' } });
  f.failRefresh(true);
  fireEvent.blur(background);
  await screen.findByRole('alert');
  expect(f.port.editingState().dirty).toBe(true);
  f.failRefresh(false);
  fireEvent.click(action('reload'));
  await waitFor(() => expect(action('add').disabled).toBe(false));
  expect(f.port.editingState()).toMatchObject({ dirty: false, pendingWrites: 0 });
  expect(writes(f)).toEqual([
    ['companions.memory.background.update', expect.objectContaining({ text: '用户背景草稿' })],
  ]);
});

it('删除弹窗的 Tab 与 Shift+Tab 显式循环，兼容 WebKit Alt+Tab，Esc 返回原删除入口', async () => {
  const f = fixture();
  await ready();
  const origin = action('delete');
  fireEvent.click(origin);
  const cancel = action('cancel-delete');
  const remove = action('confirm-delete');
  expect(document.activeElement).toBe(cancel);
  for (const altKey of [false, true]) {
    for (const [shiftKey, expected] of [
      [false, remove],
      [false, cancel],
      [true, remove],
      [true, cancel],
    ] as const) {
      const allowed = fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey, altKey });
      expect(allowed).toBe(false);
      expect(document.activeElement).toBe(expected);
    }
  }
  expect(writes(f)).toHaveLength(0);
  fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(origin);
});

it('删除失败的循环包含重新读取并跳过禁用删除，写入期间焦点留在弹窗', async () => {
  const f = fixture();
  await ready();
  let release!: () => void;
  f.pause(
    new Promise<void>((resolve) => {
      release = resolve;
    }),
  );
  f.fail(true);
  fireEvent.click(action('delete'));
  fireEvent.click(action('confirm-delete'));
  const dialog = screen.getByRole('dialog');
  expect(document.activeElement).toBe(dialog);
  expect(fireEvent.keyDown(dialog, { key: 'Tab', altKey: true })).toBe(false);
  expect(document.activeElement).toBe(dialog);
  await act(async () => {
    release();
  });
  await screen.findByRole('alert');
  expect(document.activeElement).toBe(action('cancel-delete'));
  expect(action('confirm-delete').disabled).toBe(true);
  expect(fireEvent.keyDown(document.activeElement!, { key: 'Tab' })).toBe(false);
  expect(document.activeElement).toBe(action('reload'));
  fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
  expect(document.activeElement).toBe(action('cancel-delete'));
  fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true });
  expect(document.activeElement).toBe(action('reload'));
  expect(writes(f)).toHaveLength(1);
});
