// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { SkillMarkdownBody } from '@/surface/skill-markdown-body.js';

afterEach(cleanup);

const BODY = [
  '见 [页面说明](svg/page.md) 与 [校验](validation.md)。',
  '外链 [文档](https://127.0.0.1/doc)。',
  '脚本 [点我](javascript:alert(1))。',
].join('\n\n');

describe('技能正文的链接渲染', () => {
  it('被拦截的链接降级成纯文本：保留文字、不露内部标记、不可跳转', () => {
    const { container } = render(<SkillMarkdownBody text={BODY} />);
    const text = container.textContent ?? '';

    expect(text).not.toMatch(/blocked/iu);
    expect(text).toContain('页面说明');
    expect(text).toContain('校验');
    expect(text).toContain('点我');
    const anchors = [...container.querySelectorAll('a')];
    expect(anchors.map((a) => a.getAttribute('href'))).toEqual(['https://127.0.0.1/doc']);
    expect(container.querySelector('a[href^="javascript"]')).toBeNull();
  });
});
