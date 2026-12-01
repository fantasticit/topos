/**
 * P3-E 档位收口：四档 × 两款引擎，原生权限请求到达后**是否经宿主出卡**的矩阵。
 *
 * 每格都喂同一份真实录制里的原生请求，只换档位（`accessOfPermission`），断言两件事：申请端口收到几次
 * （= 宿主出不出卡）、原生答复是什么（不出卡时必须是协议上的拒绝）。Claude 用真实 SDK + 线协议假进程
 * 回放 `claude-auto-1796132011160.jsonl:77`；Codex 用 P3-C 的回放 app-server（`declined` 那份录制）。
 *
 * 期望表就是本切片的裁决（`slices/p3-e.md` §0）：
 *
 * | 档位     | Codex                     | Claude Code                        |
 * | -------- | ------------------------- | ---------------------------------- |
 * | 只读     | 不出卡，回拒绝            | 不声明；即便被调用也不出卡         |
 * | 越界询问 | 出卡                      | 出卡                               |
 * | 自动     | 不出卡，回拒绝（待实测）  | 出卡（原生 auto 拿不准时才来问）   |
 * | 完全放行 | 不出卡，回拒绝            | 不出卡                             |
 */
import { tmpdir } from 'node:os';

import { describe, expect, it } from 'vitest';

import type { SessionEnginePermission } from '@topos/plugin-contract';

import { accessOfPermission, engineProfile, externalEngineOf } from '@/engine/engines.js';
import type { ProviderResult, ProviderTurn } from '@/ports.js';
import { createClaudeAdapter } from '@/providers/claude.js';
import { CodexHosts } from '@/providers/codex-thread.js';
import { record } from '@/providers/shared.js';
import {
  claudeWireRequest,
  RECORDED_CAN_USE_TOOL,
} from '@test/fixtures/engine/claude-permission-recordings.js';
import {
  codexPermissionReplay,
  codexRecordedRow,
} from '@test/fixtures/engine/codex-permission-recordings.js';
import { fakeClaudeCli, flagValue, replyTurn } from '@test/fixtures/engine/fake-claude-cli.js';
import {
  replayAppServer,
  type ClientMessage,
} from '@test/fixtures/engine/fake-codex-app-server.js';
import {
  fakePermissionPort,
  type FakePermissionPort,
} from '@test/fixtures/engine/fake-permission-port.js';

const SESSION = '0b6c9f1e-1111-4222-8333-944455556666';
const claude = externalEngineOf('claude-cli')!;
const codex = externalEngineOf('codex')!;

/** 假申请端口：记下每次申请并当场按拒绝结算（出卡的格子也能把本轮走完）。 */
function rejectingPort(): FakePermissionPort {
  const port = fakePermissionPort();
  const ask = port.ask.bind(port);
  return Object.assign(port, {
    ask: (...args: Parameters<FakePermissionPort['ask']>) => {
      const answer = ask(...args);
      port.asks.at(-1)?.settle('rejected');
      return answer;
    },
  });
}

async function claudeCell(level: SessionEnginePermission) {
  const port = rejectingPort();
  const responses: Record<string, unknown>[] = [];
  const cli = fakeClaudeCli({
    onUser: (process) => {
      void (async () => {
        for (const [index, call] of RECORDED_CAN_USE_TOOL.auto.entries()) {
          const response = await process.request(`cli-${String(index)}`, claudeWireRequest(call));
          responses.push(response);
        }
        replyTurn(process, SESSION, '好');
      })();
    },
  });
  const turn: ProviderTurn = {
    profile: engineProfile(claude, 'claude-opus-4-8'),
    cwd: tmpdir(),
    prompt: '',
    preparePrompt: async () => '试一下',
    sessionKey: `matrix-${level}`,
    signal: new AbortController().signal,
    access: accessOfPermission(level),
    emit: async () => undefined,
    permission: port,
  };
  const adapter = createClaudeAdapter(cli, {});
  const result = await adapter.run(turn);
  await adapter.dispose?.();
  const session = cli.launches.find((launch) => launch.args.includes('--input-format'))!;
  return {
    result,
    asks: port.asks,
    responses,
    mode: flagValue(session.args, '--permission-mode'),
    prompts: flagValue(session.args, '--permission-prompts'),
  };
}

async function codexCell(level: SessionEnginePermission) {
  const server = replayAppServer(codexPermissionReplay('declined'));
  const hosts = new CodexHosts({ supervisor: server, env: {} });
  const port = rejectingPort();
  const turn: ProviderTurn = {
    // 与 P3-C 回放同一份档案（录制的 `thread/start` 不带模型）。
    profile: {
      id: 'engine:codex',
      name: codex.title,
      provider: 'codex',
      command: 'codex',
      enabled: true,
      effort: 'low',
    },
    cwd: '/ws/replay',
    prompt: '写到工作区外',
    sessionKey: `matrix-${level}`,
    access: accessOfPermission(level),
    permission: port,
    signal: new AbortController().signal,
    emit: async () => undefined,
  };
  const result: ProviderResult = await hosts.run(turn);
  const replies = server.processes.flatMap((process) => process.replies);
  const thread = server.requestsOf('thread/start')[0]!.params!;
  await hosts.dispose();
  return { result, asks: port.asks, replies, thread };
}

/** 录制 `codex-approval-1796131752644.jsonl` 里客户端对两条审批请求的答复（都是 decline）。 */
function recordedDeclines(): readonly unknown[] {
  return [76, 92].map((line) => {
    const { id, result } = codexRecordedRow('declined', line).data as ClientMessage;
    return { id, result };
  });
}

describe('档位 × 引擎矩阵：Claude Code（真实 SDK + 线协议假进程回放）', () => {
  it('只读档不在档位上限里（没有可强制的原生只读，V05）', () => {
    expect(claude.permissionLevels).not.toContain('read-only');
  });

  it.each([
    // 档位，经宿主出卡次数，原生权限档，谁来应答
    ['read-only', 0, 'dontAsk', 'none'],
    ['ask-outside', 1, 'acceptEdits', 'host'],
    ['native-auto', 1, 'auto', 'host'],
    ['full', 0, 'bypassPermissions', 'none'],
  ] as const)('%s：出卡 %i 次（%s / 应答方 %s）', async (level, cards, mode, prompts) => {
    const cell = await claudeCell(level);
    expect(cell.result.status).toBe('completed');
    expect({ mode: cell.mode, prompts: cell.prompts }).toEqual({ mode, prompts });
    expect(cell.asks).toHaveLength(cards);
    if (cards > 0) {
      expect(cell.asks[0]!.request.category).toBe('command');
      expect(record(cell.responses[0]!.response)).toMatchObject({ behavior: 'deny' });
    } else {
      // 没有应答方：SDK 不接这条请求（错误应答），程序按 `--permission-prompts none` 自行拒绝。
      expect(cell.responses[0]).toMatchObject({ subtype: 'error' });
    }
  });
});

describe('档位 × 引擎矩阵：Codex（P3-C 回放 app-server）', () => {
  it('四档都在档位上限里（`never` 组合待 12-03 实测，见 p3-e 回执清单）', () => {
    expect(codex.permissionLevels).toEqual(['read-only', 'ask-outside', 'native-auto', 'full']);
  });

  it.each([
    // 档位，经宿主出卡次数，sandbox，approvalPolicy，approvalsReviewer
    ['read-only', 0, 'read-only', 'never', undefined],
    ['ask-outside', 2, 'workspace-write', 'on-request', 'user'],
    ['native-auto', 0, 'workspace-write', 'on-request', 'auto_review'],
    ['full', 0, 'danger-full-access', 'never', undefined],
  ] as const)(
    '%s：出卡 %i 次（%s / %s / %s），原生答复都是 decline',
    async (level, cards, sandbox, approvalPolicy, approvalsReviewer) => {
      const cell = await codexCell(level);
      expect(cell.result.status).toBe('completed');
      expect({
        sandbox: cell.thread.sandbox,
        approvalPolicy: cell.thread.approvalPolicy,
        approvalsReviewer: cell.thread.approvalsReviewer,
      }).toEqual({ sandbox, approvalPolicy, approvalsReviewer });
      expect(cell.asks).toHaveLength(cards);
      expect(cell.replies).toEqual(recordedDeclines());
    },
  );
});
