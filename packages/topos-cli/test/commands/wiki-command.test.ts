/**
 * `/wiki 某段话` **真的把那段话写进了 `wiki/raw/`**（tasks 6.1 / 6.2 的验收判据）。
 *
 * 这一条刻意不断"命令表里有没有 `wiki` 这个名字"。那种断言在两种坏掉的实现下都是
 * 绿的：命令注册上了但模板展开丢了参数、命令注册上了但动作写成 `insert`（那段话停在
 * 输入框里、永远不落盘）。用户原话是「每当我使用 `/wiki` 命令时，能够将我提供的资料
 * 写入到 `wiki/raw` 中」——判据因此只能落在**磁盘上那份文件**。
 *
 * ## 替身只有一处：模型端点
 *
 * 工作区、会话日志、提示词装配、沙箱接缝、知识库那四件工具、`resolveInput` 那条
 * 拦截路径，一律是真的（与 `wiki-wiring.test.ts` 同一条纪律）。端点被换掉是因为
 * 这一轮不能联网，而它换掉的**只是"模型说了什么"**：它按脚本先建库、再把**这一轮
 * 真正收到的那段用户输入**原样交给 `wiki_ingest`。
 *
 * 于是磁盘上那份源的内容就是"模型到底收到了什么"的直接证据：
 *
 *  - 命令没并进命令表 → `/wiki …` 走"未注册的斜杠输入"，**连斜杠一起**原样发给模型，
 *    落盘的那份源里会带着 `/wiki` 那一行；
 *  - 模板展开坏掉 → 落盘的内容与 `expandCommandTemplate` 算出来的那一段对不上。
 *
 * 两种都当场红。
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { expandCommandTemplate } from '@topos/core/plugin-commands';
import { WIKI_COMMANDS, WIKI_COMMAND_NAME, WIKI_DIR, WIKI_RAW_DIR } from '@topos/plugin-wiki';
import { afterEach, describe, expect, it } from 'vitest';

import { runCommand, type RunCommandDeps } from '@/commands/run.js';
import { openReplSession } from '@/commands/repl-session.js';
import type { RunArgs } from '@/commands/args.js';

import { FAKE_USAGE, makeHome } from '../fixtures/agent-home.js';
import type { TempHome } from '../fixtures/agent-home.js';

const FIXED_TS = 1_700_000_000_000;

/** 用户敲在 `/wiki` 后面的那段话。 */
const PAYLOAD = '季度复盘：三次事故的共同根因是同一份配置在两个地方各写了一遍。';

const REPL_ARGS: RunArgs = {
  kind: 'run',
  prompt: undefined,
  promptFile: undefined,
  json: false,
  interactive: true,
  maxTurns: undefined,
  sessionId: 'sess-wiki-command',
  transport: 'inproc',
};

const homes: TempHome[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

/** 一个只吞不认的可写流：没有界面时持续会话把提示串往这上面写。 */
function sink(): Writable {
  return new Writable({
    write(_chunk, _encoding, done): void {
      done();
    },
  });
}

/** 这一次请求里**最后一条用户消息**的正文。它就是"模型收到了什么"。 */
function lastUserTextOf(request: TransportRequest): string {
  const texts = request.messages
    .filter((message) => message.role === 'user')
    .flatMap((message) =>
      message.content.flatMap((block) => (block.kind === 'text' ? [block.text] : [])),
    );
  return texts[texts.length - 1] ?? '';
}

function toolTurn(callId: string, name: string, input: unknown): readonly ModelStreamChunk[] {
  return [
    { type: 'message_start', messageId: `m-${callId}` },
    { type: 'tool_call_start', callId, name },
    { type: 'tool_call_input_delta', callId, partialJson: JSON.stringify(input) },
    { type: 'tool_call_end', callId },
    { type: 'stop', reason: 'tool_use' },
    { type: 'usage', usage: FAKE_USAGE },
  ];
}

/**
 * 一个照做的端点：**先建库，再把这一轮收到的那段用户输入原样收录**。
 *
 * 内容不是脚本里写死的字符串，而是它**当场从请求里读出来的**——写死的话这条用例
 * 就只是在测 `wiki_ingest` 会不会写文件，与"用户敲的那段话到没到模型手上"无关。
 */
const DONE_TURN: readonly ModelStreamChunk[] = [
  { type: 'message_start', messageId: 'm-done' },
  { type: 'text_delta', text: '已记录。' },
  { type: 'stop', reason: 'end_turn' },
  { type: 'usage', usage: FAKE_USAGE },
];

function scriptedTurn(turn: number, request: TransportRequest): readonly ModelStreamChunk[] {
  if (turn === 1) {
    return toolTurn('c-init', 'wiki_init', {});
  }
  if (turn === 2) {
    return toolTurn('c-ingest', 'wiki_ingest', {
      title: '季度复盘',
      content: lastUserTextOf(request),
    });
  }
  return DONE_TURN;
}

function recordingModel(): ModelTransport {
  let turn = 0;
  return {
    id: 'fake-endpoint',
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      turn += 1;
      for (const chunk of scriptedTurn(turn, request)) {
        yield chunk;
      }
    },
  };
}

/** 整棵临时家目录里 `wiki/raw/` 下的每一份源。**找而不是拼路径**：工作区根由配置说了算。 */
async function rawSourcesUnder(
  root: string,
): Promise<readonly { readonly at: string; readonly text: string }[]> {
  const found: { at: string; text: string }[] = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const target = path.join(root, entry.name);
    if (!entry.isDirectory()) {
      continue;
    }
    if (entry.name === WIKI_RAW_DIR && path.basename(root) === WIKI_DIR) {
      for (const file of await readdir(target, { withFileTypes: true })) {
        if (file.isFile()) {
          found.push({ at: file.name, text: await readFile(path.join(target, file.name), 'utf8') });
        }
      }
      continue;
    }
    found.push(...(await rawSourcesUnder(target)));
  }
  return found;
}

/** 真开一场持续会话，把这几行敲进去，等它收场。 */
async function typeIntoRepl(temp: TempHome, lines: readonly string[]): Promise<number> {
  const env = temp.env();
  const session = await openReplSession({
    env,
    sessionId: REPL_ARGS.sessionId ?? 'sess',
    now: () => FIXED_TS,
    modelTransport: recordingModel(),
  });
  const deps: RunCommandDeps = {
    io: { out: () => undefined, err: () => undefined },
    env,
    // 持续会话不经这条连接器（每一轮走 `session.beginTurn`），但它是必填字段。
    connect: () => Promise.reject(new Error('持续会话不该走一次性连接器')),
    isTty: false,
    repl: {
      openSession: () => Promise.resolve(session),
      stdin: Readable.from(lines.map((line) => `${line}\n`)),
      stdout: sink(),
    },
  };
  return runCommand(REPL_ARGS, deps);
}

describe('/wiki 把用户给的那段话写进了 wiki/raw/', () => {
  it('敲一行 /wiki 某段话：raw/ 下多出一份源，内容就是模板展开后的那一段', async () => {
    const temp = home();

    const code = await typeIntoRepl(temp, [`/${WIKI_COMMAND_NAME} ${PAYLOAD}`]);

    expect(code).toBe(0);
    const sources = await rawSourcesUnder(temp.home);
    expect(sources).toHaveLength(1);
    // 用户那段话一字不差地落了盘——这就是这条命令唯一要买的东西。
    expect(sources[0]?.text).toContain(PAYLOAD);
    /*
     * 而且落盘的正是**这条命令的模板展开出来的那一段**，不是别的什么。
     * 期望值从声明本身算出来（不是抄一段文案），因此改措辞不会让这条假红，
     * 改坏展开或漏接命令表则当场红。
     */
    expect(sources[0]?.text).toBe(
      expandCommandTemplate(WIKI_COMMANDS[0]?.action.template ?? '', PAYLOAD),
    );
  }, 60_000);

  /**
   * **命令那一行本身被拦下了。**
   *
   * 这是 `repl/commands.ts` 那条铁律的一半：匹配到的命令在发出去之前就化成了它展开
   * 的文本，`/wiki …` 那一行不进模型历史。漏接命令表时这里会看到带斜杠的原文——
   * 桌面端还会把它画成一枚名叫 `wiki` 的技能芯片（`skillCapsuleOf`）。
   */
  it('落盘的内容里没有 /wiki 那一行：命令本身被拦下了，发出去的是它展开的文本', async () => {
    const temp = home();

    await typeIntoRepl(temp, [`/${WIKI_COMMAND_NAME} ${PAYLOAD}`]);

    const sources = await rawSourcesUnder(temp.home);
    expect(sources[0]?.text.includes(`/${WIKI_COMMAND_NAME}`)).toBe(false);
  }, 60_000);
});
