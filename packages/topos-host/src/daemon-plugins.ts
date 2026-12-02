/**
 * 后台服务的插件运行时：发现目录、跑迁移，再按模式激活或只做发现
 * （`plugin-activation-gate.ts`）。从 `main.ts` 分出来，那边要守单文件行数上限。
 */
import path from 'node:path';

import { createProcessContext } from '@topos/core';
import {
  migrationBlocksOf,
  projectionDroppedLogLine,
  runPluginMigrations,
  startFilesystemPluginRuntimeHost,
  type BundledContentVerification,
  type PluginRuntimeHost,
} from '@topos/plugin-runtime';

import type { RotatingLog, StderrLike } from './health/index.js';
import type { DaemonOptions, StartupTarget } from './main.js';
import {
  bundledCatalogVerificationOf,
  shippedPluginCatalogRootOf,
} from './plugin-catalog-trust.js';
import type { PhaseMark } from './startup-timeline.js';

export interface DaemonPluginParts {
  readonly options: DaemonOptions;
  readonly target: StartupTarget;
  readonly catalogRoot: string | undefined;
  readonly mark: PhaseMark;
  readonly stderr: StderrLike;
  readonly log: RotatingLog;
}

export async function startDaemonPlugins(parts: DaemonPluginParts): Promise<PluginRuntimeHost> {
  const { options, target, catalogRoot, mark, stderr, log } = parts;
  // 随发行物目录不逐字节重算：理由与判据见 `topos-bundled-catalog-trust`。判错会退回冷启动
  // 几十秒的旧行为而没有任何一处会说，所以这次走的是哪一种要进日志。
  const verification = await catalogVerificationOf(options, catalogRoot, mark);
  const installationContext = createProcessContext({ home: target.home });
  try {
    const plugins = await startFilesystemPluginRuntimeHost({
      ...(catalogRoot === undefined || verification === undefined
        ? {}
        : { bundledRoot: catalogRoot, bundledContentVerification: verification }),
      localRoot: path.join(target.home, 'plugins'),
      installationDocs: installationContext.docs,
      // 本地包等宿主读到用户启停偏好后再载入，覆盖同步与延后两种启动模式。
      enabled: (manifest, source) =>
        source === 'local'
          ? options.deferPluginActivation === true
          : manifest.capability.defaultEnabled,
      // 插件伪造投影被守卫丢弃时留一行痕（经 stderr 捕获进 sidecar 日志），不带事件载荷。
      onProjectionDropped: (notice) => {
        stderr.write(projectionDroppedLogLine(notice));
      },
      // 只进日志，不走 stderr：28 行耗时不该出现在 `topos daemon start` 的终端里。
      onStartupTrace: (line) => {
        log.write(`[topos-host] plugin-trace ${line}`);
      },
      ...(options.deferPluginActivation === true ? { deferActivation: true } : {}),
      beforeActivation: async (catalog) => {
        const migrationContext = createProcessContext({ home: target.home });
        try {
          return migrationBlocksOf(await runPluginMigrations(migrationContext.docs, catalog));
        } finally {
          migrationContext.dispose();
        }
      },
    });
    for (const diagnostic of plugins.diagnostics) {
      if (diagnostic.source === 'local') {
        log.write(`[topos-host] plugin-local ${diagnostic.packageRoot}：${diagnostic.reason}`);
      }
    }
    return plugins;
  } finally {
    installationContext.dispose();
  }
}

/**
 * 这次插件目录走哪种校验，并把结论记进阶段日志。随发行物目录不逐字节重算（理由与判据见
 * `topos-bundled-catalog-trust`）；判错会退回冷启动几十秒的旧行为而没有任何一处会说，所以要进日志。
 */
async function catalogVerificationOf(
  options: DaemonOptions,
  catalogRoot: string | undefined,
  mark: PhaseMark,
): Promise<BundledContentVerification | undefined> {
  if (catalogRoot === undefined) {
    return undefined;
  }
  const verification = await bundledCatalogVerificationOf(
    catalogRoot,
    options.shippedPluginCatalogRoot ?? shippedPluginCatalogRootOf(),
    options.env ?? {},
  );
  mark('startup.catalog', { mode: verification });
  return verification;
}
