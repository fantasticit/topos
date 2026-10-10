/**
 * Markdown 预览住在窄侧栏里，内容宽度不可信：路径、表格单元格和代码都可能比侧栏宽。
 * jsdom 不做布局，因此这里守住决定布局行为的三条契约。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');
// 预览栏外框随通用文件预览迁到 @topos/ui（硬切 C3c）：「我的文件」页与对话检视同用这一份。
const LIBRARY_CSS = readFileSync(
  path.join(srcDir, '../../topos-ui/src/shared/file-preview/ui/file-preview-pane.module.css'),
  'utf8',
);
// 预览正文的 Markdown 那一档随通用文件预览迁出（硬切 C3b）。
const PREVIEW_CSS = readFileSync(
  path.join(srcDir, '../../topos-ui/src/shared/file-preview/ui/file-preview-body.module.css'),
  'utf8',
);

function blockOf(selector: string, CSS = LIBRARY_CSS): string {
  const at = CSS.indexOf(`${selector} {`);
  if (at === -1) {
    return '';
  }
  const from = CSS.indexOf('{', at);
  return CSS.slice(from + 1, CSS.indexOf('}', from)).replace(/\s+/g, ' ');
}

describe('Markdown 预览的滚动边界', () => {
  it('滚动容器允许在窄侧栏里收缩，长内容不能把滚动条推到屏幕外', () => {
    const body = blockOf('.previewBody');
    expect(body).toMatch(/min-width:\s*0/);
    expect(body).toMatch(/max-width:\s*100%/);
    expect(body).toMatch(/overflow-y:\s*auto/);
  });

  it('Markdown 宿主限制在侧栏宽度内，并允许不可断路径换行', () => {
    const markdown = blockOf('.previewMarkdown', PREVIEW_CSS);
    expect(markdown).toMatch(/max-width:\s*100%/);
    expect(markdown).toMatch(/overflow-wrap:\s*anywhere/);
  });
});
