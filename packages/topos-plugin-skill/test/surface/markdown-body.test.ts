import { describe, expect, it } from 'vitest';

import { readableSkillBody } from '@/surface/markdown-body.js';

describe('技能只读正文', () => {
  it('剥离技能清单 frontmatter，只把说明正文交给 Markdown 渲染器', () => {
    expect(
      readableSkillBody('---\nname: research\ndescription: 研究\n---\n# 研究指南\n\n- 查找来源'),
    ).toBe('# 研究指南\n\n- 查找来源');
  });
});
