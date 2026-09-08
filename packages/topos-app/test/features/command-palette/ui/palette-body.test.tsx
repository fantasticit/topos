import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { PaletteBody } from '@/features/command-palette/ui/PaletteBody.js';
import type { PaletteItem } from '@/features/command-palette/model/palette-types.js';

afterEach(cleanup);

const row: PaletteItem = {
  id: 'task:s-1',
  kind: 'task',
  title: '季度绩效评语汇总',
  action: { type: 'open-session', sessionId: 's-1' },
};

/**
 * **纵深防御的第二道**：键盘层已经不让确认态开动作表了（`palette-keys.test.ts`），
 * 这一条守的是渲染层那半——两道都在，删掉任何一道都有用例红。
 */
it('确认盖着的时候，已经在跑的那次慢查询也不许留在屏幕上', () => {
  render(
    <PaletteBody
      listed={[]}
      pinned={[]}
      actionRows={[]}
      actionsOpen={false}
      activeId={undefined}
      now={0}
      needle=""
      pending
      pendingSeconds={1.2}
      failed={false}
      filesUnavailable={false}
      emptyTitle={undefined}
      emptyBody=""
      confirmSubject="季度绩效评语汇总"
      onRun={vi.fn()}
      onHover={vi.fn()}
      onRetry={vi.fn()}
      onNarrowBack={vi.fn()}
    />,
  );
  // 骨架屏上写着「按 Esc 取消」，而此刻 Esc 取消的是确认——两句话互相矛盾。
  expect(document.querySelector('[data-palette-pending]')).toBeNull();
});

it('确认盖着的时候，动作表一定不出现在屏幕上', () => {
  render(
    <PaletteBody
      listed={[]}
      pinned={[]}
      actionRows={[row]}
      actionsOpen
      activeId={row.id}
      now={0}
      needle=""
      pending={false}
      pendingSeconds={0}
      failed={false}
      filesUnavailable={false}
      emptyTitle={undefined}
      emptyBody=""
      confirmSubject="季度绩效评语汇总"
      onRun={vi.fn()}
      onHover={vi.fn()}
      onRetry={vi.fn()}
      onNarrowBack={vi.fn()}
    />,
  );
  expect(document.querySelector('[data-palette-confirm]')).not.toBeNull();
  expect(document.querySelector('[data-palette-actions]')).toBeNull();
});

it('这个工作区的文件读不到时，那一档要说出来——不能装成「没有文件」', () => {
  render(
    <PaletteBody
      listed={[]}
      pinned={[]}
      actionRows={[]}
      actionsOpen={false}
      activeId={undefined}
      now={0}
      needle=""
      pending={false}
      pendingSeconds={0}
      failed={false}
      filesUnavailable
      emptyTitle={undefined}
      emptyBody=""
      confirmSubject={undefined}
      onRun={vi.fn()}
      onHover={vi.fn()}
      onRetry={vi.fn()}
      onNarrowBack={vi.fn()}
    />,
  );
  expect(document.querySelector('[data-palette-notice="error"]')).not.toBeNull();
});
