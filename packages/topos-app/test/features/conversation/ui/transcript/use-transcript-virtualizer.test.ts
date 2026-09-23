import { expect, test } from 'vitest';
import { activeTranscriptKey } from '@/features/conversation/ui/transcript/use-transcript-virtualizer.js';

const layout = {
  items: [
    { index: 0, key: 'first', size: 100, start: 0 },
    { index: 1, key: 'second', size: 200, start: 100 },
    { index: 2, key: 'third', size: 100, start: 300 },
  ],
  totalSize: 400,
};

test('以视口中线落入的轮次作为目录激活项', () => {
  expect(activeTranscriptKey(layout, { height: 100, top: 60 })).toBe('second');
  expect(activeTranscriptKey(layout, { height: 100, top: 300 })).toBe('third');
});

test('滚动到真实顶部和底部时分别激活首条与末条', () => {
  expect(activeTranscriptKey(layout, { height: 300, top: 0 })).toBe('first');
  expect(activeTranscriptKey(layout, { height: 300, top: 100 })).toBe('third');
});

test('空对话不生成目录激活项', () => {
  expect(activeTranscriptKey({ items: [], totalSize: 0 }, { height: 100, top: 0 })).toBeUndefined();
});
