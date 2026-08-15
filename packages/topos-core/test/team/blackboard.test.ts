/**
 * 共享黑板：**只追加的一条流**（tasks 5.1 ~ 5.3 的黑板一侧）。
 *
 * 这里钉的五件事，每一件都是"少了它黑板就退化成共享可变状态"的性质：
 *
 *  1. 一个成员写入的结论，另一个成员读得到——这是"只经黑板交换"能成立的前提；
 *  2. **没有改写与删除**：可改写的话，一个成员就能悄悄推翻另一个的结论，而事后
 *     没有任何痕迹。同主题再写一次只是**又一条记录**，前一条仍在；
 *  3. **私有上下文互不可见**：黑板上只有各自显式写入的结论，一条会话历史都没有；
 *  4. **按主题取**：读的一方不必读全部，否则黑板本身会变成上下文黑洞；
 *  5. **跨进程可见**：换一个 store 实例重新读盘仍读得到——团队成员很可能不在
 *     同一个进程里。
 *
 * 用真的临时目录 + `createLocalEventStore`：内存假货能让第 5 条无条件通过，
 * 而那正是最需要被证明的一条。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createLocalEventStore } from '@/store/local/event-store';
import {
  BLACKBOARD_RECORD_TYPE,
  DEFAULT_BLACKBOARD_STREAM_ID,
  openBlackboard,
  type Blackboard,
  type BlackboardRecord,
} from '@/team/blackboard';
import { TeamError } from '@/team/types';

const TEAM = 'analysis';
const OTHER_TEAM = 'design';

const roots: string[] = [];

async function newRoot(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-team-bb-'));
  roots.push(root);
  return root;
}

/** **每次都造新的 store 实例**：跨进程可见性是被测行为，不许靠共享内存蒙混过关。 */
function openBoard(root: string, team = TEAM, now?: () => number): Blackboard {
  return openBlackboard({
    store: createLocalEventStore({ root }),
    team,
    ...(now === undefined ? {} : { now }),
  });
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('黑板：成员之间只经它间接可见', () => {
  it('一个成员写入的结论，另一个成员读得到', async () => {
    const root = await newRoot();
    await openBoard(root).write({ by: 'scout', topic: '数据源', content: 'A 表最新到 3 月' });

    const seen = await openBoard(root).read();

    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      team: TEAM,
      by: 'scout',
      topic: '数据源',
      content: 'A 表最新到 3 月',
    });
  });

  it('别的团队写在同一条流上的结论读不到——黑板是团内的，不是全局广播', async () => {
    const root = await newRoot();
    await openBoard(root, OTHER_TEAM).write({ by: 'painter', topic: '配色', content: '偏冷' });
    await openBoard(root).write({ by: 'scout', topic: '数据源', content: 'A 表' });

    const seen = await openBoard(root).read();

    expect(seen.map((entry) => entry.topic)).toEqual(['数据源']);
  });
});

describe('黑板：只追加', () => {
  it('同一主题再写一次不覆盖前一条——两条都在，且顺序即写入顺序', async () => {
    const root = await newRoot();
    const board = openBoard(root);
    await board.write({ by: 'scout', topic: '结论', content: '可行' });
    await board.write({ by: 'critic', topic: '结论', content: '不可行' });

    const seen = await openBoard(root).read({ topic: '结论' });

    expect(seen.map((entry) => `${entry.by}:${entry.content}`)).toEqual([
      'scout:可行',
      'critic:不可行',
    ]);
  });

  it('改写与删除这条路根本不存在——接口面上没有这两个动作', async () => {
    const root = await newRoot();
    const board = openBoard(root);

    // 变异检验的着力点：往 `Blackboard` 上加任何 update / delete / clear，本例即红。
    expect(Object.keys(board).sort()).toEqual(['read', 'team', 'topics', 'write']);
    for (const forbidden of ['update', 'delete', 'remove', 'clear', 'set', 'replace']) {
      expect(forbidden in board).toBe(false);
    }
  });

  it('改动读到的对象改不动黑板——交出去的不是内部状态', async () => {
    const root = await newRoot();
    await openBoard(root).write({ by: 'scout', topic: '结论', content: '可行' });

    const first = await openBoard(root).read();
    const tampered = first[0] as unknown as { content: string };
    tampered.content = '被推翻了';

    const again = await openBoard(root).read();
    expect(again[0]?.content).toBe('可行');
  });

  it('落盘的是一条条记录，写两次就是两条——没有原地改写', async () => {
    const root = await newRoot();
    const board = openBoard(root);
    await board.write({ by: 'scout', topic: '结论', content: '可行' });
    await board.write({ by: 'scout', topic: '结论', content: '再想想还是可行' });

    const raw = createLocalEventStore<BlackboardRecord>({ root });
    const records: BlackboardRecord[] = [];
    for await (const entry of raw.read(DEFAULT_BLACKBOARD_STREAM_ID)) {
      records.push(entry.value);
    }

    expect(records).toHaveLength(2);
    expect(records.every((record) => record.type === BLACKBOARD_RECORD_TYPE)).toBe(true);
    expect(records[0]?.content).toBe('可行');
  });
});

describe('黑板：私有上下文互不可见', () => {
  it('两个成员各跑若干轮后，黑板上恰好只有各自显式写入的结论', async () => {
    const root = await newRoot();
    // 两个成员各自的**私有历史**：真的落在各自的流上，与黑板同一个 store 根。
    const privateStore = createLocalEventStore<{ readonly text: string }>({
      root: path.join(root, 'private'),
    });
    const secrets = [
      'scout 的第 1 轮内心戏',
      'scout 的第 2 轮内心戏',
      'critic 的第 1 轮内心戏',
      'critic 的第 2 轮内心戏',
    ];
    await privateStore.append(
      'scout',
      secrets.slice(0, 2).map((text) => ({ text })),
    );
    await privateStore.append(
      'critic',
      secrets.slice(2).map((text) => ({ text })),
    );

    const board = openBoard(root);
    await board.write({ by: 'scout', topic: '数据源', content: 'A 表最新到 3 月' });
    await board.write({ by: 'scout', topic: '口径', content: '按自然月' });
    await board.write({ by: 'critic', topic: '风险', content: '样本偏小' });

    const seen = await openBoard(root).read();

    // 「恰好是写入的那些」：既不能少（否则交换不成立），也不能多（否则历史泄漏）。
    expect(
      seen.map((entry) => ({ by: entry.by, topic: entry.topic, content: entry.content })),
    ).toEqual([
      { by: 'scout', topic: '数据源', content: 'A 表最新到 3 月' },
      { by: 'scout', topic: '口径', content: '按自然月' },
      { by: 'critic', topic: '风险', content: '样本偏小' },
    ]);
    const dumped = JSON.stringify(seen);
    for (const secret of secrets) {
      expect(dumped).not.toContain(secret);
    }
  });
});

describe('黑板：按主题取', () => {
  it('读的一方不必读全部——按主题、按作者、按序号增量各取各的', async () => {
    const root = await newRoot();
    const board = openBoard(root);
    for (let index = 0; index < 20; index += 1) {
      await board.write({ by: 'scout', topic: `杂项-${index}`, content: `噪音 ${index}` });
    }
    const wanted = await board.write({ by: 'critic', topic: '风险', content: '样本偏小' });

    const reader = openBoard(root);
    expect(await reader.read({ topic: '风险' })).toHaveLength(1);
    expect(await reader.read({ by: 'critic' })).toHaveLength(1);
    expect((await reader.read({ sinceSeq: wanted.seq - 1 }))[0]?.content).toBe('样本偏小');
    expect(await reader.read({ sinceSeq: wanted.seq })).toEqual([]);
    expect((await reader.read({ limit: 2 })).map((entry) => entry.topic)).toEqual([
      '杂项-19',
      '风险',
    ]);
  });

  it('主题清单可单独取——读的一方要先知道有哪些主题，才谈得上不读全部', async () => {
    const root = await newRoot();
    const board = openBoard(root);
    await board.write({ by: 'scout', topic: '数据源', content: 'A 表' });
    await board.write({ by: 'critic', topic: '风险', content: '样本偏小' });
    await board.write({ by: 'scout', topic: '数据源', content: 'B 表' });

    expect(await openBoard(root).topics()).toEqual(['数据源', '风险']);
  });
});

describe('黑板：跨进程可见', () => {
  it('换一个实例重新读盘仍读得到——成员很可能不在同一个进程里', async () => {
    const root = await newRoot();
    const writer = openBoard(root, TEAM, () => 1_700_000_000_000);
    await writer.write({ by: 'scout', topic: '数据源', content: 'A 表' });

    // 新 store 实例 + 新黑板实例：除了盘上的字节，两者之间没有任何共享状态。
    const seen = await openBoard(root).read();

    expect(seen).toHaveLength(1);
    expect(seen[0]?.at).toBe(1_700_000_000_000);
    expect(seen[0]?.seq).toBe(1);
  });
});

describe('黑板：坏输入当场拒绝', () => {
  it('空主题 / 空作者 / 空内容一律拒绝，不落盘', async () => {
    const root = await newRoot();
    const board = openBoard(root);

    for (const bad of [
      { by: '', topic: '风险', content: 'x' },
      { by: 'scout', topic: '  ', content: 'x' },
      { by: 'scout', topic: '风险', content: '' },
    ]) {
      await expect(board.write(bad)).rejects.toThrow(TeamError);
    }
    expect(await openBoard(root).read()).toEqual([]);
  });

  it('流里混进不是黑板记录的东西要报错，不静默跳过', async () => {
    const root = await newRoot();
    const raw = createLocalEventStore<{ readonly type: string }>({ root });
    await raw.append(DEFAULT_BLACKBOARD_STREAM_ID, [{ type: 'something.else' }]);

    await expect(openBoard(root).read()).rejects.toThrow(TeamError);
  });
});
