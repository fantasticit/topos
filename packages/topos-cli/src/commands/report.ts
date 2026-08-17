/**
 * `topos report <runId>`（tasks 6，design D5，spec「可复现的现场导出」）。
 *
 * 一次运行的现场打包成**一个**归档，交给别人看。因此本命令上最要紧的两条，
 * 一条是脱敏（在 `src/report/redact.ts`），另一条写在这里：
 *
 * **对已被清理或不存在的运行，给出可读的失败而非崩溃。**
 *
 * 这不是礼貌问题。现场导出被用到的时刻，多半是"刚出了点事"；此时再抛一个
 * `ENOENT: no such file or directory, open '/Users/…/events-00000.jsonl'`，
 * 用户拿到的信息是"命令行也坏了"，而实际情况只是那次运行的记录已经不在了。
 * 三种缺席各有各的措辞：**索引里没有**、**工作区不在了**、**日志空了**。
 */
import path from 'node:path';

import { StoreError, isIndexableRunId } from '@topos/core';

import { EXIT_CODES } from '../exit-codes.js';
import { buildArchive, defaultArchiveName, writeArchive } from '../report/index.js';
import type { ReportArchive } from '../report/index.js';

import type { EnvTable } from './config.js';
import { resolveHome } from './settings.js';
import { collectSandboxFacts } from './doctor.js';
import { openProcess } from './runtime.js';
import type { CliIo } from '../cli.js';

export interface ReportArgs {
  readonly runId: string;
  /** 归档写到哪儿。缺省是当前目录下的 `topos-report-<runId>.json`。 */
  readonly out: string | undefined;
  /** 是否把工作区文件正文一并打包。**缺省 false**（design D5）。 */
  readonly includeFiles: boolean;
}

export interface ReportDeps {
  readonly io: CliIo;
  readonly env: EnvTable;
  readonly now?: () => number;
  /** 归档落盘的目录，缺省进程当前目录。测试注入临时目录。 */
  readonly cwd?: string;
  /** 用户主目录（引导文件的落点）。**测试注入的就是它**，生产取 `os.homedir()`。 */
  readonly homedir?: string;
}

/** 归档写完后打给用户看的那几行。**它必须说清"含没含文件正文"。** */
export function formatReport(target: string, archive: ReportArchive): string {
  return [
    `现场已导出：${target}`,
    `  运行 ${archive.run.runId} · 会话 ${archive.run.sessionId} · 工作区 ${archive.run.workspaceId}`,
    `  会话事件 ${archive.session.eventCount} 条（分片 ${archive.session.segmentCount} 个）` +
      ` · 跨度 ${archive.spans.present ? `${archive.spans.count} 条` : '未产出'}`,
    `  沙箱 ${archive.sandbox.backend ?? '（无可用后端）'}，强制完整性 ` +
      `${archive.sandbox.enforcement ?? '（未知）'}`,
    `  工作区文件 ${archive.workspace.fileCount} 个` +
      `（${archive.workspace.includesContents ? '**含正文**' : '仅清单与摘要，不含正文'}）`,
    `  脱敏：白名单，${archive.redaction.omittedFields} 个未登记字段未导出`,
    '发出去之前请自己看一眼——归档是纯文本，grep 得动。',
  ].join('\n');
}

/** 找不到运行时的措辞。**点名三种可能**，用户才知道下一步该看哪儿。 */
function notFoundMessage(runId: string, home: string): string {
  return (
    `没有找到运行 ${runId} 的记录。可能是：它从未在本机跑过；` +
    `AGENT_HOME（${path.basename(home)}）已被清理；或者标识抄错了。` +
    '本机跑过的运行会在起跑的第一步登记，登记不在就说明现场也不在。'
  );
}

/**
 * **索引坏了不是"查不到"。**
 *
 * `@topos/core` 的运行索引刻意把这两种结局分开（查不到返回 `null`，坏了抛
 * `StoreError`），宿主这一侧就不能再把它们合回去：合回去等于把一次数据事故
 * 变成一场对着并不存在的 bug 的搜捕——用户会去找"我那次运行去哪了"，
 * 而真相是那一条记录本身写坏了。
 */
function isCorruptIndex(error: unknown): error is StoreError {
  return error instanceof StoreError && error.code === 'CORRUPT_DOC';
}

export async function reportCommand(args: ReportArgs, deps: ReportDeps): Promise<number> {
  // 校验用 core 的判据而不是本包另抄一份：抄一份就必然出现"core 索引得了、
  // 命令行却说标识非法"这种谁都解释不了的分歧。
  if (!isIndexableRunId(args.runId)) {
    deps.io.err(
      `运行标识非法：${JSON.stringify(args.runId)}；` +
        '不得为空、不得是 . 或 ..、不得含路径分隔符或首尾空白。',
    );
    return EXIT_CODES.USAGE;
  }
  const runtime = openProcess({
    home: resolveHome(deps.env, { homedir: deps.homedir }),
    ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
    env: deps.env,
  });
  try {
    const location = await runtime.runIndex.lookup(args.runId);
    if (location === null) {
      deps.io.err(notFoundMessage(args.runId, runtime.home));
      return EXIT_CODES.USAGE;
    }
    const archive = await buildArchive({
      runtime,
      env: deps.env,
      location,
      includeFiles: args.includeFiles,
      sandbox: collectSandboxFacts(deps.env),
      now: deps.now ?? Date.now,
    });
    const target = path.resolve(
      deps.cwd ?? process.cwd(),
      args.out ?? defaultArchiveName(args.runId),
    );
    await writeArchive(target, archive);
    deps.io.out(formatReport(target, archive));
    return EXIT_CODES.OK;
  } catch (error: unknown) {
    if (isCorruptIndex(error)) {
      // 与"没有这一条"分开报：措辞里必须出现"坏了"，否则用户会去找一次并不存在的丢失。
      deps.io.err(`运行 ${args.runId} 的索引条目坏了，不是查不到：${error.message}`);
      return EXIT_CODES.USAGE;
    }
    // 工作区被删、日志分片被删、目标路径写不进去——一律如实报一行，不抛栈。
    deps.io.err(
      `导出运行 ${args.runId} 的现场失败：${error instanceof Error ? error.message : String(error)}`,
    );
    return EXIT_CODES.USAGE;
  } finally {
    runtime.dispose();
  }
}
