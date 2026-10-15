/**
 * **后台进程那一节挂在活动面板上，且只挂一处。**
 *
 * 硬切 C6-7 之前 `ActiveDock` 是个接缝：带着团队就渲染团队形态，两种形态各挂一节。团队那一屏
 * 迁成插件自己的检查器分区之后，面板只剩通用形态——插件分区让位的是它自己的活动行
 * （`absorbsActivity`），不是这一节；所以这里钉的是「面板在就有这一节」与「不给 prop 一个节点都不多」。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  backgroundProcessViewOf,
  type BackgroundProcessPort,
} from '@/features/conversation/model/activity/background-processes.js';
import { ActiveDock } from '@/features/conversation/ui/activity/ActiveDock.js';

const WIDE_VIEWPORT = 1600;
const NOW = 1_700_000_000_000;
const COMMAND = 'pnpm --filter @topos/app dev --host 127.0.0.1 --port 5173';

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', {
    writable: true,
    configurable: true,
    value: WIDE_VIEWPORT,
  });
});

afterEach(cleanup);

function backgroundPort(): BackgroundProcessPort {
  return {
    view: backgroundProcessViewOf(
      [{ id: 'bg_1', command: COMMAND, status: 'running', startedAt: NOW - 60_000 }],
      NOW,
    ),
    stop: vi.fn(() => Promise.resolve()),
  };
}

describe('后台进程那一节', () => {
  it('活动面板上有这一节，且只有一节', () => {
    render(<ActiveDock rows={[]} background={backgroundPort()} />);

    expect(document.querySelector('[data-active-dock]')).not.toBeNull();
    expect(document.querySelectorAll('[data-background-section]')).toHaveLength(1);
    expect(document.querySelector('[data-background-command]')?.textContent).toBe(COMMAND);
  });

  it('不给这个 prop 时一个节点都不多', () => {
    const { container } = render(<ActiveDock rows={[]} />);

    expect(container.querySelector('[data-background-section]')).toBeNull();
  });
});
