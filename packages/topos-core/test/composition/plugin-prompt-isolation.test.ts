import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { pluginPromptDirectory } from '@/composition/kernel-plugin-contrib';
import { CORE_ORIGIN } from '@/prompt';

import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';
import { textStep, userInput } from '../loop/support';

let fixture: AgentFixture | undefined;
let directory: string | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
  if (directory !== undefined) {
    await rm(directory, { recursive: true, force: true });
    directory = undefined;
  }
});

describe('真实运行隔离坏插件提示词', () => {
  it.each([
    ['INVALID_FRONTMATTER', '---\nid: broken.entry\norder: 60\ninvalid line\n---\n坏正文'],
    ['SECTION_ID_NOT_PREFIXED', '---\nid: safety\norder: 60\n---\n坏正文'],
  ])('%s 不打断模型调用，诊断持久化且健康正文与日志完全一致', async (code, broken) => {
    directory = await mkdtemp(path.join(tmpdir(), 'topos-prompt-isolation-'));
    const bad = path.join(directory, 'bad');
    const good = path.join(directory, 'good');
    await Promise.all([mkdir(bad), mkdir(good)]);
    await writeFile(path.join(bad, 'entry.md'), broken);
    await writeFile(
      path.join(good, 'entry.md'),
      '---\nid: healthy.entry\norder: 60\n---\n健康插件正文',
    );
    fixture = await makeAgentFixture({
      attempts: [textStep('完成')],
      promptDirs: [
        pluginPromptDirectory('broken', { dir: bad, origin: CORE_ORIGIN }),
        pluginPromptDirectory('healthy', { dir: good, origin: CORE_ORIGIN }),
      ],
    });

    const result = await fixture.agent().start({ input: userInput('继续运行') });
    const records = await fixture.records();
    const prompt = records.find((event) => event.type === 'system.prompt');
    const notice = records.find(
      (event) => event.type === 'session.notice' && event.code === 'PLUGIN_PROMPT_ISOLATED',
    );
    expect(result.status).toBe('ok');
    expect(fixture.events).toContainEqual(
      expect.objectContaining({ type: 'run.finished', status: 'ok' }),
    );
    expect(prompt?.type).toBe('system.prompt');
    if (prompt?.type !== 'system.prompt' || notice?.type !== 'session.notice') {
      throw new Error('系统提示词和插件隔离诊断必须落盘');
    }
    expect(prompt.text).toContain('健康插件正文');
    expect(prompt.text).not.toContain('坏正文');
    expect(prompt.sections).toContain(path.join(good, 'entry.md'));
    expect(prompt.sections).not.toContain(path.join(bad, 'entry.md'));
    expect(notice.message).toContain('broken');
    expect(notice.message).toContain(code);
    expect(fixture.events).toContainEqual({
      type: 'notice',
      level: 'warn',
      code: notice.code,
      message: notice.message,
    });
    expect(fixture.transport.requests).toHaveLength(1);
    expect(JSON.stringify(fixture.transport.requests[0])).toContain(JSON.stringify(prompt.text));
  });
});
