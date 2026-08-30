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

/** 一份读起来就炸的 `DocStore`：IO / 权限那一类失败，与"文档内容坏了"是两回事。 */
function unreadableDocs(): DocStore {
  return {
    read: async () => {
      throw new Error('EACCES');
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
   * **退回缺省的同时必须留一行痕。**
   *
   * 缺省是"全开"，也就是用户在界面上明确拨掉的那几块会全部回来。这一档若静默，
   * 用户看到的是自己关掉的能力块自己长了回来，而排障时盘上一个字都没有。
   */
  it('文档内容坏了：那一行痕落到调用方给的落点上，不是一句静默的 catch', async () => {
    await withHost(async (host) => {
      await host.process.docs.write(DISABLED_KEY, '{ 这不是 JSON');
      const said: string[] = [];

      await readDisabledCapabilities(host.process.docs, (line) => said.push(line));

      expect(said).toHaveLength(1);
    });
  });

  it('读盘本身出岔子（权限、IO）走的是同一档：不抛、退回缺省、留痕', async () => {
    const said: string[] = [];

    const disabled = await readDisabledCapabilities(unreadableDocs(), (line) => said.push(line));

    expect({ ids: [...disabled], said: said.length }).toEqual({ ids: [], said: 1 });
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
