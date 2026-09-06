/**
 * **不是用户按的那种中止，必须说出口。**
 *
 * `run.finished` 的 `interrupted` 一档此前完全静默，理由写得很清楚：「用户自己按的
 * 停止，不留痕——他知道自己停了什么」。那条理由对**用户按停**成立，对别的中止不成立。
 *
 * 桌面宿主里能掐一次运行的至少有三样：用户手动停止、会话被归档、宿主收场
 * （sidecar 重启时客户端会自动重连重生，用户根本看不到进程换过）。三者此前在线上
 * 完全同形，于是后两种在屏幕上就成了「上一轮对话莫名结束」——那是用户的实测原话。
 *
 * 协议次版本 13 给 `run.finished` 加了 `interruptedBy`，界面据它分流。
 */
import { describe, expect, it } from 'vitest';

import {
  USER_STOP_REASON,
  noticeFields,
} from '@/features/conversation/model/transcript/notice-fields.js';

// 抄一份字面量就是第三份真相；`user-stop-reason-single-source` 钉的正是这件事。
const USER_STOP = USER_STOP_REASON;

function fieldsOf(interruptedBy?: string): ReturnType<typeof noticeFields> {
  return noticeFields({
    type: 'run.finished',
    status: 'interrupted',
    usage: {},
    ...(interruptedBy === undefined ? {} : { interruptedBy }),
  });
}

describe('中止的呈现按"是谁掐的"分流', () => {
  it('用户自己按的停止照旧不留痕——他知道自己停了什么', () => {
    expect(fieldsOf(USER_STOP)).toEqual({});
  });

  it('会话被归档要说出口，且把原因原样带上', () => {
    const fields = fieldsOf('这条会话被归档了');

    expect(fields.text).toContain('归档');
    expect(fields.status).toBeTypeOf('string');
  });

  it('宿主收场同样说出口——用户看不到 sidecar 换过', () => {
    expect(fieldsOf('这条会话被移除了（归档或宿主收场）').text).toContain('宿主收场');
  });

  /**
   * **不知道是谁掐的，也要说出口**，而且要如实说"不知道"。
   *
   * 缺了 `interruptedBy` 的情形有两种：老端点（次版本 13 之前）、以及中止方没给原因。
   * 两种都不能当成"用户按的停止"——把未知归到静默那一档，正是本轮要修的那个毛病。
   */
  it('没带原因时不当成用户按停，如实说不知道', () => {
    const fields = fieldsOf();

    expect(fields.text).toBeTypeOf('string');
    expect(fields.text).not.toBe('');
  });

  it('正常收尾照旧一个字都不说', () => {
    expect(noticeFields({ type: 'run.finished', status: 'ok', usage: {} })).toEqual({});
  });
});
