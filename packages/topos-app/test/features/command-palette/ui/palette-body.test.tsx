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
