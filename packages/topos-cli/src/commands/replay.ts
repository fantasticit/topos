/**
 * `topos replay <sessionId>`（tasks 5.4）。
 *
 * **投影本身住在 core**（`replayEvents`）：桌面端点开一个历史会话做的是同一件事，
 * 两边各写一份的下场是同一段历史在两个宿主里长得不一样。这里只管命令行这一路的
 * 取数、渲染与退出码。
 *
 * 这里把 `replayEvents` 再导出一次：它是本命令的公开面，搬家不该让调用方跟着改导入。
 */
import { openSessionLog, recoverPendingToolPresentations, replayEvents } from '@topos/core';
import { projectConversationTextReplay } from '@topos/plugin-external-agent';

import { EXIT_CODES } from '../exit-codes.js';
import { asciiMode } from '../render/theme.js';
import { translateEvent } from '../view/translate.js';

import type { EnvTable } from './config.js';
import { resolveHome, resolveSettings } from './settings.js';
import { createPlainPrinter } from './plain.js';
import { openProcess, openWorkspace } from './runtime.js';
import type { CliIo } from '../cli.js';

export { replayEvents };

export interface ReplayDeps {
  readonly io: CliIo;
  readonly env: EnvTable;
  /** 用户主目录（引导文件的落点）。**测试注入的就是它**，生产取 `os.homedir()`。 */
  readonly homedir?: string;
}

export async function replayCommand(sessionId: string, deps: ReplayDeps): Promise<number> {
  const runtime = openProcess({
    home: resolveHome(deps.env, { homedir: deps.homedir }),
    ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
    env: deps.env,
  });
  try {
    const config = await resolveSettings(runtime, deps.env);
    const workspaceId = config.workspaceId;
    const workspace = await openWorkspace(runtime, {
      userId: config.userId,
      workspaceId,
      createIfMissing: false,
    });
    try {
      const log = openSessionLog({ store: workspace.events, sessionId });
      await recoverPendingToolPresentations({ log }).catch((error: unknown) => {
        deps.io.err(
          `会话展示信息恢复失败，已保留待恢复状态：${error instanceof Error ? error.message : String(error)}`,
        );
      });
      const records = await log.records();
      if (records.length === 0) {
        deps.io.err(`会话 ${sessionId} 在工作区 ${workspaceId} 里没有任何记录。`);
        return EXIT_CODES.USAGE;
      }
      const printer = createPlainPrinter(deps.io.out, asciiMode(deps.env as NodeJS.ProcessEnv));
      for (const event of replayEvents(records, {
        projectExtension: projectConversationTextReplay,
      })) {
        const view = translateEvent(event);
        if (view !== undefined) {
          printer.handle(view);
        }
      }
      return EXIT_CODES.OK;
    } finally {
      workspace.dispose();
    }
  } catch (error: unknown) {
    deps.io.err(error instanceof Error ? error.message : String(error));
    return EXIT_CODES.USAGE;
  } finally {
    runtime.dispose();
  }
}
