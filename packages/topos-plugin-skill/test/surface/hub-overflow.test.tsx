// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { SkillMarkdownBody } from '@/surface/skill-markdown-body.js';
afterEach(cleanup);
it('长文本约束到正文宽度，代码保持独立滚动而不扩张网格', () => {
  const style = document.createElement('style');
  style.textContent = readFileSync('src/surface/skill-hub.css', 'utf8');
  document.head.append(style);
  try {
    const view = render(
      <div className="skill-hub-detail">
        <p>{'long'.repeat(100)}</p>
        <label>
          <select />
        </label>
        <article className="skill-hub-preview">
          <SkillMarkdownBody text={`\`\`\`sh\n${'command'.repeat(100)}\n\`\`\``} />
        </article>
      </div>,
    );
    for (const node of view.container.querySelectorAll(
      '.skill-hub-detail, .skill-hub-detail > *, .markdown-flow, pre',
    )) {
      expect(getComputedStyle(node).minWidth).toBe('0');
    }
    expect(getComputedStyle(view.container.querySelector('pre')!).overflowX).toBe('auto');
    expect(getComputedStyle(view.container.querySelector('pre code')!).whiteSpace).toBe('pre');
  } finally {
    style.remove();
  }
});
