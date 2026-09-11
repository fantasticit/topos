/**
 * **一次外部任务在本机能做到什么份上，要一路传到 provider。**
 *
 * `permission` 与 `access` 是两件事，不能合成一格：前者答"用户点没点过同意"
 * （`unrestricted-task` 这条既有的授权标记），后者答"跑起来之后能做什么"。
 *
 * 这一格是团队那条路要用的：派活的是团长（一个模型），而成员的边界由用户事先在
 * Agent 档案里定死。**不给这一格时三家 provider 仍是最宽档**——那是 `@` 出来的外部
 * Agent 那条路的既有行为，用户刚刚亲手授权过那一次。
 */
import { expect, it } from 'vitest';

import { createExternalManager } from '@/task-manager.js';
import { managerFixture } from '@test/manager-fixture.js';

it('派活时给的档位一路传到 provider', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  fixture.connect(manager.executor);
  try {
    const task = await manager.dispatch(
      { ...fixture.request, access: { level: 'read-only', extraDirs: ['/data'] } },
      async () => true,
    );
    await manager.wait(task.id, 'owner');

    expect(fixture.prompts[0]?.access).toEqual({ level: 'read-only', extraDirs: ['/data'] });
  } finally {
    await manager.dispose();
  }
});

it('不给档位时一个字都不加——外部 Agent 那条路逐字不变', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  fixture.connect(manager.executor);
  try {
    const task = await manager.dispatch(fixture.request, async () => true);
    await manager.wait(task.id, 'owner');

    expect(fixture.prompts).toHaveLength(1);
    expect(fixture.prompts[0]?.access).toBeUndefined();
  } finally {
    await manager.dispose();
  }
});

/*
 * **追加的那一句用的是同一档。** 档位是这次任务的边界，不是某一条指令的——
 * 追加指令时重新问一次档位，等于让第二句话可以比第一句更宽。
 */
it('追加指令沿用同一档，不重新协商', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  fixture.connect(manager.executor);
  try {
    const task = await manager.dispatch(
      { ...fixture.request, access: { level: 'workspace-write' } },
      async () => true,
    );
    await manager.wait(task.id, 'owner');
    await manager.send(task.id, 'owner', '再改一处', async () => true);
    await manager.wait(task.id, 'owner');

    expect(fixture.prompts).toHaveLength(2);
    expect(fixture.prompts.at(-1)?.access).toEqual({ level: 'workspace-write' });
  } finally {
    await manager.dispose();
  }
});
