/**
 * **插件发的事件上线之前必须换回它自己的形态，不许带着逃生舱的壳出去。**
 *
 * ## 用户报的现象
 *
 * Windows、完全访问模式下，助手回复里渲染出一个警告图标加两个 `$unknown`，
 * 而且"这个问题无法 debug"——屏幕上除了这两个词什么都没有。
 *
 * ## 根因
 *
 * `codec.ts` 的 `toWireFrame` 是**唯一**把逃生舱事件换回 `payload` 的地方，而它只在
 * `encodeFrame` 里被调用。桌面宿主这条路一次都没走过它：`envelope.ts` 的
 * `encodeEnvelope` 与 `listen.ts` 的 agent 通道都是裸 `JSON.stringify(envelope)`。
 *
 * 于是插件用 `extensionDisplayEvent` 造的那条事件（`{type:'$unknown', unknownType,
 * payload}`）**原样上线**，而线上的 `event.type` 就成了字面量 `'$unknown'`——对端
 * 解码时当然不认识它，于是**又包一层**：`unknownType` 变成 `'$unknown'`，真正的类型
 * 与那份呈现描述被埋进内层 payload 里。界面取不到 `display`、也取不到 `message`，
 * 只好把类型名当正文，于是画出「⚠ $unknown $unknown」。
 *
 * **代价比一行难看的字大得多**：`PresentationCard` 那条路在桌面端从来没有生效过。
 * 任务清单、记忆、生图那几块插件画得最用心的卡片，全都是这两个词。
 *
 * ## 判据落在哪
 *
 * 落在**监听器收到的那一份**上，不落在 `wireFrameOf` 自己身上（它的边界由
 * `@topos/core` 的 `test/protocol/wire-frame.test.ts` 守着）：
 * 这里要守的正是"那个函数真的被接在了出口上"。命令行那一侧走 `encodeFrame`，一直是
 * 对的——所以这不是协议的问题，是桌面宿主漏了一步。
 */
import { extensionDisplayEvent } from '@topos/core/extension';
import { createServerJournal, REPLAY_NOTICE_CODES } from '@topos/core/protocol';
import { describe, expect, it } from 'vitest';

import { deliverEnvelope } from '@/envelope.js';
import type { RunDriver } from '@/host.js';
import type { AgentEnvelope } from '@/types.js';

import { openWorkspace, provisionModel, withHost } from './support.js';

const PLUGIN_EVENT_TYPE = 'topos.work.list';

/** 一次照着产线形状走的插件事件：`extensionDisplayEvent` 造，`journal.event` 发。 */
const pluginDriver: RunDriver = (host, submit) => {
  const journal = host.journalOf(submit.sessionId, `run-${submit.sessionId}`);
  host.emitFrame(
    submit.sessionId,
    journal.event(
      extensionDisplayEvent({
        pluginId: 'topos.work',
        name: 'list',
        message: '任务清单：3 项',
        display: { kind: 'list', title: '任务清单' } as never,
      }),
    ),
  );
  return Promise.resolve();
};

/** 收到的那些信封里，事件帧的 `event` 部分。 */
function eventsOf(seen: readonly AgentEnvelope[]): readonly Record<string, unknown>[] {
  return seen.flatMap((envelope) => {
    if (envelope.type !== 'frame') {
      return [];
    }
    const frame = envelope.frame as { kind?: string; event?: Record<string, unknown> };
    return frame.kind === 'event' && frame.event !== undefined ? [frame.event] : [];
  });
}

async function sentEvents(): Promise<readonly Record<string, unknown>[]> {
  return withHost(
    async (host) => {
      await openWorkspace(host);
      await provisionModel(host);
      await host.createSession('s', 'w1');
      const seen: AgentEnvelope[] = [];
      const listener = (envelope: AgentEnvelope): void => {
        seen.push(envelope);
      };
      host.onEnvelope(listener);
      host.attach(listener, 's', 0);
      await host.submit('s', '干点活', 'workspace-write');
      /*
       * **用户那一轮不算数**：它现在也走实时帧（`session-frames.ts` 的规矩一），
       * 而这份用例问的是"插件事件到了客户端长什么样"。不滤掉的话，断言里就要写上
       * 一条与被测对象毫无关系的 `notice`。
       */
      return eventsOf(seen).filter((event) => event.code !== REPLAY_NOTICE_CODES.user);
    },
    { driver: pluginDriver },
  );
}

describe('插件事件发到客户端时的形态', () => {
  it('线上是它自己声明的类型，不是逃生舱那个保留字', async () => {
    const events = await sentEvents();

    expect(events.map((event) => event.type)).toEqual([PLUGIN_EVENT_TYPE]);
  });

  /**
   * **呈现描述必须在顶层。** 它被埋进内层 `payload` 之后，界面那一侧
   * （`transcript-foreign.ts` 的 `applyForeign`）取不到 `display`，于是插件画得最
   * 用心的那张卡片会退化成一行灰字——而那正是这条缺陷最贵的那一半。
   */
  it('那份呈现描述留在顶层，客户端拿得到', async () => {
    const [event] = await sentEvents();

    expect(event?.display).toEqual({ kind: 'list', title: '任务清单' });
  });
});

/**
 * **批量那一档走的是同一个出口，就得受同一道规矩管。**
 *
 * `frames` 是历史回放的信封（`history-replay.ts`），装的是一批帧而不是一帧。
 * `wireEnvelope` 从前只认 `frame`——多出一种装帧的信封而不给它换形态，等于给上面
 * 那条缺陷开了第二个入口：历史里那些插件事件会带着 `$unknown` 上线，而屏幕上又是
 * 「⚠ $unknown $unknown」，这一次只在**翻看历史**时出现。
 *
 * 判据同上：落在**监听器收到的那一份**上。
 */
describe('批量信封里的插件事件', () => {
  it('每一帧都换回自己的类型——装帧的信封多一种，规矩不能少一份', () => {
    const journal = createServerJournal({ runId: 'replay-s' });
    const frame = journal.event(
      extensionDisplayEvent({
        pluginId: 'topos.work',
        name: 'list',
        message: '任务清单：3 项',
        display: { kind: 'list', title: '任务清单' } as never,
      }),
    );

    let received: AgentEnvelope | undefined;
    deliverEnvelope(
      (envelope) => {
        received = envelope;
      },
      { type: 'frames', sessionId: 's', frames: [frame], replay: true },
    );

    const sent = received as { frames: readonly { event?: Record<string, unknown> }[] };
    expect(sent.frames[0]?.event?.type).toBe(PLUGIN_EVENT_TYPE);
    expect(sent.frames[0]?.event?.display).toEqual({ kind: 'list', title: '任务清单' });
  });
});
