/**
 * 「后台进程」那一节的组件本体。派生层（`backgroundProcessViewOf`）已经在
 * `model/activity/background-processes.test.ts` 里钉住，这里只管：
 * 空则不渲染、命令上得了屏、内部标识上不了屏、终态没有停止入口、
 * 确认之前不发请求、取消不发、失败摆得出三段式。
 *
 * 见 `openspec/changes/topos-background-process-visibility/specs/topos-desktop/spec.md`。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  backgroundProcessViewOf,
  type BackgroundProcessSnapshot,
} from '@/features/conversation/model/activity/background-processes.js';
import { BackgroundProcessList } from '@/features/conversation/ui/activity/BackgroundProcessList.js';

const NOW = 1_700_000_000_000;
const COMMAND = 'pnpm --filter @topos/app dev --host 127.0.0.1 --port 5173';

afterEach(() => {
  cleanup();
});

function snap(over: Partial<BackgroundProcessSnapshot> = {}): BackgroundProcessSnapshot {
  return { id: 'bg_1', command: COMMAND, status: 'running', startedAt: NOW - 60_000, ...over };
}

function mount(
  rows: readonly BackgroundProcessSnapshot[],
  onStop = vi.fn(() => Promise.resolve()),
) {
  const result = render(
    <BackgroundProcessList view={backgroundProcessViewOf(rows, NOW)} onStop={onStop} />,
  );
  return { ...result, onStop };
}

describe('后台进程那一节：什么时候在、什么时候不在', () => {
  it('一条都没有时整节不渲染，不摆一个写着「暂无」的空框', () => {
    const { container } = mount([]);

    expect(container.querySelector('[data-background-section]')).toBeNull();
  });

  it('有进程时这一节在，且每条进程各占一行', () => {
    const { container } = mount([
      snap({ id: 'a' }),
      snap({ id: 'b', status: 'exited', exitCode: 0 }),
    ]);

    expect(container.querySelectorAll('[data-background-process]')).toHaveLength(2);
  });

  it('运行中的计数摆在节头上，一条都不在跑时那一格不摆', () => {
    const { container } = mount([snap({ id: 'a' }), snap({ id: 'b', status: 'running' })]);
    const settledOnly = render(
      <BackgroundProcessList
        view={backgroundProcessViewOf([snap({ status: 'exited' })], NOW)}
        onStop={vi.fn(() => Promise.resolve())}
      />,
    );

    expect(
      container
        .querySelector('[data-background-running-count]')
        ?.getAttribute('data-background-running-count'),
    ).toBe('2');
    expect(settledOnly.container.querySelector('[data-background-running-count]')).toBeNull();
  });

  it('终态被省掉几条要数得出来', () => {
    const settled = Array.from({ length: 6 }, (_, at) =>
      snap({ id: `s${String(at)}`, status: 'exited', startedAt: NOW - at * 1_000 }),
    );

    const { container } = mount(settled);

    expect(
      container.querySelector('[data-background-hidden]')?.getAttribute('data-background-hidden'),
    ).toBe('3');
  });
});

describe('后台进程那一节：屏幕上出现什么、不出现什么', () => {
  it('命令原样上屏，一个字都不改写——那正是用户要看的东西', () => {
    const { container } = mount([snap()]);

    expect(container.querySelector('[data-background-command]')?.textContent).toBe(COMMAND);
  });

  it('长命令的完整原文进 title，那是它唯一的出路', () => {
    const { container } = mount([snap()]);

    expect(container.querySelector('[data-background-command]')?.getAttribute('title')).toBe(
      COMMAND,
    );
  });

  it('进程标识一个字都不上屏，可见文字、title 与 aria-label 一处都不许漏', () => {
    const { container } = mount([
      snap({ id: 'bg_7' }),
      snap({ id: 'bg_8', status: 'exited', exitCode: 0 }),
    ]);
    const section = container.querySelector('[data-background-section]');
    const strings = [
      section?.textContent ?? '',
      ...[...(section?.querySelectorAll('[title]') ?? [])].map(
        (one) => one.getAttribute('title') ?? '',
      ),
      ...[...(section?.querySelectorAll('[aria-label]') ?? [])].map(
        (one) => one.getAttribute('aria-label') ?? '',
      ),
    ];

    expect(strings.filter((text) => text.includes('bg_'))).toEqual([]);
  });

  it('出错那一档把原因摆出来，被停掉那一档不摆——后者只是把状态词再说一遍', () => {
    // 两次 render 各有各的容器，查询都限定在自己那一个里，因此不必也不能在中间 cleanup。
    const failed = mount([snap({ status: 'failed', reason: '进程没能启动：ENOENT' })]);
    const killed = mount([snap({ status: 'killed', reason: '已被收走' })]);

    expect(failed.container.querySelector('[data-background-reason]')?.textContent).toBe(
      '进程没能启动：ENOENT',
    );
    expect(killed.container.querySelector('[data-background-reason]')).toBeNull();
  });
});

describe('停止一条后台进程', () => {
  it('终态的那几条没有停止入口——点了什么都不会发生的按钮比不摆更糟', () => {
    const { container } = mount([
      snap({ id: 'a', status: 'exited' }),
      snap({ id: 'b', status: 'killed' }),
      snap({ id: 'c', status: 'failed' }),
    ]);

    expect(container.querySelectorAll('[data-background-stop]')).toHaveLength(0);
  });

  it('点「停止」只是先问一句，这一刻一个请求都不发', () => {
    const { container, onStop } = mount([snap()]);

    fireEvent.click(container.querySelector('[data-background-stop]') as Element);

    expect(container.querySelector('[data-background-confirm]')).not.toBeNull();
    expect(onStop).not.toHaveBeenCalled();
  });

  it('确认之后才真的停，且停的是点中的那一条', () => {
    const { container, onStop } = mount([
      snap({ id: 'a', startedAt: NOW - 1_000 }),
      snap({ id: 'b', startedAt: NOW - 2_000 }),
    ]);
    const rows = container.querySelectorAll('[data-background-process]');

    fireEvent.click(rows[1]?.querySelector('[data-background-stop]') as Element);
    fireEvent.click(container.querySelector('[data-background-confirm-stop]') as Element);

    expect(onStop).toHaveBeenCalledWith('b');
  });

  it('取消之后一个请求都不发，那一行也回到原样', () => {
    const { container, onStop } = mount([snap()]);

    fireEvent.click(container.querySelector('[data-background-stop]') as Element);
    fireEvent.click(container.querySelector('[data-background-confirm-cancel]') as Element);

    expect(onStop).not.toHaveBeenCalled();
    expect(container.querySelector('[data-background-confirm]')).toBeNull();
    expect(container.querySelector('[data-background-stop]')).not.toBeNull();
  });

  it('同时只问一条——两句都在问「确定吗」的话，用户分不清刚点的是哪一条', () => {
    const { container } = mount([
      snap({ id: 'a', startedAt: NOW - 1_000 }),
      snap({ id: 'b', startedAt: NOW - 2_000 }),
    ]);
    const stops = container.querySelectorAll('[data-background-stop]');

    fireEvent.click(stops[0] as Element);
    fireEvent.click(stops[1] as Element);

    expect(container.querySelectorAll('[data-background-confirm]')).toHaveLength(1);
  });

  it('停不掉时摆出三段式：出了什么事、外部原文、下一步做什么', async () => {
    const onStop = vi.fn(() => Promise.reject(new Error('WebSocket is not open')));
    const { container } = mount([snap()], onStop);

    fireEvent.click(container.querySelector('[data-background-stop]') as Element);
    fireEvent.click(container.querySelector('[data-background-confirm-stop]') as Element);

    await waitFor(() => {
      expect(container.querySelector('[data-background-failure]')).not.toBeNull();
    });
    const failure = container.querySelector('[data-background-failure]') as Element;
    // 三段各占一个节点：判据是**有没有那三段**，不是它们写了什么。
    expect(failure.childElementCount).toBe(3);
    // 中间那段是外部程序的原文，原样摆、不翻译。
    expect(container.querySelector('[data-background-failure-reason]')?.textContent).toBe(
      'WebSocket is not open',
    );
    // 失败之后那一行仍然是运行中，停止入口仍然在（第三段指的就是它）。
    expect(container.querySelector('[data-background-stop]')).not.toBeNull();
  });

  it('停成功时不摆失败那一段', async () => {
    const { container, onStop } = mount([snap()]);

    fireEvent.click(container.querySelector('[data-background-stop]') as Element);
    fireEvent.click(container.querySelector('[data-background-confirm-stop]') as Element);

    await waitFor(() => {
      expect(onStop).toHaveBeenCalledTimes(1);
    });
    expect(container.querySelector('[data-background-failure]')).toBeNull();
  });

  it('上一次的失败不跟着下一次确认走——重新问的时候那句话要先收掉', async () => {
    let fail = true;
    const onStop = vi.fn(() => (fail ? Promise.reject(new Error('boom')) : Promise.resolve()));
    const { container } = mount([snap()], onStop);

    fireEvent.click(container.querySelector('[data-background-stop]') as Element);
    fireEvent.click(container.querySelector('[data-background-confirm-stop]') as Element);
    await waitFor(() => {
      expect(container.querySelector('[data-background-failure]')).not.toBeNull();
    });

    fail = false;
    fireEvent.click(container.querySelector('[data-background-stop]') as Element);

    expect(container.querySelector('[data-background-failure]')).toBeNull();
  });
});
