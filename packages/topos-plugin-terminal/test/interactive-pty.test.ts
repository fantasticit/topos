import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { createProcessContext } from '@topos/core';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { createNodeProcessSupervisor } from '@topos/plugin-node-api/node';
import { createTerminalControl } from '@/control.js';

it.skipIf(process.platform === 'win32')(
  '真实隔离 PTY：回显、方向键历史、尺寸和 Ctrl+C',
  async () => {
    const home = await mkdtemp(path.join(tmpdir(), 'topos-r27a-'));
    const runtime = createProcessContext({ home });
    const supervisor = createNodeProcessSupervisor({ resolveProgram: async () => '/bin/bash' });
    const control = createTerminalControl();
    const context: PluginControlContext = {
      home,
      userId: 'local',
      runtime,
      sessions: {
        exists: async () => true,
        list: async () => [],
        create: async () => undefined,
        phase: () => 'idle',
      },
      processTasks: {
        open: async () => ({
          processes: {
            workspaceCwd: { kind: 'workspace' } as never,
            launch: (options) =>
              supervisor.launch({
                command: '/bin/bash',
                args: ['--noprofile', '--norc', '-i'],
                cwd: home,
                env: { PATH: '/usr/bin:/bin', HISTFILE: '/dev/null', PS1: 'PROMPT> ' },
                pty: options.pty,
                stdout: options.stdout,
                stderr: options.stderr,
              }),
          },
          close: async () => undefined,
        }),
      },
    };
    try {
      const opened = (await control.handle(context, 'terminal.open', {
        workspaceId: 'w',
        sessionId: 's',
        requestId: 'r27a',
        columns: 80,
        rows: 24,
      })) as Record<string, unknown>;
      expect(opened.state).toBe('running');
      const params = {
        workspaceId: 'w',
        sessionId: 's',
        id: opened.id,
        generation: opened.generation,
      };
      const act = (method: string, extra: Record<string, unknown> = {}) =>
        control.handle(context, method, { ...params, ...extra });
      const lines = async () => {
        const output = (await act('terminal.read')) as { chunks: { text: string }[] };
        return output.chunks
          .map((chunk) => chunk.text)
          .join('')
          .split(/\r?\n/u);
      };
      await act('terminal.write', { text: "printf '\\nR27A_PRINTF\\n'\r" });
      await vi.waitFor(async () => expect(await lines()).toContain('R27A_PRINTF'));
      await act('terminal.write', { text: '\u001b[A\r' });
      await vi.waitFor(async () =>
        expect((await lines()).filter((line) => line === 'R27A_PRINTF')).toHaveLength(2),
      );
      await act('terminal.resize', { columns: 101, rows: 37 });
      await act('terminal.write', { text: 'stty size\r' });
      await vi.waitFor(async () => expect(await lines()).toContain('37 101'));
      await act('terminal.write', {
        text: `python3 -u -c 'import signal; signal.signal(signal.SIGINT, lambda *_: (print("\\nR27A_SIGINT", flush=True), exit(0))); print("R27A_SLEEP", flush=True); signal.pause()'\r`,
      });
      await vi.waitFor(async () => expect(await lines()).toContain('R27A_SLEEP'));
      await act('terminal.write', { text: '\u0003' });
      await vi.waitFor(async () => expect(await lines()).toContain('R27A_SIGINT'));
      await act('terminal.write', { text: "printf '\\nR27A_INTERRUPT\\n'\r" });
      await vi.waitFor(async () => expect(await lines()).toContain('R27A_INTERRUPT'));
      expect(await act('terminal.read')).toMatchObject({ state: 'running' });
      await act('terminal.close');
    } finally {
      await supervisor.dispose();
      await rm(home, { recursive: true, force: true });
    }
  },
);
