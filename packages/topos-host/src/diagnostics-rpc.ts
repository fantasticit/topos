/**
 * 诊断信息的控制面：`diagnostics.*` 三条。
 *
 * ## 为什么它们从 `automation.*` 里搬了出来
 *
 * 这份包此前叫 `automation.export`，因为它当时确实只装定时任务。现在它装的是
 * **用户挑中的任务与对话的全部运行现场**，而手工开的对话与定时任务毫无关系——
 * 一个叫 automation 的方法回一份装着手工对话正文的包，是在方法名上说假话。
 *
 * 旧名**直接换掉，不留别名**：这套方法的消费者只有桌面界面一个，而它与 sidecar
 * 同版本一起发（命令行那个包根本不依赖本包）。留一个别名等于留一条没有任何调用者、
 * 也没有任何用例守得住的死代码。
 *
 * ## 三条各回答一个问题
 *
 *  - `diagnostics.targets`——**有哪些可挑的**。不读任何一份完整日志。
 *  - `diagnostics.export`——**把挑中的那些原样交出去**。
 *  - `diagnostics.reveal-export`——**把落点打开给用户看**。
 *
 * ## 入参怎么收
 *
 * `taskIds` / `sessionIds` 两样都是可选的**字符串数组**，**两样都缺席即全导**。
 * 收成可选而不是"必填但可以是空数组"，是因为这两件事的意思不同：给了空数组是
 * "这一组我一条都没勾"，缺席是"我没有表达过选择"。前者在只勾了对话的那一次是
 * 用户的明确意思。
 *
 * 数组里混进非字符串时**当场拒绝**，不悄悄滤掉：滤掉的结果是用户勾了五条、包里
 * 只有四条，而没有任何一处说得出少的是哪一条。
 */
import { collectDiagnosticsTargets, type DiagnosticsTargets } from './diagnostics/targets.js';
import {
  createDiagnostics,
  type DiagnosticsExportReceipt,
  type DiagnosticsPort,
} from './diagnostics/export.js';
import type { DiagnosticsSelection } from './diagnostics/bundle.js';
import { HostError } from './errors.js';
import type { ToposHost } from './host.js';

/**
 * 在册的方法名。`control.ts` 用它注册，用例用它保证注册表与实现对得上。
 */
export const DIAGNOSTICS_METHODS = [
  'diagnostics.targets',
  'diagnostics.export',
  'diagnostics.reveal-export',
] as const;

export type DiagnosticsResult =
  DiagnosticsTargets | DiagnosticsExportReceipt | { readonly path: string };

/**
 * 一组标识。**缺席与空数组是两回事**（理由见文件头），因此缺席时回 `undefined`。
 *
 * `what` 是**给用户读的中文名**，不是那个参数键：一句「收到的「taskIds」不是一组
 * 有效的标识」半中文半代码，正是 `rules/user-facing-copy.md` 第一条禁令说的
 * "把内部标识当名词抛给用户"（`asset-rpc.ts` 的 `assetKindLabelOf` 是同一条的范例）。
 */
function idsOf(
  params: Record<string, unknown>,
  field: string,
  what: string,
): readonly string[] | undefined {
  const value = params[field];
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value) || value.some((one) => typeof one !== 'string' || one === '')) {
    throw new HostError(
      'DIAGNOSTICS_INVALID_SELECTION',
      `导出诊断信息时收到的${what}无效，本次导出没有执行。` +
        '这通常说明应用界面与后台服务的版本不一致。' +
        '请退出并重新打开应用；若仍然如此，请更新到同一版本后重试。',
      { rpcCode: -32602 },
    );
  }
  return value as readonly string[];
}

function selectionOf(params: Record<string, unknown>): DiagnosticsSelection {
  const plugins = pluginSelectionOf(params.plugins);
  const sessionIds = idsOf(params, 'sessionIds', '对话选择');
  return {
    ...(plugins === undefined ? {} : { plugins }),
    ...(sessionIds === undefined ? {} : { sessionIds }),
  };
}

function pluginSelectionOf(
  value: unknown,
): Readonly<Record<string, readonly string[]>> | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new HostError(
      'DIAGNOSTICS_INVALID_SELECTION',
      '插件资源选择无效，本次导出没有执行。请更新应用后重试。',
      { rpcCode: -32602 },
    );
  }
  const entries = Object.entries(value).map(([owner, ids]) => {
    if (owner === '') {
      throw new HostError('DIAGNOSTICS_INVALID_SELECTION', '插件来源为空，请更新应用后重试。', {
        rpcCode: -32602,
      });
    }
    return [owner, idsOf({ ids }, 'ids', '插件资源选择')] as const;
  });
  return Object.fromEntries(entries) as Readonly<Record<string, readonly string[]>>;
}

const HANDLERS: Record<
  string,
  (
    host: ToposHost,
    port: DiagnosticsPort,
    params: Record<string, unknown>,
  ) => Promise<DiagnosticsResult>
> = {
  'diagnostics.targets': async (host) => collectDiagnosticsTargets(host),
  'diagnostics.export': async (_host, port, params) => port.export(selectionOf(params)),
  'diagnostics.reveal-export': async (_host, port) => port.reveal(),
};

/**
 * `control.ts` 的入口。
 *
 * 每次调用现造一个 port 是**刻意的**：它是一个无状态闭包（只捉住宿主与落点目录），
 * 造多少个都不影响正确性。这与 `automationStoreFor` 那个 `WeakMap` 缓存不同——
 * 那边非缓存不可，因为 `claimRun` 的进程内串行队列只能有一条。
 */
export function handleDiagnostics(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<DiagnosticsResult> {
  const run = HANDLERS[method];
  if (run === undefined) {
    throw new HostError('UNKNOWN_METHOD', `未知方法 ${method}`, { rpcCode: -32601 });
  }
  return run(host, createDiagnostics(host), params);
}
