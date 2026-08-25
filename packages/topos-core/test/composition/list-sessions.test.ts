/**
 * 枚举一个工作区里**盘上已有**的会话。
 *
 * ## 这条是被实测逼出来的
 *
 * 桌面宿主的会话表是一个纯内存 `Map`，进程一重启就空了——而 `<ws>/sessions/`
 * 底下那些会话日志**从来没有任何代码去枚举过**。于是用户重开客户端，
 * 昨天的对话一条都不在，尽管字节全都还在盘上。
 *
 * `EventStore` 只回答"某一条流里有什么"（`segments` / `read` 都要先给 `streamId`），
 * 它答不出"这个工作区有哪些流"。这件事是 **AGENT_HOME 布局的知识**，
 * 因此与 `listWorkspaceIds` 摆在同一层、走同一个接缝（`DocStore.list`）。
 *
 * ## 判据
 *
 * 三条，后两条都是"别把不是会话的东西算进来"：布局里 `<ws>/sessions/` 之下
 * 还会有别的东西（跨度文件、溢出目录），把它们当成会话 id 列出去，
 * 用户点开会得到一个空转录，而那看起来像数据丢了。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { listSessionEntries, listSessionIds, openSessionContext } from '@/composition';

import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

/** 真写一条会话日志：只建目录不写事件的会话在盘上没有痕迹，也不该被列出来。 */
async function writeSession(given: AgentFixture, sessionId: string): Promise<void> {
  const session = openSessionContext(given.workspace, { sessionId });
  try {
    await session.log.append([{ type: 'user.message', text: `来自 ${sessionId}` }]);
  } finally {
    session.dispose();
  }
}

describe('枚举盘上已有的会话', () => {
  it('写过日志的会话都列得出来，与写入顺序无关', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    await writeSession(fixture, 's-b');
    await writeSession(fixture, 's-a');

    const ids = await listSessionIds(fixture.workspace);

    expect([...ids].sort()).toEqual(['s-a', 's-b']);
  });

  it('一个会话都没有时是空表，不是抛错——"还没聊过"是正常状态', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    expect(await listSessionIds(fixture.workspace)).toEqual([]);
  });

  /**
   * **时刻这一位是"最近的排最前"唯一的地基。**
   *
   * 会话 id 是随机 uuid，字典序与时间毫无关系：少了这一位，任何按新旧排的清单
   * 都只能按 id 排，而那等于随机。用户实测到的现象是归档一条之后整份列表重列，
   * 刚建的那条掉到最下面。
   */
  it('每条会话带着它第一次写下字节的时刻，先写的那条更早', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const before = Date.now();
    await writeSession(fixture, 's-zzz');
    // 文件系统的时间戳粒度在某些卷上是毫秒甚至更粗；隔开一点才验得出先后。
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
    await writeSession(fixture, 's-aaa');

    const entries = await listSessionEntries(fixture.workspace);
    const at = new Map(entries.map((entry) => [entry.sessionId, entry.createdAt]));

    // 字典序里 s-aaa 在前，时间上它在后——两者必须真的分得开，否则这一位没有信息量。
    expect(entries.map((entry) => entry.sessionId)).toEqual(['s-aaa', 's-zzz']);
    expect(at.get('s-zzz')).toBeLessThan(at.get('s-aaa') ?? 0);
    expect(at.get('s-zzz')).toBeGreaterThanOrEqual(before - 1000);
  });

  it('只认恰好一层之下的会话目录：更深的文件不产出第二个 id', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    await writeSession(fixture, 's-a');
    // 溢出文件落在 `<sessions>/<sid>/spill/<callId>.txt`——它比会话日志深一层，
    // 按前缀瞎数的话会凭空多出一个叫 `spill` 的"会话"。
    await fixture.runtime.docs.write(
      `${fixture.workspace.scope.paths.sessions}/s-a/spill/c1.txt`,
      'x',
    );

    expect(await listSessionIds(fixture.workspace)).toEqual(['s-a']);
  });
});
