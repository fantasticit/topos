import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { row } from './fixtures.js';

/** 真实对话组件的混合活动预览，供亮暗主题与窄列检查。 */
export function conversationPreview(): TranscriptState {
  return {
    lastSeq: 9,
    seen: new Set(),
    rows: [
      row('text', {
        id: 'question',
        role: 'user',
        text: '检查工作区里的配置与说明，整理需要调整的内容。',
      }),
      row('text', { id: 'intro', text: '我会先读取工作区说明和项目配置，再核对文件之间的引用。' }),
      row('tool', {
        id: 'read',
        callId: 'read',
        name: 'Read',
        argsText: '{"path":"README.md"}',
        preview: '项目说明已读取。',
      }),
      row('tool', {
        id: 'command',
        callId: 'command',
        name: 'Bash',
        argsText: '{"command":"ls -la packages/"}',
        preview: '目录检查完成。',
      }),
      row('text', { id: 'middle', text: '配置文件已经核对。接下来检查引用关系，确认修改范围。' }),
      row('tool', {
        id: 'search',
        callId: 'search',
        name: 'Grep',
        argsText: '{"pattern":"workspace","path":"packages/"}',
        preview: '找到 6 处引用。',
      }),
      row('tool', {
        id: 'write',
        callId: 'write',
        name: 'Write',
        argsText: '{"path":"review.md"}',
        preview: '检查记录已保存。',
      }),
      row('notice', { id: 'notice', text: '上下文已压缩，检查记录仍可查看。', status: 'info' }),
      row('text', {
        id: 'answer',
        text: '检查结果已整理：\n\n- 工作区配置与目录结构一致。\n- 发现两处说明需要更新，已记录文件位置。\n- 修改建议已保存，可展开上方活动查看检查过程。',
      }),
    ],
  };
}
