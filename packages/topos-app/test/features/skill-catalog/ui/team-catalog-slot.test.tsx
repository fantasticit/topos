/**
 * **「Agent 小队」那一档的目录接住页面递来的两样东西**
 * （`topos-agent-squad-ux` UX-01 / D1）。
 *
 * 其中「改过了就重新取一次清单」是这一层存在的理由：宿主那份 `summon.list` 没有
 * 推送，页面不认得 `summon.*` 那套端口，宿主不知道页面什么时候存了东西——两边各有
 * 一半，这一层把它们接上。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TeamCatalogSlot } from '@/features/skill-catalog/ui/TeamCatalogSlot.js';
import type { SummonCard } from '@/features/skill-catalog/model/summon-catalog.js';

afterEach(cleanup);

const TEAM: SummonCard = {
  kind: 'team',
  id: 'delivery',
  lead: 'topos-coordinator',
  displayName: '交付小队',
  members: [],
  skills: [],
  source: 'team-md',
  removable: true,
};

describe('Agent 小队目录这一层', () => {
  it('挂上取一次，此后每次 revision 变再取一次', () => {
    const onRefresh = vi.fn();
    const view = render(<TeamCatalogSlot cards={[TEAM]} revision={0} onRefresh={onRefresh} />);
    expect(onRefresh).toHaveBeenCalledTimes(1);

    view.rerender(<TeamCatalogSlot cards={[TEAM]} revision={1} onRefresh={onRefresh} />);
    expect(onRefresh).toHaveBeenCalledTimes(2);

    // 没改过就不再问一次：这棵子树在模型流式输出时每一帧都重渲。
    view.rerender(<TeamCatalogSlot cards={[TEAM]} revision={1} onRefresh={vi.fn()} />);
    expect(onRefresh).toHaveBeenCalledTimes(2);
  });

  it('刷新函数换了一个新闭包也不会多取一次', () => {
    const first = vi.fn();
    const view = render(<TeamCatalogSlot cards={[TEAM]} revision={0} onRefresh={first} />);
    const second = vi.fn();

    // `useSummon` 每次重渲都返回一个新的 `onOpen`——把它写进依赖数组的话，
    // 这个 effect 会每一帧发一次请求。
    view.rerender(<TeamCatalogSlot cards={[TEAM]} revision={0} onRefresh={second} />);

    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });

  it('宿主给不出刷新能力时照样画得出目录，不报错', () => {
    render(<TeamCatalogSlot cards={[TEAM]} revision={0} />);

    expect(document.querySelector('[data-summon-card="delivery"]')).not.toBeNull();
  });
});
