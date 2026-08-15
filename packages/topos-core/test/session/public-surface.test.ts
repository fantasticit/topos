import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import * as sessionEntry from '@/session';
import {
  ModelVisibleNotLoggedError,
  assertModelVisibleLogged,
  createModelRequestAssembler,
  deriveMessages,
  forkSession,
  openSessionLog,
} from '@/session';
import type { ModelMessage, SessionEvent } from '@/session';
import { createLocalEventStore } from '@/store/local/event-store';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('session 公开面', () => {
  it('只经桶文件即可走完"记录 → 投影 → 装配 → 派生"的完整链路', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'topos-session-surface-'));
    try {
      const store = createLocalEventStore<SessionEvent>({ root });
      const log = openSessionLog({ store, sessionId: 'sess-1' });
      await log.append([
        { type: 'system.prompt', text: '你是 Topos。' },
        { type: 'user.message', text: '开始吧' },
      ]);

      const request = await createModelRequestAssembler({ log }).assemble();
      const child = await forkSession({ source: log, sessionId: 'child' });
      const childHistory = deriveMessages('child', await child.records());

      expect(request.messages.map((message) => message.role)).toEqual(['system', 'user']);
      expect(childHistory.messages.map((message) => message.role)).toEqual(['system', 'user']);
      expect(assertModelVisibleLogged(request, deriveMessages('sess-1', await log.records()))).toBe(
        undefined,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('出身戳的符号与登记表不在公开面上——拿到它就能伪造"来自日志"的消息', async () => {
    const barrel = await readFile(path.join(packageRoot, 'src/session/index.ts'), 'utf8');

    expect(Object.keys(sessionEntry)).not.toContain('PROVENANCE');
    expect(Object.keys(sessionEntry)).not.toContain('mintMessage');
    expect(Object.keys(sessionEntry)).not.toContain('sealRequest');
    expect(barrel).not.toMatch(/from '\.\/provenance\.js'/);
  });

  it('桶文件导出的就是各模块的同一份实现，不存在重复副本', async () => {
    const direct = await import('@/session/derive');

    expect(sessionEntry.deriveMessages).toBe(direct.deriveMessages);
    expect(sessionEntry.ModelVisibleNotLoggedError).toBe(ModelVisibleNotLoggedError);
  });

  it('类型层就写不出模型消息字面量——出身戳的符号不在公开面上', () => {
    // @ts-expect-error 缺了以私有 symbol 为键的出身戳字段。这行若某天不再报错，
    // 说明防伪的第一层（类型层）已经塌了——`@ts-expect-error` 会变成"多余指令"而使 typecheck 失败。
    const impossible: ModelMessage = { role: 'user', content: [{ kind: 'text', text: '假话' }] };

    expect(impossible.role).toBe('user');
  });

  it('绕过类型层强转出来的假消息，在运行时被抓', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'topos-session-surface-'));
    try {
      const log = openSessionLog({
        store: createLocalEventStore<SessionEvent>({ root }),
        sessionId: 'sess-1',
      });
      await log.append([{ type: 'user.message', text: '真话' }]);
      const request = await createModelRequestAssembler({ log }).assemble();
      // 连 `as` 都不够（类型不重叠），必须先擦成 unknown——绕过的代价已经写在脸上了。
      const forged = {
        role: 'user',
        content: [{ kind: 'text', text: '假话' }],
      } as unknown as ModelMessage;
      const history = deriveMessages('sess-1', await log.records());
      const tampered = { ...request, messages: [...request.messages, forged] } as typeof request;

      expect(() => assertModelVisibleLogged(tampered, history)).toThrow(ModelVisibleNotLoggedError);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
