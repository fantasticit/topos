/**
 * External 的具名回复穿过 App 的通用转录（design §23.15 v2 修订·偏差 1）：owner 用自己命名空间里的
 * `speech` 帧说话，App 只认这一格、按 owner 归行；**旧的私有帧类型不再被 App 按名字认出**。
 */
import { describe, expect, it } from 'vitest';

import { createServerJournal, unknownAgentEvent } from '@topos/core/protocol';
import { applyFrame, emptyTranscript } from '@topos/app/transcript';
import {
  EXTERNAL_SPEECH_FRAME,
  externalMessageEvent,
  speakerOfTask,
} from '@topos/plugin-external-agent';

describe('External 具名回复进 App 转录', () => {
  it('owner 帧带发言者的名字、产品、挂名与目录，App 照它画、按消息标识续写', () => {
    const task = {
      profile: { name: 'Codex', provider: 'codex' },
      member: '复核',
      directory: { cwd: '/repo' },
      turns: [{ id: 'turn', directory: { cwd: '/repo/tree' } }],
    } as never;
    const journal = createServerJournal({ runId: 'turn' });
    let state = emptyTranscript();
    for (const [text, done] of [
      ['已检查', false],
      ['边界。', true],
    ] as const) {
      state = applyFrame(
        state,
        journal.event(externalMessageEvent('turn:answer', speakerOfTask(task, 'turn'), text, done)),
      );
    }
    expect(state.rows).toHaveLength(1);
    expect(state.rows[0]).toMatchObject({
      speaker: 'Codex',
      speakerProduct: 'codex',
      speakerLabel: '复核',
      speakerWhere: '/repo/tree',
      text: '已检查边界。',
      frozen: true,
    });
    expect(EXTERNAL_SPEECH_FRAME.startsWith('plugin.')).toBe(true);
  });

  it('旧的私有帧类型不再被 App 识别为发言者的回复', () => {
    const legacy = 'topos.external-agent.message';
    const journal = createServerJournal({ runId: 'turn' });
    const state = applyFrame(
      emptyTranscript(),
      journal.event(
        unknownAgentEvent(legacy, {
          type: legacy,
          messageId: 'm',
          agent: 'Codex',
          text: '正文',
          done: true,
        }),
      ),
    );
    expect(state.rows.some((row) => row.speaker !== undefined)).toBe(false);
  });
});
