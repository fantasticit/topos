/**
 * 把现场装进**一个**归档（design D5）。
 *
 * ## 为什么是一个 JSON 文件，而不是 tar / zip
 *
 * 三条理由，按分量排：
 *
 *  1. **它必须能被收到它的人自己检查。** 归档的全部意义是「发给别人看」，
 *     而发出去之前最该做的一件事是 `grep` 一遍确认自己的凭证不在里面。
 *     压缩包做不到这一点——要先解开，而多数人不会解。
 *  2. **依赖白名单只允许终端渲染库**（`test/package/dependency-audit.test.ts`）。
 *     tar / zip 要么引依赖，要么自己写一个格式实现，两条都不划算。
 *  3. **单文件**本来就是要求。JSON 文档天然是单个文件，且自带层级，
 *     "会话日志""工作区清单"各占一个字段，不需要目录来表达。
 *
 * 代价如实认下：现场大时归档也大，没有压缩。真需要时用户自己 `gzip` 一下即可，
 * 而那是他的选择，不是我们替他做的默认。
 */
import { writeFile } from 'node:fs/promises';

import type { EnvTable } from '../commands/config.js';

import { collectSite, versionFacts, type SiteInput } from './collect.js';
import { OMISSION_NOTE, REPORT_PLACEHOLDER, redactConfig } from './redact.js';
import {
  REPORT_FORMAT_VERSION,
  REPORT_KIND,
  type ReportArchive,
  type SandboxSiteFacts,
} from './types.js';

export interface BuildArchiveInput extends SiteInput {
  readonly env: EnvTable;
  readonly sandbox: SandboxSiteFacts;
  readonly now: () => number;
}

/**
 * 组装归档。
 *
 * `omittedFields` 是**全归档的合计**：配置里被丢的、事件里被丢的、跨度里被丢的，
 * 一起报。分开报会让人以为「配置那一栏是 0 就没丢东西」，而丢弃恰恰最常发生在
 * 事件的自定义字段上。
 */
export async function buildArchive(input: BuildArchiveInput): Promise<ReportArchive> {
  const site = await collectSite(input);
  const config = redactConfig(input.env, site.redactor);
  return {
    kind: REPORT_KIND,
    formatVersion: REPORT_FORMAT_VERSION,
    generatedAt: input.now(),
    run: input.location,
    redaction: {
      policy: 'whitelist',
      placeholder: REPORT_PLACEHOLDER,
      omittedFields: site.omitted + config.omitted,
      note: OMISSION_NOTE,
    },
    versions: versionFacts(),
    sandbox: input.sandbox,
    config: config.value,
    session: site.session,
    spans: site.spans,
    workspace: site.workspace,
  };
}

/** 缺省文件名。带 runId，好让同一个目录下多份现场不互相覆盖。 */
export function defaultArchiveName(runId: string): string {
  return `topos-report-${runId}.json`;
}

/** 序列化。**缩进不是装饰**：归档要能被人直接读、直接 grep。 */
export function serializeArchive(archive: ReportArchive): string {
  return `${JSON.stringify(archive, null, 2)}\n`;
}

export async function writeArchive(target: string, archive: ReportArchive): Promise<void> {
  await writeFile(target, serializeArchive(archive), 'utf8');
}
