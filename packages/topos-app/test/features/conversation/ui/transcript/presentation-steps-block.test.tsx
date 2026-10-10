// @vitest-environment jsdom
/**
 * **过程步骤块（C8-6）**：收尾后封存的执行导轨在回放里还原。工具调用与思考用转录里同一张过程卡
 * （`data-row="tool"` / `"think"`，行由与转录同一份折法从工具帧折出），段落用同一种正文容器；截掉
 * 的更早步骤说出来，不静悄悄少显示。判据落在结构属性上。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { PresentationCard } from '@/features/conversation/ui/transcript/PresentationCard.js';
import { presentationOf } from '@/shared/lib/presentation.js';

afterEach(cleanup);

const RAW = {
  title: '复核',
  status: 'done',
  surface: 'card',
  initiallyExpanded: true,
  blocks: [
    {
      kind: 'steps',
      omitted: 4,
      steps: [
        { kind: 'text', text: '先读改动面。' },
        { kind: 'text', text: '想一想', thinking: true },
        {
          kind: 'tool',
          id: 't1',
          frames: [
            {
              type: 'tool.started',
              callId: 't1',
              name: 'Bash',
              kind: 'exec',
              input: { command: 'git diff' },
            },
            { type: 'tool.finished', callId: 't1', name: 'Bash', kind: 'exec', status: 'error' },
          ],
        },
        { kind: 'status', text: '预览未生成', level: 'warn' },
        { kind: 'tool', id: 'bad', frames: [{ type: 'message.delta' }] },
      ],
    },
  ],
};

describe('过程步骤块', () => {
  it('没要卡面表面时就是转录里的一行过程', () => {
    const { container } = render(
      <PresentationCard view={presentationOf({ ...RAW, surface: undefined })!} />,
    );
    expect(container.querySelector('[data-presentation-surface]')).toBeNull();
  });

  it('工具与思考是转录同一张过程卡、段落是正文容器；坏步丢掉；截掉的步数说出来', () => {
    const view = presentationOf(RAW);
    expect(view).toBeDefined();
    const { container } = render(<PresentationCard view={view!} />);
    const block = container.querySelector('[data-presentation-block="steps"]');
    // 卡面表面与插件界面里的实时卡同一套。
    expect(
      container.querySelector('[data-presentation-surface="card"] [data-row="view"]'),
    ).not.toBeNull();

    expect(
      [...(block?.querySelectorAll('[data-row]') ?? [])].map((row) => row.getAttribute('data-row')),
    ).toEqual(['text', 'think', 'tool']);
    const tool = block?.querySelector('[data-row="tool"]');
    expect(tool?.getAttribute('data-call-id')).toBe('t1');
    expect(tool?.getAttribute('data-status')).toBe('failed');
    expect(tool?.getAttribute('data-frozen')).toBe('true');
    expect(block?.querySelectorAll('[data-step-kind="status"]')).toHaveLength(1);
    expect(block?.querySelector('[data-steps-omitted]')?.getAttribute('data-steps-omitted')).toBe(
      '4',
    );
  });
});
