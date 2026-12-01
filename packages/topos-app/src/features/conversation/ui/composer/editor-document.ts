import type { JSONContent } from '@tiptap/core';
import { segmentsOf } from '@/shared/lib/mention.js';

/** 序列化正文 → 编辑器文档；`references` 为 true 时把引用还原成芯片节点。 */
export function composerDocument(text: string, references = true) {
  return {
    type: 'doc',
    content: text.split('\n').map((line) => {
      const parts = references ? segmentsOf(line) : [{ type: 'text' as const, text: line }];
      const content = parts.flatMap<JSONContent>((part) => {
        if (part.type === 'mention') {
          return [{ type: 'mention', attrs: { ...part.mention } }];
        }
        return part.text === '' ? [] : [{ type: 'text', text: part.text }];
      });
      return { type: 'paragraph', ...(content.length === 0 ? {} : { content }) };
    }),
  };
}
