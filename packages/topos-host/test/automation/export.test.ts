/**
 * 定时任务的**诊断信息导出**：把排障要用的那几样凑成一份文件，让用户发得出来。
 *
 * ## 它要回答的问题
 *
 * 用户报过一个查不动的现象：「编辑之后旧的还在跑、新的不生效」。那次调查卡在
 * **拿不到现场**——它发生在另一台机器上，而判断"那次编辑到底落盘没有"只需要两样
 * 东西：盘上那份文档的**原始字节**与它的**最后保存时刻**。运行记录里每一条又都带着
 * 触发那一刻的任务定义快照，两相对照就能说清后台服务当时读到的是哪一版。
 *
 * 所以这份包里装的不是"我们觉得有用的摘要"，是**原样的事实**：
 *
 *  - 任务文档的原文（不是解析后的对象——解析层若改写了什么，只有原字节说得出真相）；
 *  - 读不出来的那些也在，带着它们各自那条错（`listTasks` 撞上一份坏文档会整份抛，
 *    而那份坏文档正是最要紧的现场）；
 *  - 每条任务的运行记录，连同其中的定义快照；
 *  - 环境事实与后台服务此刻的处境。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { handleAutomation } from '@/automation-rpc.js';
import {
  automationTaskDirSegments,
  automationTaskKey,
  type AutomationTask,
} from '@/automation/store.js';
import { automationStoreFor, provideAutomationScheduler } from '@/automation/wiring.js';
import type { ToposHost } from '@/host.js';

import { withHost } from '../support.js';

const TASK: AutomationTask = {
  taskId: 'daily-report',
  name: '每日晨报',
  enabled: true,
  workspaceId: 'w1',
  prompt: '汇总昨天的进展。',
  approvedMode: 'read-only',
  timeZone: 'Asia/Shanghai',
  graceSeconds: 300,
  effectiveRange: { fromDate: null, untilDate: null },
  trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
};

interface ExportedTask {
  readonly taskId: string;
  readonly path: string;
  readonly raw?: string;
  readonly parseError?: string;
  readonly savedAtEpochMs?: number;
}

interface Bundle {
  readonly kind: string;
  readonly version: number;
  readonly exportedAt: number;
  readonly environment: Record<string, unknown>;
  readonly scheduler: { readonly state: string };
  readonly tasks: readonly ExportedTask[];
  readonly runs: readonly { readonly taskId: string; readonly records: readonly unknown[] }[];
}

async function exportBundle(
  host: ToposHost,
): Promise<{ receipt: Record<string, unknown>; bundle: Bundle }> {
  const receipt = (await handleAutomation(host, 'automation.export', {})) as unknown as Record<
    string,
    unknown
  >;
  const target = receipt.path;
  if (typeof target !== 'string') {
    throw new Error(`回执里没有落点：${JSON.stringify(receipt)}`);
  }
  return { receipt, bundle: JSON.parse(await readFile(target, 'utf8')) as Bundle };
}

/** 往任务目录里塞一份**真的坏掉的**文档：列举得到、解析不了。 */
async function seedBroken(host: ToposHost, taskId: string): Promise<void> {
  const dir = path.join(host.process.home, ...automationTaskDirSegments(host.userId));
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, `${taskId}.json`), '{ "graceSeconds": -1 }', 'utf8');
}

describe('导出诊断信息', () => {
  it('落在数据根的 diagnostics 目录下，回执指得到那个文件', async () => {
    await withHost(async (host) => {
      const { receipt, bundle } = await exportBundle(host);

      expect(String(receipt.path)).toContain(path.join(host.process.home, 'diagnostics'));
      expect(String(receipt.path).endsWith('.json')).toBe(true);
      expect(bundle.kind).toBe('topos.automation.diagnostics');
      expect(bundle.version).toBe(1);
    });
  });

  it('任务文档的**原文**在包里，连同它最后一次保存的时刻', async () => {
    await withHost(async (host) => {
      await automationStoreFor(host).writeTask(TASK);

      const { bundle } = await exportBundle(host);

      const row = bundle.tasks.find((one) => one.taskId === TASK.taskId);
      expect(row?.path).toBe(automationTaskKey(host.userId, TASK.taskId));
      // **原样的字节**：解析后的对象说不出"解析层有没有改写过什么"。
      expect(JSON.parse(row?.raw ?? '{}')).toMatchObject({ name: '每日晨报', enabled: true });
      expect(typeof row?.savedAtEpochMs).toBe('number');
      expect(row?.parseError).toBeUndefined();
    });
  });

  /**
   * **读不出来的那份也要在包里。**
   *
   * 「定时任务」那一页撞上一份坏文档会整份读不出来（`listTasks` 的语义），而那份
   * 坏文档恰恰是排障最想看的东西。整包因为一份坏文档而导不出来，等于把唯一的线索
   * 连同其余全部事实一起弄丢。
   */
  it('读不出来的那份带着它那条错一起进包，其余的照旧', async () => {
    await withHost(async (host) => {
      await automationStoreFor(host).writeTask(TASK);
      await seedBroken(host, 'broken-one');

      const { bundle } = await exportBundle(host);

      const broken = bundle.tasks.find((one) => one.taskId === 'broken-one');
      expect(broken?.parseError ?? '').not.toBe('');
      expect(broken?.raw).toContain('graceSeconds');
      // 好的那条一个字都没少。
      expect(bundle.tasks.map((one) => one.taskId).sort()).toEqual(['broken-one', 'daily-report']);
    });
  });

  it('运行记录连同其中的定义快照一并带上', async () => {
    await withHost(async (host) => {
      const store = automationStoreFor(host);
      await store.writeTask(TASK);
      await store.appendRun({
        task: TASK,
        windowKey: 'sched.v1:daily-report:1',
        status: 'claimed',
        detail: '已到达触发时间，本次执行已提交。',
      });

      const { receipt, bundle } = await exportBundle(host);

      const runs = bundle.runs.find((one) => one.taskId === TASK.taskId)?.records ?? [];
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({ status: 'claimed', task: { name: '每日晨报' } });
      expect(receipt.taskCount).toBe(1);
      expect(receipt.runCount).toBe(1);
    });
  });

  it('环境事实与后台服务那一档都在——时间类故障靠它们才判得动', async () => {
    await withHost(async (host) => {
      provideAutomationScheduler(host, () => ({
        state: 'running',
        detail: '后台服务运行正常。',
      }));

      const { bundle } = await exportBundle(host);

      expect(bundle.environment).toMatchObject({
        userId: host.userId,
        home: host.process.home,
        platform: process.platform,
      });
      expect(typeof bundle.environment.hostTimeZone).toBe('string');
      expect(typeof bundle.exportedAt).toBe('number');
      expect(bundle.scheduler.state).toBe('running');
    });
  });

  it('导两次是两份文件，后一次不覆盖前一次', async () => {
    await withHost(async (host) => {
      const first = await exportBundle(host);
      const second = await exportBundle(host);

      expect(String(second.receipt.path)).not.toBe(String(first.receipt.path));
    });
  });
});
