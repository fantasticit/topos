/**
 * **协议 v2 的会话住进新目录，v1 目录不再被列出、读取或写入**（design §23.3）。
 *
 * 会话日志本身没有版本字段，主版本拒收只发生在线上帧解码。于是 v2 不在日志里写版本头，
 * 而是让会话目录名随主版本走：`<ws>/sessions-v2/`。旧目录 `<ws>/sessions/` 留在盘上，
 * 但这一侧的任何代码都不再认识它——判据只有布局那一处，两个组合根都经它取路径。
 *
 * 四条判据各自守一个方向：写得进新目录、读得回来；旧目录里的会话列不出、打不开、
 * 追加时不碰旧字节。少了任何一条，「旧会话不再读取」就只是一句说明。
 */
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { listSessionIds, openSessionContext } from '@/composition';
import { PROTOCOL_MAJOR_VERSION } from '@/protocol/version';
import { SESSIONS_DIRNAME } from '@/scope/home';

import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

/** v1 时代的会话目录：直接按旧布局写字节，绕开当前布局——当前布局本来就不该能写到这里。 */
async function plantLegacySession(given: AgentFixture, sessionId: string): Promise<string> {
  const legacyDir = path.join(given.workspace.scope.paths.dir, 'sessions', sessionId);
  await mkdir(legacyDir, { recursive: true });
  const file = path.join(legacyDir, 'events-00000.jsonl');
  await writeFile(
    file,
    `${JSON.stringify({ seq: 1, value: { type: 'user.message', text: '旧会话' } })}\n`,
  );
  return file;
}

describe('协议 v2 的会话目录', () => {
  it('目录名随协议主版本走，且与 v1 的 sessions 不同名', () => {
    expect(PROTOCOL_MAJOR_VERSION).toBe(2);
    expect(SESSIONS_DIRNAME).toBe(`sessions-v${PROTOCOL_MAJOR_VERSION}`);
    expect(SESSIONS_DIRNAME).not.toBe('sessions');
  });

  it('新会话写进新目录，另开一次上下文能原样读回', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const writer = openSessionContext(fixture.workspace, { sessionId: 's-new' });
    try {
      await writer.log.append([{ type: 'user.message', text: '你好' }]);
    } finally {
      writer.dispose();
    }

    const segment = path.join(
      fixture.workspace.scope.paths.dir,
      SESSIONS_DIRNAME,
      's-new',
      'events-00000.jsonl',
    );
    expect((await stat(segment)).isFile()).toBe(true);

    const reader = openSessionContext(fixture.workspace, { sessionId: 's-new' });
    try {
      const records = await reader.log.records();
      expect(records.map((record) => [record.seq, record.value.type])).toEqual([
        [1, 'user.message'],
      ]);
    } finally {
      reader.dispose();
    }
    expect(await listSessionIds(fixture.workspace)).toEqual(['s-new']);
  });

  it('旧目录里的会话不出现在列表里', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    await plantLegacySession(fixture, 's-old');

    expect(await listSessionIds(fixture.workspace)).toEqual([]);
  });

  it('按旧会话的标识打开读不到旧内容，追加也不碰旧字节', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const legacyFile = await plantLegacySession(fixture, 's-old');
    const before = await readFile(legacyFile, 'utf8');

    const session = openSessionContext(fixture.workspace, { sessionId: 's-old' });
    try {
      expect(await session.log.records()).toEqual([]);
      await session.log.append([{ type: 'user.message', text: '新内容' }]);
    } finally {
      session.dispose();
    }

    expect(await readFile(legacyFile, 'utf8')).toBe(before);
  });
});
