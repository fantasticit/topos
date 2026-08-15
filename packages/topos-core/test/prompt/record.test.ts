import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { AssembledPrompt, PromptSection } from '@/prompt';
import { assemblePrompt, recordSystemPrompt, systemPromptEventOf } from '@/prompt';
import type { ModelMessage, SessionEvent, SystemPromptEvent } from '@/session';
import {
  ModelVisibleNotLoggedError,
  assertModelVisibleLogged,
  createModelRequestAssembler,
  deriveMessages,
  openSessionLog,
} from '@/session';
import { createLocalEventStore } from '@/store/local/event-store';

function section(id: string, order: number, body: string): PromptSection {
  return { id, order, source: `/prompts/${order}-${id}.md`, render: () => body };
}

const SECTIONS = [
  section('identity', 0, '你是一个通用 agent。'),
  section('safety', 40, '越过边界前必须请求批准。'),
];

let root = '';

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'topos-prompt-record-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function openLog(sessionId = 'sess-1') {
  return openSessionLog({ store: createLocalEventStore<SessionEvent>({ root }), sessionId });
}

function textOf(message: ModelMessage): string {
  return message.content.map((block) => (block.kind === 'text' ? block.text : '')).join('');
}

describe('装配结果落成会话事件', () => {
  it('装配 → 记录 → 装配模型请求，请求里的 system 消息就是装配出来的正文', async () => {
    const log = openLog();
    const assembled = assemblePrompt(SECTIONS);
    await recordSystemPrompt(log, assembled);

    const request = await createModelRequestAssembler({ log }).assemble();
    const system = request.messages.filter((message) => message.role === 'system');

    expect(system.length).toBe(1);
    expect(textOf(system[0] as ModelMessage)).toBe(assembled.text);
  });

  it('事件带上指纹与各节来源路径，重放时能定位是哪一版提示词', async () => {
    const log = openLog();
    const assembled = assemblePrompt(SECTIONS);
    await recordSystemPrompt(log, assembled);

    const records = await log.records();
    const event = records[0]?.value as SystemPromptEvent;

    expect(event.type).toBe('system.prompt');
    expect(event.promptHash).toBe(assembled.hash);
    expect(event.sections).toEqual(['/prompts/0-identity.md', '/prompts/40-safety.md']);
  });

  it('不落日志就想让模型看到这段提示词，只剩绕过日志一条路，而它会被不变量抓住', async () => {
    const log = openLog();
    const assembled = assemblePrompt(SECTIONS);
    await log.append([{ type: 'user.message', text: '开始吧' }]);

    // 装配了但没记录：从日志投影出的历史里根本没有 system 消息。
    const history = deriveMessages('sess-1', await log.records());
    expect(history.messages.some((message) => message.role === 'system')).toBe(false);

    // 于是唯一能让模型看到它的办法就是绕开日志塞进请求——不变量当场报警。
    const request = await createModelRequestAssembler({ log }).assemble();
    const smuggled = {
      role: 'system',
      content: [{ kind: 'text', text: assembled.text }],
    } as unknown as ModelMessage;
    const tampered = {
      ...request,
      messages: [smuggled, ...request.messages],
    } as typeof request;

    expect(() => assertModelVisibleLogged(tampered, history)).toThrow(ModelVisibleNotLoggedError);
  });

  it('记录之后同一段提示词就能由日志重建，不变量放行', async () => {
    const log = openLog();
    await recordSystemPrompt(log, assemblePrompt(SECTIONS));
    await log.append([{ type: 'user.message', text: '开始吧' }]);

    const assembler = createModelRequestAssembler({ log });
    const request = await assembler.assemble();

    expect(assertModelVisibleLogged(request, await assembler.history())).toBe(undefined);
  });

  it('事件正文一字不多：说明性文字必须写进 md，投影期不许再拼', async () => {
    const log = openLog();
    const assembled = assemblePrompt(SECTIONS);
    await recordSystemPrompt(log, assembled);

    const records = await log.records();
    const event = records[0]?.value as SystemPromptEvent;
    const history = deriveMessages('sess-1', records);

    expect(event.text).toBe('你是一个通用 agent。\n\n越过边界前必须请求批准。');
    expect(textOf(history.messages[0] as ModelMessage)).toBe(event.text);
  });
});

describe('重复装配不重复写日志', () => {
  it('指纹未变时不追加，返回的仍是模型将看到的那条记录的位置', async () => {
    const log = openLog();
    const first = await recordSystemPrompt(log, assemblePrompt(SECTIONS));
    const second = await recordSystemPrompt(log, assemblePrompt(SECTIONS));

    expect(first.appended).toBe(true);
    expect(second.appended).toBe(false);
    expect(second.seq).toBe(first.seq);
    expect(await log.lastSeq()).toBe(1);
  });

  it('提示词改了就追加新的一条，投影取最新那份', async () => {
    const log = openLog();
    await recordSystemPrompt(log, assemblePrompt(SECTIONS));
    const changed: AssembledPrompt = assemblePrompt([
      section('identity', 0, '你是一个通用 agent（改过）。'),
      section('safety', 40, '越过边界前必须请求批准。'),
    ]);
    const result = await recordSystemPrompt(log, changed);

    const history = deriveMessages('sess-1', await log.records());

    expect(result.appended).toBe(true);
    expect(await log.lastSeq()).toBe(2);
    expect(textOf(history.messages[0] as ModelMessage)).toBe(changed.text);
  });

  it('force 明确要求时照写不误', async () => {
    const log = openLog();
    await recordSystemPrompt(log, assemblePrompt(SECTIONS));
    const result = await recordSystemPrompt(log, assemblePrompt(SECTIONS), { force: true });

    expect(result.appended).toBe(true);
    expect(await log.lastSeq()).toBe(2);
  });

  it('事件由装配结果单向派生，不掺任何别处来的内容', () => {
    const assembled = assemblePrompt(SECTIONS);
    const event = systemPromptEventOf(assembled);

    expect(event).toEqual({
      type: 'system.prompt',
      text: assembled.text,
      promptHash: assembled.hash,
      sections: assembled.sources,
    });
  });
});
