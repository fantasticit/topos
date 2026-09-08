import { describe, expect, it } from 'vitest';
import { feishuMessageOf } from '@/connectors/feishu-message.js';

const event = (chatType = 'p2p', mentions: unknown[] = []) => ({
  sender: { sender_type: 'user', sender_id: { open_id: 'sender-1' } },
  message: {
    message_id: 'message-1',
    chat_id: 'chat-1',
    chat_type: chatType,
    message_type: 'text',
    content: JSON.stringify({ text: '@_user_1 检查文件' }),
    create_time: '1788800000000',
    mentions,
  },
});

describe('飞书通道消息身份', () => {
  it('保留平台消息、会话与发送者标识', () => {
    expect(feishuMessageOf(event(), 'bot-1')).toMatchObject({
      id: 'message-1',
      conversation: 'chat-1',
      sender: 'sender-1',
      group: false,
      receivedAt: 1788800000000,
    });
  });
  it('只把提及当前机器人的群消息视为任务', () => {
    const other = [{ key: '@_user_1', id: { open_id: 'other-bot' } }];
    expect(feishuMessageOf(event('group', other), 'bot-1')?.mentioned).toBe(false);
    const own = [{ key: '@_user_1', id: { open_id: 'bot-1' } }];
    expect(feishuMessageOf(event('group', own), 'bot-1')).toMatchObject({
      mentioned: true,
      text: '检查文件',
    });
  });
  it('拒绝机器人消息、损坏正文和未知会话类型', () => {
    const frame = event();
    frame.sender.sender_type = 'app';
    expect(feishuMessageOf(frame, 'bot-1')).toBeUndefined();
    expect(feishuMessageOf(event('unknown'), 'bot-1')).toBeUndefined();
    frame.sender.sender_type = 'user';
    frame.message.content = '{';
    expect(feishuMessageOf(frame, 'bot-1')).toBeUndefined();
  });
});
