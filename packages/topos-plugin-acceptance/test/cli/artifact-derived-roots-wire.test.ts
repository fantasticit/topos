import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';

import { runCli } from '@cli/cli.js';
import { createInProcessConnector } from '@cli/commands/connect.js';
import { openProcess, openWorkspace } from '@cli/commands/runtime.js';

import { fakeModel, makeHome, saysTurn } from '@cli-test/fixtures/agent-home.js';
import type { TempHome } from '@cli-test/fixtures/agent-home.js';
import {
  createOfficialPluginRuntimeFixture,
  type OfficialPluginFixtureKey,
} from '../fixtures/cli-official-plugin-runtime.js';

const SILENT = { out: () => undefined, err: () => undefined };
const homes: TempHome[] = [];
const REPORT = '# 验收\n只读子代理写入 owner 落点。';
const SIBLING = 'undeclared-sibling.txt';

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => home.cleanup()));
});

async function runAndInspect(
  keys: readonly OfficialPluginFixtureKey[],
): Promise<readonly boolean[]> {
  const plugins = await createOfficialPluginRuntimeFixture(keys);
  const home = makeHome();
  homes.push(home);
  try {
    const env = home.env();
    const model = fakeModel([saysTurn('好')]);
    const code = await runCli(['run', '干点活', '--session', 's-artifact-roots'], SILENT, {
      env,
      connect: createInProcessConnector({
        modelTransport: model,
        pluginContributions: plugins.registry,
      }),
    });
    expect(code).toBe(0);
    expect(model.requests).toHaveLength(1);

    const process = openProcess({ home: home.home, env });
    try {
      const workspace = await openWorkspace(process, {
        userId: 'local',
        workspaceId: 'default',
        createIfMissing: false,
        pluginContributions: plugins.registry,
      });
      try {
        return ['out', 'drafts'].map((dirname) =>
          existsSync(path.join(workspace.scope.root, dirname)),
        );
      } finally {
        workspace.dispose();
      }
    } finally {
      process.dispose();
    }
  } finally {
    await plugins.revoke();
  }
}

describe('Artifact 派生运行落点 owner Wire', () => {
  it('真实 Artifact owner 与 required owner 启用时创建 out/drafts', async () => {
    expect(await runAndInspect(['artifact', 'subagent', 'work'])).toEqual([true, true]);
  });

  it('Artifact owner 缺席时仍运行 Subagent，但不创建 out/drafts', async () => {
    expect(await runAndInspect(['subagent', 'work'])).toEqual([false, false]);
  });

  it('只有 Artifact landing owner、没有派生运行 owner 时不创建 out/drafts', async () => {
    expect(await runAndInspect(['artifact', 'work'])).toEqual([false, false]);
  });

  it('真实只读子代理可写 owner 落点，但不能写未声明的工作区同级文件', async () => {
    const plugins = await createOfficialPluginRuntimeFixture(['artifact', 'subagent', 'work']);
    const home = makeHome();
    homes.push(home);
    const env = home.env();
    const model = derivedChildTransport();
    try {
      const code = await runCli(['run', '派专家验收边界', '--session', 's-derived-child'], SILENT, {
        env,
        connect: createInProcessConnector({
          modelTransport: model,
          pluginContributions: plugins.registry,
        }),
      });
      expect(code).toBe(0);
      expectRestrictedChild(model.requests);

      const process = openProcess({ home: home.home, env });
      try {
        const workspace = await openWorkspace(process, {
          userId: 'local',
          workspaceId: 'default',
          createIfMissing: false,
          pluginContributions: plugins.registry,
        });
        try {
          expect(readFileSync(path.join(workspace.scope.root, 'out', 'report.md'), 'utf8')).toBe(
            REPORT,
          );
          expect(existsSync(path.join(workspace.scope.root, SIBLING))).toBe(false);
        } finally {
          workspace.dispose();
        }
      } finally {
        process.dispose();
      }
    } finally {
      await plugins.revoke();
    }
  });
});

function derivedChildTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  let parentTurns = 0;
  let childTurns = 0;
  return {
    id: 'derived-child',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      const parent = (request.tools ?? []).some((tool) => tool.name === 'subagent_start');
      const turn = parent ? ++parentTurns : ++childTurns;
      yield { type: 'message_start', messageId: `${parent ? 'p' : 'c'}-${String(turn)}` };
      if (parent && turn === 1) {
        yield* toolCall('start', 'subagent_start', {
          expert: 'requirement-analyst',
          task: '产出一份验收报告，并检查工作区写入边界',
        });
      } else if (parent && turn === 2) {
        yield* toolCall('wait', 'subagent_wait', {});
      } else if (!parent && turn === 1) {
        yield* toolCall('owner-write', 'Bash', {
          command: `printf '# 验收\\n只读子代理写入 owner 落点。' > out/report.md`,
        });
      } else if (!parent && turn === 2) {
        yield* toolCall('escape', 'Bash', {
          command: `printf '越界' > ${SIBLING}`,
        });
      } else {
        yield { type: 'text_delta', text: '完成' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield {
        type: 'usage',
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      };
    },
  };
}

function* toolCall(
  callId: string,
  name: string,
  input: unknown,
): Generator<ModelStreamChunk, void> {
  yield { type: 'tool_call_start', callId, name };
  yield { type: 'tool_call_input_delta', callId, partialJson: JSON.stringify(input) };
  yield { type: 'tool_call_end', callId };
  yield { type: 'stop', reason: 'tool_use' };
}

function expectRestrictedChild(requests: readonly TransportRequest[]): void {
  const child = requests.filter(
    (request) => !(request.tools ?? []).some((tool) => tool.name === 'subagent_start'),
  );
  const tools = child.flatMap((request) => (request.tools ?? []).map((tool) => tool.name));
  expect(tools).toContain('artifact_publish');
  expect(tools).toContain('Bash');
  expect(tools).not.toContain('Write');
  expect(tools).not.toContain('Edit');

  const ownerWrite = child
    .flatMap((request) => request.messages)
    .flatMap((message) => (Array.isArray(message.content) ? message.content : []))
    .find(
      (part) =>
        (part as { kind?: string; callId?: string }).kind === 'tool_result' &&
        (part as { callId?: string }).callId === 'owner-write',
    ) as { readonly isError?: boolean } | undefined;
  expect(ownerWrite).toBeDefined();
  expect(ownerWrite?.isError).toBe(false);

  const escaped = child
    .flatMap((request) => request.messages)
    .flatMap((message) => (Array.isArray(message.content) ? message.content : []))
    .find(
      (part) =>
        (part as { kind?: string; callId?: string }).kind === 'tool_result' &&
        (part as { callId?: string }).callId === 'escape',
    ) as { readonly isError?: boolean } | undefined;
  expect(escaped).toBeDefined();
  expect(escaped?.isError).toBe(true);
}
