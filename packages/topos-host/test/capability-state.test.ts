/**
 * 能力块偏好的**读方**：这份文档坏掉之后会怎样。
 *
 * 这一格从前是一句注释与一句实现互相矛盾：注释写着「读不出来即当作没关过」，
 * 实现是一句**裸的 `JSON.parse`**。于是手工改坏 `capabilities/disabled.json`
 * 的真实后果不是退回缺省全开，而是每一个读它的地方当场抛——列能力块的控制面、
 * 每一轮装配、调度循环每一拍。
 *
 * 两条判据，缺一条这份文件就守不住它声称守的东西：
 *
 * 1. **不抛，退回"一块都没关过"**——那是注释里写着的那一档；
 * 2. **留一行痕**——退回缺省会把用户明确关掉的那几块安静地全放回来，
 *    一句什么都不说的 `catch` 让这件事没有任何一处说得出为什么。
 *
 * ## 第二条从前只数行数，那把尺子量不出它要量的东西
 *
 * 断言写的是 `said` 的**长度**。把那行痕里的 `：${String(error)}` 删掉，两条照样绿——
 * 而排障的人从此分不出「用户把 JSON 改坏了」与「这台机器读不动这个文件」：前者他要去
 * 修那份文档，后者他要去看权限，两条路一步都不重合。
 *
 * 尺子照 `@topos/plugin-automation` 的 `wiring.test.ts` 挪：那边钉的是**原始错误本身**
 * （`expect(seen).toEqual([thrown])`）。这一层的出口收的是一行字符串而不是错误对象，
 * 于是判据落在**那条错自己的话有没有活着到达落点**，以及**两档说的不是同一句**。
 */
import { describe, expect, it } from 'vitest';

import type { DocStore } from '@topos/core';

import {
  createCapabilityStateTrace,
  readDisabledCapabilities,
  writeDisabledCapabilities,
} from '@/capability-state.js';

import { withHost } from './support.js';

const DISABLED_KEY = 'capabilities/disabled.json';

/**
 * 一份读起来就炸的 `DocStore`：IO / 权限那一类失败，与"文档内容坏了"是两回事。
 *
 * 错误的措辞照真实的 `fs` 来（`EACCES: permission denied, open '…'`）：下面那几条断的
 * 是**这条错自己的话有没有活着到达落点**，而 `EACCES` 正是排障的人一眼要找的那个词。
 */
const EACCES_SAID = "EACCES: permission denied, open 'capabilities/disabled.json'";

function unreadableDocs(): DocStore {
  return {
    read: async () => {
      throw new Error(EACCES_SAID);
    },
    write: async () => undefined,
    remove: async () => undefined,
  } as unknown as DocStore;
}

describe('能力块偏好读不出来时', () => {
  it('文档内容坏了：不抛，按「一块都没关过」处理', async () => {
    await withHost(async (host) => {
      await host.process.docs.write(DISABLED_KEY, '{ 这不是 JSON');
      const said: string[] = [];

      const disabled = await readDisabledCapabilities(host.process.docs, (line) => said.push(line));

      expect([...disabled]).toEqual([]);
    });
  });

  /**
   * **退回缺省的同时必须留一行痕，而且那行痕得说得出是什么坏了。**
   *
   * 缺省是"全开"，也就是用户在界面上明确拨掉的那几块会全部回来。这一档若静默，
   * 用户看到的是自己关掉的能力块自己长了回来，而排障时盘上一个字都没有。
   *
   * 断言不停在"响了一声"上：`JSON.parse` 抛的是 `SyntaxError`，那是"这份文档的内容
   * 写坏了"唯一说得出口的地方，而下一步（去修那份文档）就从它来。只数行数的话，
   * 把 `：${String(error)}` 删掉照样绿。
   */
  it('文档内容坏了：那一行痕落到调用方给的落点上，并且说得出是内容坏了', async () => {
    await withHost(async (host) => {
      await host.process.docs.write(DISABLED_KEY, '{ 这不是 JSON');
      const said: string[] = [];

      await readDisabledCapabilities(host.process.docs, (line) => said.push(line));

      expect({ lines: said.length, cause: said[0]?.includes('SyntaxError') }).toEqual({
        lines: 1,
        cause: true,
      });
    });
  });

  it('读盘本身出岔子（权限、IO）走的是同一档：不抛、退回缺省、留痕，且原话还在', async () => {
    const said: string[] = [];

    const disabled = await readDisabledCapabilities(unreadableDocs(), (line) => said.push(line));

    expect({
      ids: [...disabled],
      lines: said.length,
      cause: said[0]?.includes(EACCES_SAID),
    }).toEqual({ ids: [], lines: 1, cause: true });
  });

  /**
   * **两档必须分得开。**
   *
   * 上面两条各自成立，仍然拦不住一句"无法读取能力块的启用偏好"打发掉全部两档——
   * 那时排障的人手里只有一句话，而它对应两条完全不重合的下一步（去修那份文档 /
   * 去看那个文件的权限）。这条把"分得开"本身钉下来。
   */
  it('内容坏了与读不动，两档说的不是同一句话', async () => {
    await withHost(async (host) => {
      await host.process.docs.write(DISABLED_KEY, '{ 这不是 JSON');
      const broken: string[] = [];
      const denied: string[] = [];

      await readDisabledCapabilities(host.process.docs, (line) => broken.push(line));
      await readDisabledCapabilities(unreadableDocs(), (line) => denied.push(line));

      expect(broken[0] === denied[0]).toBe(false);
    });
  });

  /**
   * **痕不许变成噪音。** 读得回来的那一路一行都不写——写了的话，调度循环每 30 秒
   * 一条、一天 2880 条，而真正坏掉的那一次淹在里面。
   */
  it('读得回来的那一路一行痕都不留', async () => {
    await withHost(async (host) => {
      await writeDisabledCapabilities(host.process.docs, new Set(['automation']));
      const said: string[] = [];

      const disabled = await readDisabledCapabilities(host.process.docs, (line) => said.push(line));

      expect({ ids: [...disabled], said }).toEqual({ ids: ['automation'], said: [] });
    });
  });

  /**
   * **语法合法、形状不对的那一份**（`{"ids":"automation"}`，`ids` 不是数组）。
   *
   * 它今天走的是 `Array.isArray` 那一句的 `else`：返回空集，**一行痕都不留**，
   * 五条用例一条都没覆盖。
   *
   * 判据与坏 JSON 那一档是同一条，而且答案也一样：**用户在界面上关掉的那几块会安静地
   * 全部回来，没有任何一处说得出为什么。** 两档在盘上的样子不同（一个 `JSON.parse` 就
   * 炸，一个解析得干干净净），在用户屏幕上的样子一模一样——他关掉的东西自己长了回来。
   * 唯一的差别是这一档更难自己发现：那份文档打开来看着完全正常。
   *
   * 集合本身回空集是对的（不抛、退回缺省），下面那条钉的是它；痕由再下面那条钉。
   */
  it('形状不对的文档：不抛，同样按「一块都没关过」处理', async () => {
    await withHost(async (host) => {
      await host.process.docs.write(DISABLED_KEY, JSON.stringify({ ids: 'automation' }));

      const disabled = await readDisabledCapabilities(host.process.docs, () => undefined);

      expect([...disabled]).toEqual([]);
    });
  });

  /**
   * **这一档今天没有痕，而它该有。**
   *
   * 补痕要改的是 `src/capability-state.ts`（`Array.isArray` 那一句的 `else` 分支），
   * 那份文件不在本次改动的范围内，因此这条先以 `it.fails` 的形态立在这里：它说的是
   * "这条断言今天不成立，而它该成立"。**实现补上的那一刻，这条会以「预期失败却通过了」
   * 红出来**，逼动手的人把这个标记删掉——它不会像 `skip` 那样烂在这里。
   */
  it.fails('形状不对的文档：也该留一行痕（今天没有，见注释）', async () => {
    await withHost(async (host) => {
      await host.process.docs.write(DISABLED_KEY, JSON.stringify({ ids: 'automation' }));
      const said: string[] = [];

      await readDisabledCapabilities(host.process.docs, (line) => said.push(line));

      expect(said).toHaveLength(1);
    });
  });

  /** 文档压根不在（缺省形态）同样不是"读不出来"：不留痕。 */
  it('文档不存在不算读不出来', async () => {
    await withHost(async (host) => {
      const said: string[] = [];

      const disabled = await readDisabledCapabilities(host.process.docs, (line) => said.push(line));

      expect({ ids: [...disabled], said }).toEqual({ ids: [], said: [] });
    });
  });
});

/**
 * **每拍一次那条路上的去重**（`main.ts` 的 `enabled` 闭包）。
 *
 * 这一格此前是个真裂缝，而且两边的用例各自都绿：`readDisabledCapabilities` 兜住坏
 * 文档之后**不再抛**，于是调度循环内部那个去重器（`createSwitchReporter`）在产线上
 * 根本走不到；而这一侧每调一次写一行，循环每 30 秒调一次——**一天 2880 行原样保留，
 * 只是换了个写者**。上面那几条只看得见单次调用，看不见循环的乘法。
 *
 * 五 MiB 的轮转日志九天就被挤满，而这一轮新接进同一份日志的每一条出口（调度器探针、
 * 心跳、调度出错）都指着它当唯一落点——淹掉它，那些出口的收益一起没了。
 */
describe('每拍都会走的那条路：同一句话不刷屏', () => {
  it('连着三拍读不回来，只说一次', () => {
    const said: string[] = [];
    const trace = createCapabilityStateTrace((line) => said.push(line));

    for (let tick = 0; tick < 3; tick += 1) {
      trace('无法读取能力块的启用偏好：坏了');
    }

    expect(said).toHaveLength(1);
  });

  it('措辞变了要重新说——那是另一件事坏了', () => {
    const said: string[] = [];
    const trace = createCapabilityStateTrace((line) => said.push(line));

    trace('无法读取能力块的启用偏好：语法错');
    trace('无法读取能力块的启用偏好：权限不足');

    expect(said).toHaveLength(2);
  });

  /**
   * **恢复过一次之后重新坏掉，要重新说。** 只记"上一句是什么"的话，坏→好→又坏的
   * 第二次会被吃掉，而那一次恰恰是最该说的：用户以为自己修好了。
   */
  it('中间恢复过一次，同样的毛病再犯时重新说', () => {
    const said: string[] = [];
    const trace = createCapabilityStateTrace((line) => said.push(line));

    trace('无法读取能力块的启用偏好：坏了');
    trace(undefined);
    trace('无法读取能力块的启用偏好：坏了');

    expect(said).toHaveLength(2);
  });

  it('一直读得回来时一行都不写', () => {
    const said: string[] = [];
    const trace = createCapabilityStateTrace((line) => said.push(line));

    for (let tick = 0; tick < 3; tick += 1) {
      trace(undefined);
    }

    expect(said).toEqual([]);
  });
});
