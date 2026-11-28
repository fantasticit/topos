import { expect, it } from 'vitest';
import { skillFrontmatter } from '@/hub-validation.js';

it('缺失字段、重复键、非法类型及损坏的嵌套流式值都被拒绝', () => {
  for (const header of [
    'name: guide',
    'name: guide\nname: other\ndescription: text',
    'name: guide\ndescription: [array]',
    'name: guide\ndescription: text\nmetadata:\n  tags: [unclosed',
  ]) {
    expect(() => skillFrontmatter(`---\n${header}\n---\n# Body`)).toThrow();
  }
});
it('标准名称与块标量描述可以与附加映射及列表共同使用', () => {
  const header = 'name: guide\ndescription: >\n  complete\n  method\nmetadata:\n  tags: [a, b]';
  const result = skillFrontmatter(`---\n${header}\n---\n# Body`);
  expect(result.name).toBe('guide');
  expect(result.description.trim().split(/\s+/u)).toHaveLength(2);
});
