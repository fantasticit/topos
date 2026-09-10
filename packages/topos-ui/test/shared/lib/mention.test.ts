import { expect, it } from 'vitest';
import { parseMentions, serializeMention, segmentsOf } from '@/shared/lib/mention.js';

it('执行者地址与文件地址分别往返，正文中的普通 @ 不成为地址', () => {
  const agent = { kind: 'agent' as const, id: 'agent-one', label: 'Agent One' };
  const file = { kind: 'file' as const, id: 'uploads/a.txt', label: 'a.txt' };
  const text = `${serializeMention(agent)} 检查 ${serializeMention(file)} contact@localhost`;
  expect(parseMentions(text).map((span) => span.mention)).toEqual([agent, file]);
  expect(
    segmentsOf(text)
      .map((segment) =>
        segment.type === 'mention' ? serializeMention(segment.mention) : segment.text,
      )
      .join(''),
  ).toBe(text);
});

it('序列化移除地址分隔符，不能通过名称引入第二个地址', () => {
  const token = serializeMention({ kind: 'agent', id: 'one{two}', label: 'A|B' });
  const parsed = parseMentions(token);
  expect(parsed).toHaveLength(1);
  expect(parsed[0]?.mention).toEqual({ kind: 'agent', id: 'onetwo', label: 'AB' });
});
