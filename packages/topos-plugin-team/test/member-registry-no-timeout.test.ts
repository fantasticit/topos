/**
 * **缺省不给成员设墙钟。**
 *
 * 这里从前有一条 30 分钟的默认上限，理由是"一个挂死的成员会让整条会话永远转圈"。
 * 用户裁定去掉它：真实任务里确实有跑得久的活（把一个 124 页的文件逐页渲染一遍、
 * 跑一整套端到端），而一条按分钟计的默认上限会在半路把它掐了——那比"挂着"更糟，
 * 因为用户看到的是一次**没有任何理由的中断**。
 *
 * 兜底没有消失，是换了主人：用户按停（`cancelAll`）、成员自己的轮数预算、以及外部
 * 命令行那条路上任务自己的收场。**上限这一格仍然留着**，谁需要谁显式给。
 */
import { describe, expect, it, vi } from 'vitest';

import { createMemberRegistry } from '@/member-registry.js';

describe('成员的墙钟上限', () => {
  it('不给上限时不装定时器，跑多久都不会被掐', () => {
    const timer = vi.spyOn(globalThis, 'setTimeout');
    const members = createMemberRegistry();

    members.begin({ workId: 'w-1', member: '开发' });

    expect(timer).not.toHaveBeenCalled();
    expect(members.inFlight().map((one) => one.workId)).toEqual(['w-1']);
    timer.mockRestore();
  });

  it('显式给了上限就照旧生效——这一格没有被删掉', async () => {
    const timedOut: string[] = [];
    const members = createMemberRegistry({
      timeoutMs: 5,
      onTimeout: (entry) => timedOut.push(entry.workId),
    });

    const ticket = members.begin({ workId: 'w-2', member: '开发' });
    await new Promise((resolve) => {
      ticket.signal.addEventListener('abort', resolve, { once: true });
    });

    expect(timedOut).toEqual(['w-2']);
  });
});
