/**
 * 缺省连接器与运行时装配（tasks 5.1，design D1 / D4）。
 *
 * 与 `run.test.ts` 只差一处，而那一处是全部的重点：**这里连的是真运行时**。
 * 那边用脚本化的运行体验退出码与应答通道，这边把 `@topos/core` 真的装起来——
 * 真工作区、真清单、真会话日志、真提示词装配、真工具面。唯一的替身是
 * **模型端点**，因为再往下就要联网了。
 *
 * 打桩绝不下探到传输层：客户端与服务端之间仍然只有 `WireLine`，
 * 因此"帧结构对不对""undefined 字段在 JSON 里会不会消失"这类问题在这里就会露馅。
 *
 * 断言优先落在**回到模型手里的那段历史**上，而不是终端上打了什么：
 * 界面打错了只是难看，回给模型的答复错了是整场对话建立在一个假事实上。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import type { AgentRequest, ReplyPayload, ServerFrame } from '@topos/core/protocol';
import type { PluginContributionRegistry } from '@topos/plugin-runtime';

import { runCli } from '@/cli.js';
import { ENV_KEYS, readConfig } from '@/commands/config.js';
import { createInProcessConnector } from '@/commands/connect.js';
import { openProcess, respondersOf } from '@/commands/runtime.js';
import type { RunChannel } from '@/commands/serve.js';
import type { MountTui, MountedTui } from '@/commands/tui.js';
import { EXIT_CODES } from '@/exit-codes.js';

import { callsToolTurn, fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';
import type { FakeModel, ModelTurn, TempHome } from '../fixtures/agent-home.js';
import { subagentPluginContributions } from '../fixtures/plugin-contributions.js';

const homes: TempHome[] = [];

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

interface RunResult {
  readonly code: number;
  readonly out: string[];
  readonly err: string[];
  readonly model: FakeModel;
}

/** 跑一次真的运行。除模型端点外一处没打桩。 */
async function realRun(
  argv: readonly string[],
  turns: readonly ModelTurn[],
  options: {
    env?: Readonly<Record<string, string>>;
    mount?: MountTui;
    isTty?: boolean;
    pluginContributions?: PluginContributionRegistry;
  } = {},
): Promise<RunResult> {
  const out: string[] = [];
  const err: string[] = [];
  const model = fakeModel(turns);
  const code = await runCli(
    argv,
    { out: (t) => out.push(t), err: (t) => err.push(t) },
    {
      env: options.env ?? home().env(),
      connect: createInProcessConnector({
        modelTransport: model,
        pluginContributions: options.pluginContributions,
      }),
      ...(options.mount === undefined ? {} : { mount: options.mount }),
      ...(options.isTty === undefined ? {} : { isTty: options.isTty }),
    },
  );
  return { code, out, err, model };
}

/** 第 N 次模型调用看到的历史里，工具结果那几条的正文。 */
function toolOutputs(model: FakeModel, attempt: number): readonly string[] {
  const request = model.requests[attempt];
  const messages = (request?.messages ?? []) as readonly {
    content: readonly { kind: string; output?: string }[];
  }[];
  return messages.flatMap((message) =>
    message.content
      .filter((block) => block.kind === 'tool_result')
      .map((block) => block.output ?? ''),
  );
}

/** 一个一挂上就替用户作答的界面替身。 */
function autoAnswer(value: string, choiceId: string | undefined): MountTui {
  return (options): MountedTui => ({
    unmount: options.source.subscribe((event) => {
      if (event.kind === 'prompt-opened') {
        options.onAnswer?.(event.prompt.id, {
          kind: 'input',
          outcome: 'answered',
          value,
          choiceId,
        });
      }
    }),
  });
}

const ASKS: ModelTurn = callsToolTurn('call-1', 'ask_user', {
  prompt: '选一个',
  choices: [{ id: 'left', label: '左' }],
});

describe('缺省连接器把命令行接到真运行时上', () => {
  it('一次真运行正常收尾，且模型真的被调用过', async () => {
    const result = await realRun(['run', '干点活'], [saysTurn('干完了')]);

    expect(result.code).toBe(EXIT_CODES.OK);
    expect(result.model.requests.length).toBe(1);
  });

  it('会话日志真的落盘——重放与现场导出后面全靠它', async () => {
    const temp = home();
    const env = temp.env();
    await realRun(['run', '干点活', '--session', 'sess-kept'], [saysTurn('好')], { env });

    const config = readConfig(env);
    const runtime = openProcess({ home: config.home, env });
    const sessionDir = runtime.layout.session(config.userId, 'default', 'sess-kept').dir;
    runtime.dispose();

    expect(fs.existsSync(sessionDir)).toBe(true);
    expect(fs.readdirSync(sessionDir).length).toBeGreaterThan(0);
  });

  it('工作区跟着解析结果走：`ws use` 选中的那个才是运行落点', async () => {
    const temp = home();
    const env = temp.env();
    const shell = { out: () => undefined, err: () => undefined };
    await runCli(['ws', 'new', 'picked'], shell, { env });
    await runCli(['ws', 'use', 'picked'], shell, { env });

    await realRun(['run', '干点活', '--session', 'sess-here'], [saysTurn('好')], { env });

    const config = readConfig(env);
    const runtime = openProcess({ home: config.home, env });
    const picked = runtime.layout.session(config.userId, 'picked', 'sess-here').dir;
    const fallback = runtime.layout.session(config.userId, 'default', 'sess-here').dir;
    runtime.dispose();

    expect([fs.existsSync(picked), fs.existsSync(fallback)]).toEqual([true, false]);
  });

  it('端点未配好时**一次模型调用都不发**，退出码是配置错误', async () => {
    const temp = home();
    const model = fakeModel([saysTurn('不该被叫到')]);
    const code = await runCli(
      ['run', '干点活'],
      { out: () => undefined, err: () => undefined },
      {
        env: { [ENV_KEYS.home]: temp.home },
        connect: createInProcessConnector({ modelTransport: model }),
      },
    );

    expect([code, model.requests.length]).toEqual([EXIT_CODES.USAGE, 0]);
  });
});

describe('帧真的过了一遍编解码（design D1）', () => {
  it('`--json` 每一行都是完整的服务端帧，序号从 1 起连续', async () => {
    const result = await realRun(['run', '干点活', '--json'], [saysTurn('嗨')]);
    const frames = result.out.map((line) => JSON.parse(line) as ServerFrame & { v: number });

    expect(frames.map((frame) => frame.seq)).toEqual(frames.map((_, index) => index + 1));
    // 版本号是解码器的判据。直传函数调用不会带上它，因此它在这里就是"真走了协议"的证据。
    expect(new Set(frames.map((frame) => frame.v)).size).toBe(1);
  });

  it('最后一帧一定是终态：少一条客户端会永远等下去', async () => {
    const result = await realRun(['run', '干点活', '--json'], [saysTurn('嗨')]);
    const frames = result.out.map(
      (line) => JSON.parse(line) as { kind: string; event?: { type: string } },
    );

    expect(frames[frames.length - 1]?.event?.type).toBe('run.finished');
  });
});

describe('应答通道一路接到运行时（design D4）', () => {
  it('交互模式下用户的选择原样回到模型手里', async () => {
    const result = await realRun(['run', '干点活'], [ASKS, saysTurn('好的')], {
      mount: autoAnswer('左', 'left'),
      isTty: true,
    });

    // 回给模型的那句话里必须带着选中的那个 id——这是"按键真的走完了整条链"的唯一硬证据。
    expect(toolOutputs(result.model, 1).join('')).toContain('left');
  });

  it('非交互模式下回到模型手里的是「没有通道」，与「被取消」措辞不同', async () => {
    const unavailable = await realRun(['run', '干点活'], [ASKS, saysTurn('好的')]);
    const cancelled = await realRun(['run', '干点活'], [ASKS, saysTurn('好的')], {
      mount: (options): MountedTui => ({
        unmount: options.source.subscribe((event) => {
          if (event.kind === 'prompt-opened') {
            options.onAnswer?.(event.prompt.id, {
              kind: 'input',
              outcome: 'cancelled',
              value: undefined,
              choiceId: undefined,
            });
          }
        }),
      }),
      isTty: true,
    });

    // 合并这两句，无人值守环境从此永远表现得像被人否决过。
    expect(toolOutputs(unavailable.model, 1)).not.toEqual(toolOutputs(cancelled.model, 1));
    expect(toolOutputs(unavailable.model, 1).join('')).not.toBe('');
  });

  it('轮数预算耗尽由真运行时判定，报的是伪成功码 3', async () => {
    const result = await realRun(['run', '干点活', '--max-turns', '2'], [ASKS]);

    expect(result.code).toBe(EXIT_CODES.MAX_TURNS);
  });
});

describe('应答方：串台的答复只许往安全的方向倒', () => {
  /** 一个只按脚本回一种载荷的通道。 */
  function channelWith(payload: ReplyPayload): RunChannel {
    return {
      emit: () => undefined,
      ask: async () => payload,
      signal: new AbortController().signal,
    };
  }

  /** 应答方拿到的上下文。裁决与它无关，这里只把形状补齐。 */
  const CONTEXT = {
    approvalId: 'a1',
    callId: 'c1',
    toolName: 'Bash',
    input: {},
    signal: undefined,
  } as const;

  const PERMISSION: AgentRequest = {
    type: 'permission',
    violation: { kind: 'path.outside', path: '/etc/hosts', workspaceRoot: '/ws', access: 'write' },
    toolName: 'Bash',
  };

  it('审批问回来的却是提问的答复：按取消处置，绝不按允许', async () => {
    const responders = respondersOf(
      channelWith({ type: 'input', outcome: 'answered', value: 'yes' }),
    );

    expect(await responders.permission(PERMISSION, CONTEXT)).toEqual({
      type: 'permission',
      decision: 'cancelled',
    });
  });

  it('对得上号时裁决原样带回，不做任何"折中"', async () => {
    const responders = respondersOf(channelWith({ type: 'permission', decision: 'allowed-once' }));

    expect(await responders.permission(PERMISSION, CONTEXT)).toEqual({
      type: 'permission',
      decision: 'allowed-once',
    });
  });

  it('提问问回来的却是审批的裁决：按取消处置', async () => {
    const responders = respondersOf(channelWith({ type: 'permission', decision: 'allowed-once' }));

    expect(
      await responders.ask({ type: 'input', prompt: '几点了' }, { signal: undefined }),
    ).toEqual({
      outcome: 'cancelled',
    });
  });

  it('提问的答复原样带回，含选项 id', async () => {
    const responders = respondersOf(
      channelWith({ type: 'input', outcome: 'answered', value: '左', choiceId: 'left' }),
    );

    expect(
      await responders.ask({ type: 'input', prompt: '选一个' }, { signal: undefined }),
    ).toEqual({
      outcome: 'answered',
      value: '左',
      choiceId: 'left',
    });
  });
});

describe('工作区目录', () => {
  it('**沙箱根在起跑前就存在**，哪怕这次运行一个字节都没写', async () => {
    // 实测撞上的形态：目录此前只在有谁往里写东西时被顺带建出来，于是全新工作区上
    // 第一条 `Bash` 以 `spawn /usr/bin/env ENOENT` 失败——子进程以沙箱根为工作目录
    // 启动，目录不在，Node 报的却像是"这台机器没有 env 命令"。
    const temp = home();
    const env = temp.env({ [ENV_KEYS.workspace]: 'fresh' });
    const pluginContributions = await subagentPluginContributions();
    await realRun(['run', '干点活'], [saysTurn('好')], { env, pluginContributions });

    const config = readConfig(env);
    const runtime = openProcess({ home: config.home, env });
    const filesRoot = runtime.layout.workspace(config.userId, 'fresh').files;
    runtime.dispose();

    expect(fs.existsSync(filesRoot)).toBe(true);
    /*
     * **交付与草稿两个落点也在起跑前就建好了**，与沙箱根同一条理由的第二例：
     * 它们进派生运行的 `extraWritableRoots`，而 Linux 的 bwrap 后端对每个可写根无条件
     * `--bind <root> <root>`、不做存在性过滤，对不存在的 source 直接 `die()` ——载荷
     * 根本没被 exec。整段推导在 `@topos/core/deploy` 的 `ensureDerivedWritableRoots` 上。
     *
     * 这一条此前断的是"空的"。改成逐名列出而不是放宽成"随便有什么"：**这次运行仍然
     * 一个字节都没写**，多出来的只该是这两个空目录，多一个都是有人在往用户的工作区里
     * 塞东西。
     */
    expect(fs.readdirSync(filesRoot).sort()).toEqual(['drafts', 'out']);
    expect(fs.readdirSync(path.join(filesRoot, 'out'))).toEqual([]);
    expect(fs.readdirSync(path.join(filesRoot, 'drafts'))).toEqual([]);
  });

  it('运行会把工作区建出来，沙箱根落在 `<wsid>/files` 之下', async () => {
    const temp = home();
    const env = temp.env({ [ENV_KEYS.workspace]: 'made-by-run' });
    await realRun(['run', '干点活'], [saysTurn('好')], { env });

    const config = readConfig(env);
    const runtime = openProcess({ home: config.home, env });
    const manifest = runtime.layout.workspace(config.userId, 'made-by-run').manifest;
    runtime.dispose();

    expect(fs.existsSync(manifest)).toBe(true);
    expect(path.basename(path.dirname(manifest))).toBe('made-by-run');
  });
});
