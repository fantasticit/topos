/**
 * 宿主的**专家包来源**：召唤目录、头像、成员组、派生运行专家清单与外部运行共用的那一份。
 *
 * 旧 `toposKernel` 轨删除（design §23.1）之前，随仓预制的这批专家包藏在内核插件那轮
 * 装配里（同一个承诺），于是「预制 + 三方」是一张表。三方那一半随旧轨整块删掉，
 * 预制这一半不是旧轨，由这里接手。
 *
 * - **每个宿主只收一次**（按宿主记忆承诺，在 await 之前就记下）：消费者是按运行、按
 *   召唤调用的，并发两次不该各读一遍磁盘，更不该在清单里各出现一次。
 * - 预制的读不出来是**我们自己的**手滑，逐条经 `onPluginNotice`（缺省 `stderr`）喊出来。
 * - 来源可由 `HostOptions.expertPackages` 替换（测试注入非预制包用），缺省即
 *   `@topos/experts` 那一批，工具面由本宿主的 `EXPERT_PACKAGE_DEFAULTS` 给。
 */
import type { ExpertPackageCollection, LoadedExpertPackage } from '@topos/core';
import { builtinExpertPackages } from '@topos/experts';

import { EXPERT_PACKAGE_DEFAULTS } from './expert-package-defaults.js';
import type { ToposHost } from './host.js';

const collections = new WeakMap<ToposHost, Promise<ExpertPackageCollection>>();

function collectionOf(host: ToposHost): Promise<ExpertPackageCollection> {
  const known = collections.get(host);
  if (known !== undefined) {
    return known;
  }
  const source = host.expertPackages ?? (() => builtinExpertPackages(EXPERT_PACKAGE_DEFAULTS));
  const pending = source().then((found) => {
    const say =
      host.onPluginNotice ?? ((line: string): void => void process.stderr.write(`${line}\n`));
    for (const one of found.rejected) {
      say(`[topos-host] BUILTIN_EXPERT_PACKAGE_INVALID ${one.pluginId}：${one.reason}`);
    }
    return found;
  });
  collections.set(host, pending);
  return pending;
}

/** 这台宿主上的专家包（预制，或 `HostOptions.expertPackages` 给的那一批）。 */
export async function hostExpertPackagesOf(
  host: ToposHost,
): Promise<readonly LoadedExpertPackage[]> {
  return (await collectionOf(host)).packages;
}

/** 同一次收集结果里直接叠进专家链的那一份（供 `expertsWithPlugins`）。 */
export async function hostPackagedExpertsOf(
  host: ToposHost,
): Promise<ExpertPackageCollection['expertSources']> {
  return (await collectionOf(host)).expertSources;
}
