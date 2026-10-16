/**
 * 主模型接受图像输入时，`Read` 读到的图要**真的进到下一次模型请求里**，而且那份请求
 * 必须能从会话日志逐字重建（「模型可见即已记录」）。
 *
 * 从组合根装起：档案的输入模态 → 工具上下文 → `Read` 的附件 → `tool.result` 事件 →
 * 投影 → 循环按定位符取字节 → 请求体。任何一环没接上，第二次请求里就没有图。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { resolveInlineMedia } from '@/loop/inline-media';
import { buildChatRequest } from '@/model/openai/request';
import type { TransportRequest } from '@/model/types';
import { deriveMessages } from '@/session/derive';

import { textStep, toolStep } from '../loop/support';
import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const DATA_URL = `data:image/png;base64,${Buffer.from(PNG).toString('base64')}`;

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

async function runReadingImage(
  modalities: readonly ('text' | 'image')[] | undefined,
): Promise<AgentFixture> {
  const one = await makeAgentFixture({
    attempts: [
      toolStep([{ callId: 'c1', name: 'Read', input: { path: 'shot.png' } }]),
      textStep('看过了'),
    ],
  });
  fs.writeFileSync(path.join(one.workspaceRoot, 'shot.png'), PNG);
  const agent = one.agent({
    bashTool: false,
    ...(modalities === undefined ? {} : { modelInputModalities: modalities }),
  });
  await agent.start({ input: [{ type: 'user.message', text: '看一下 shot.png' }] });
  return one;
}

function wireOf(request: TransportRequest | undefined): string {
  return request === undefined ? '' : JSON.stringify(buildChatRequest(request).messages);
}

describe('Read 图像块的整条链路', () => {
  it('多模态档案：第二次请求带着这张图', async () => {
    fixture = await runReadingImage(['text', 'image']);

    expect(fixture.transport.requests).toHaveLength(2);
    expect(wireOf(fixture.transport.requests[1])).toContain(DATA_URL);
  });

  it('请求可由会话日志重建：投影 + 按定位符取字节，得到逐字相同的请求体', async () => {
    fixture = await runReadingImage(['text', 'image']);
    const records = await fixture.session.log.records();
    const resultSeq = records.find((record) => record.value.type === 'tool.result')?.seq ?? 0;
    const replayed = deriveMessages(
      fixture.session.log.sessionId,
      records.filter((record) => record.seq <= resultSeq),
    ).messages;
    const inlineMedia = await resolveInlineMedia(replayed, fixture.runtime.blobs);
    const sent = fixture.transport.requests[1];

    expect(sent).toBeDefined();
    expect(wireOf({ ...(sent as TransportRequest), messages: replayed, inlineMedia })).toBe(
      wireOf(sent),
    );
  });

  it('纯文本档案：Read 行为不变，请求里没有图', async () => {
    fixture = await runReadingImage(['text']);
    const records = await fixture.records();
    const result = records.find((event) => event.type === 'tool.result') as
      { isError?: boolean; attachments?: unknown } | undefined;

    expect(result?.isError).toBe(true);
    expect(result?.attachments).toBeUndefined();
    expect(wireOf(fixture.transport.requests[1])).not.toContain('image_url');
  });

  it('不给输入模态等同纯文本', async () => {
    fixture = await runReadingImage(undefined);

    expect(wireOf(fixture.transport.requests[1])).not.toContain('image_url');
  });
});
