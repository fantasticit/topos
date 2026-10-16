/**
 * 对话框的内容可以很长，但关闭入口和动作区必须始终留在视口内。
 *
 * jsdom 不计算真实布局，因此这里守公共 Ant Modal 骨架上的结构约束；实际尺寸另由
 * Chrome 验证。规则放在全局入口，才能同时覆盖专家团、设置、编辑器和确认弹窗。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');
const CSS = readFileSync(path.join(srcDir, 'shared/theme/tokens.css'), 'utf8');
const MODAL_CSS = readFileSync(path.join(srcDir, 'shared/theme/antd-modal.css'), 'utf8');

function blockOf(selector: string): string {
  const at = CSS.indexOf(selector);
  if (at === -1) {
    return '';
  }
  const from = CSS.indexOf('{', at);
  return CSS.slice(from + 1, CSS.indexOf('}', from)).replace(/\s+/g, ' ');
}

describe('公共对话框的视口边界', () => {
  it('弹窗高度受视口约束', () => {
    const modal = blockOf(':where(.ant-modal)');
    expect(modal).toMatch(
      /max-height:\s*calc\(100dvh\s*-\s*48px\s*-\s*var\(--titlebar-inset,\s*0px\)\)/,
    );
  });

  it('容器形成不会溢出的纵向布局', () => {
    const container = blockOf(':where(.ant-modal-container)');
    expect(container).toMatch(/display:\s*flex/);
    expect(container).toMatch(/flex-direction:\s*column/);
    expect(container).toMatch(/max-height:\s*inherit/);
    expect(container).toMatch(/overflow:\s*hidden/);
  });

  it('只有内容区滚动，标题与动作区不收缩', () => {
    const body = blockOf(':where(.ant-modal-body)');
    expect(body).toMatch(/min-height:\s*0/);
    expect(body).toMatch(/overflow-y:\s*auto/);

    const chrome = blockOf(':where(.ant-modal-header)');
    expect(chrome).toMatch(/flex:\s*none/);
    expect(CSS).toContain(':where(.ant-modal-footer)');
  });

  it('滚动条贴弹窗外沿，正文仍保留右侧安全间距', () => {
    const body = MODAL_CSS.match(/\.ant-modal-body\s*\{([^}]*)\}/u)?.[1] ?? '';

    expect(body).toContain('margin-inline-end: calc(var(--modal-body-inline-end) * -1)');
    expect(body).toMatch(/padding-inline-end:\s*var\(--modal-body-inline-end\)/u);
  });

  it('正文复用弹窗容器的表面，不读取宿主根主题变量', () => {
    const marker = MODAL_CSS.indexOf('正文不另画表面');
    const selector = MODAL_CSS.indexOf('.ant-modal-body', marker);
    const open = MODAL_CSS.indexOf('{', selector);
    const surfaceRule = MODAL_CSS.slice(open + 1, MODAL_CSS.indexOf('}', open));

    expect(marker).toBeGreaterThanOrEqual(0);
    expect(surfaceRule).toMatch(/background:\s*transparent/u);
    expect(surfaceRule).not.toContain('var(--card)');
  });
});
