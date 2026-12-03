import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createProcessContext } from '@topos/core';
import type { PluginControlContext, ProcessExit } from '@topos/plugin-node-api';
import { createTerminalControl } from '@/control.js';

/** 真实控制器与文档存储，仅进程边界替换；新控制器模拟宿主重启丢失内存注册表。 */
export async function r35ControlFixture() {
  const home = await mkdtemp(path.join(tmpdir(), 'topos-r35-'));
  const runtime = createProcessContext({ home });
  let finish!: (exit: ProcessExit) => void;
  const exited = new Promise<ProcessExit>((resolve) => {
    finish = resolve;
  });
  const context: PluginControlContext = {
    home,
    runtime,
    userId: 'local',
    environment: { PATH: process.env.PATH ?? '' },
    sessions: {
      exists: async () => true,
      list: async () => [],
      create: async () => undefined,
      phase: () => 'idle',
    },
    processTasks: {
      open: async () => ({
        close: async () => undefined,
        processes: {
          workspaceCwd: { kind: 'workspace' } as never,
          launch: async () => ({
            exited,
            write: async () => undefined,
            resize() {},
            end() {},
            stop: async () => {
              finish({ code: 0 });
            },
          }),
        },
      }),
    },
  };
  const first = createTerminalControl();
  const opened = (await first.handle(context, 'terminal.open', {
    workspaceId: 'w',
    sessionId: 'a',
    requestId: 'request-a',
    columns: 80,
    rows: 24,
  })) as { id: string; generation: string; state: string };
  const restarted = createTerminalControl();
  return {
    context,
    first,
    opened,
    restarted,
    dispose: () => rm(home, { recursive: true, force: true }),
  };
}
