/**
 * 运行期登录失效按程序自己报出的枚举值识别（Codex `TurnError.codexErrorInfo`、Claude Code 消息顶层
 * `error`），其余枚举值不映射成登录失效。证据等级：协议 schema 与 SDK 类型，缺过期登录的真实录制。
 */
import { expect, it } from 'vitest';

import { createExternalAdapters } from '@/adapters.js';
import type { ProcessLaunch, ProviderEvent, ProviderTurn } from '@/ports.js';
import { CodexEvents } from '@/providers/codex-events.js';
import { EventDelivery } from '@/providers/shared.js';

function turn(provider: 'codex' | 'claude', events: ProviderEvent[] = []): ProviderTurn {
  return {
    profile: { id: provider, name: '示例运行时', provider, command: provider, enabled: true },
    cwd: process.cwd(),
    prompt: '测试',
    signal: new AbortController().signal,
    emit: async (event) => {
      events.push(event);
    },
  };
}

it.each([
  ['unauthorized', 'signed-out'],
  ['usageLimitExceeded', undefined],
  [{ httpConnectionFailed: { httpStatusCode: 401 } }, undefined],
] as const)('Codex 回合错误 %j → 类别 %s', (info, cause) => {
  const events = new CodexEvents(new EventDelivery(turn('codex')));
  events.start();
  events.receive('turn/completed', {
    turn: { id: 't', status: 'failed', error: { message: '示例失败', codexErrorInfo: info } },
  });
  expect(events.errorCause).toBe(cause);
});

it('Codex 不再重试的错误通知同样读出登录失效', () => {
  const events = new CodexEvents(new EventDelivery(turn('codex')));
  events.start();
  events.receive('error', {
    willRetry: false,
    error: { message: '示例失败', codexErrorInfo: 'unauthorized' },
  });
  expect(events.errorCause).toBe('signed-out');
});

function claudeSupervisor(lines: readonly unknown[]) {
  const help =
    '--print --output-format --include-partial-messages --verbose --permission-mode --permission-prompts';
  return {
    async launch(launch: ProcessLaunch) {
      if (launch.args[0] === '--help') {
        launch.stdout(new TextEncoder().encode(help));
      }
      return {
        exited: Promise.resolve({ code: launch.args[0] === '--help' ? 0 : 1 }),
        async write() {
          for (const line of lines) {
            launch.stdout(new TextEncoder().encode(`${JSON.stringify(line)}\n`));
          }
        },
        end() {},
        async stop() {},
      };
    },
    async dispose() {},
  };
}

it.each([
  ['authentication_failed', 'signed-out'],
  ['rate_limit', undefined],
] as const)('Claude Code 消息顶层错误 %s → 结果类别 %s', async (error, cause) => {
  const emitted: ProviderEvent[] = [];
  const result = await createExternalAdapters(
    claudeSupervisor([
      { type: 'assistant', error, message: { content: [] } },
      { type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['示例失败'] },
    ]),
    {},
  ).claude.run(turn('claude', emitted));
  expect(result.status).toBe('failed');
  expect(result.cause).toBe(cause);
  const reported = emitted.find((event) => event.kind === 'error');
  expect(reported?.kind === 'error' ? reported.cause : 'missing').toBe(cause);
});
