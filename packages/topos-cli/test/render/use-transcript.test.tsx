/**
 * 事件源 → 界面的整条链路。
 *
 * 这里验的是**合并闸真的在链路上**，而不只是 `frame-batch.ts` 里那个类自己好用：
 * 一个正确实现的合并器，只要有人绕过它直接 `setState`，收益就是零。
 */
import { describe, expect, it } from 'vitest';
import { render } from 'ink-testing-library';

import { TranscriptApp } from '@/render/app.js';
import type { ViewEvent } from '@/render/types.js';
import type { ViewEventSource } from '@/render/use-transcript.js';

/** 手动推送的事件源。 */
function manualSource(): ViewEventSource & { push: (event: ViewEvent) => void } {
  const listeners = new Set<(event: ViewEvent) => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    push(event) {
      listeners.forEach((listener) => listener(event));
    },
  };
}

async function afterWindow(ms: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

const SUMMARY = {
  inputTokens: 1,
  outputTokens: 2,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  turns: 1,
  wallMs: 3,
};

describe('事件源接入界面', () => {
  it('增量在合并窗口内不落地，窗口过后一次性呈现', async () => {
    const source = manualSource();
    const { lastFrame } = render(<TranscriptApp source={source} intervalMs={30} ascii={true} />);

    source.push({ kind: 'text', channel: 'answer', segmentId: 'm', text: '一' });
    source.push({ kind: 'text', channel: 'answer', segmentId: 'm', text: '二' });
    expect(lastFrame() ?? '').not.toContain('一二');

    await afterWindow(60);
    expect(lastFrame() ?? '').toContain('一二');
  });

  it('一个窗口里的多条事件全部生效，合并的是提交次数不是事件', async () => {
    const source = manualSource();
    const { lastFrame } = render(<TranscriptApp source={source} intervalMs={20} ascii={true} />);

    source.push({
      kind: 'tool-started',
      callId: 'c1',
      name: 'alpha',
      category: 'exec',
      detail: undefined,
    });
    source.push({
      kind: 'tool-started',
      callId: 'c2',
      name: 'bravo',
      category: 'exec',
      detail: undefined,
    });
    source.push({ kind: 'note', level: 'info', text: 'charlie', code: undefined });
    await afterWindow(50);

    const frame = lastFrame() ?? '';
    expect([frame.includes('alpha'), frame.includes('bravo'), frame.includes('charlie')]).toEqual([
      true,
      true,
      true,
    ]);
  });

  it('运行收尾不等窗口，立刻呈现——进程随后就要退出了', async () => {
    const source = manualSource();
    // 窗口取一个长到肉眼可辨的值：若收尾要等窗口，这条用例必红。
    // 成功结局不画页脚，用伪成功验「urgent 立刻提交」——标签会出现。
    const { lastFrame } = render(<TranscriptApp source={source} intervalMs={5_000} ascii={true} />);

    source.push({
      kind: 'run-finished',
      outcome: 'max-turns',
      summary: SUMMARY,
      detail: undefined,
      code: undefined,
    });
    await afterWindow(30);

    expect(lastFrame() ?? '').toMatch(/最大轮数|!/u);
  });

  it('错误通知同样不等窗口', async () => {
    const source = manualSource();
    const { lastFrame } = render(<TranscriptApp source={source} intervalMs={5_000} ascii={true} />);

    source.push({ kind: 'note', level: 'error', text: 'endpoint-down', code: 'E1' });
    await afterWindow(30);

    expect(lastFrame() ?? '').toContain('endpoint-down');
  });

  it('卸载后退订：事件源上不再挂着已消失的界面', () => {
    const listeners = new Set<(event: ViewEvent) => void>();
    const source: ViewEventSource = {
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    const { unmount } = render(<TranscriptApp source={source} ascii={true} />);
    expect(listeners.size).toBe(1);

    unmount();
    expect(listeners.size).toBe(0);
  });

  it('思考通道不进对话区——展开开关不再把思考铺开', async () => {
    const thought = '一段很长的推理';
    const collapsed = manualSource();
    const view = render(<TranscriptApp source={collapsed} intervalMs={10} ascii={true} />);
    collapsed.push({ kind: 'text', channel: 'reasoning', segmentId: 'r', text: thought });
    await afterWindow(40);
    expect(view.lastFrame() ?? '').not.toContain(thought);
    expect(view.lastFrame() ?? '').not.toContain('思考');
    view.unmount();

    const expanded = manualSource();
    const view2 = render(
      <TranscriptApp source={expanded} intervalMs={10} ascii={true} reasoningExpanded={true} />,
    );
    expanded.push({ kind: 'text', channel: 'reasoning', segmentId: 'r', text: thought });
    await afterWindow(40);
    expect(view2.lastFrame() ?? '').not.toContain(thought);
    view2.unmount();
  });
});
