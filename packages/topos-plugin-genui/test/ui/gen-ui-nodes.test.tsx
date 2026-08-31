import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GenUiView } from '@/ui/GenUiView';
import { parseGenUiDocument } from '@/schema';

afterEach(cleanup);

describe('生成式界面内容', () => {
  it('表格按数值排序而不是按字符串排序', async () => {
    const document = parseGenUiDocument({
      items: [{ type: 'table', columns: ['数量'], rows: [[10], [2], [1]] }],
    });
    render(<GenUiView document={document} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '数量' }));
    expect(screen.getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['1', '2', '10']);
    await user.click(screen.getByRole('button', { name: '数量' }));
    expect(screen.getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['10', '2', '1']);
    expect(screen.getByRole('columnheader').getAttribute('aria-sort')).toBe('descending');
  });
  it('页签键盘切换正确面板且保留另一个面板内的输入', async () => {
    const document = parseGenUiDocument({
      items: [
        {
          type: 'tabs',
          tabs: [
            { label: '输入', items: [{ type: 'input', id: 'name', label: '名称' }] },
            { label: '查看', items: [{ type: 'text', content: '查看内容' }] },
          ],
        },
      ],
    });
    render(<GenUiView document={document} />);
    const user = userEvent.setup();
    await user.type(screen.getByRole('textbox'), '保留');
    const tabs = screen.getAllByRole('tab');
    await user.click(tabs[0]!);
    await user.keyboard('{ArrowRight}');
    expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual(['false', 'true']);
    expect(screen.queryByRole('textbox')).toBeNull();
    await user.keyboard('{Home}');
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('保留');
    expect(within(screen.getByRole('tabpanel')).getAllByRole('textbox')).toHaveLength(1);
  });
  it('文本和代码中的 HTML 不执行，进度暴露实际数值', () => {
    const document = parseGenUiDocument({
      items: [
        { type: 'text', content: '<img src="http://localhost" onerror="alert(1)">', size: 'h2' },
        { type: 'code', code: '<script>alert(1)</script>', lang: 'html' },
        { type: 'progress', label: '完成进度', value: 65 },
        { type: 'divider' },
        { type: 'badge', label: '预览' },
        { type: 'stat', label: '数量', value: 3 },
      ],
    });
    const { container } = render(<GenUiView document={document} />);
    expect(container.querySelectorAll('img,script')).toHaveLength(0);
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1);
    expect((screen.getByRole('progressbar') as HTMLProgressElement).value).toBe(65);
    expect(container.querySelectorAll('pre code')).toHaveLength(1);
    expect(screen.getAllByRole('separator')).toHaveLength(1);
  });
  it('图表同时提供可访问的原始数据并避免巨大数值生成无效几何', () => {
    const document = parseGenUiDocument({
      items: ['bars', 'line', 'donut'].map((kind) => ({
        type: 'chart',
        kind,
        data: [
          { label: 'A', value: 1e308 },
          { label: 'B', value: 1e308 },
        ],
      })),
    });
    const { container } = render(<GenUiView document={document} />);
    expect(screen.getAllByRole('img')).toHaveLength(3);
    expect(screen.getAllByRole('table')).toHaveLength(3);
    expect(screen.getAllByRole('cell').map((cell) => cell.textContent)).toEqual(
      Array.from({ length: 3 }, () => ['A', '1e+308', 'B', '1e+308']).flat(),
    );
    const shapes = Array.from(container.querySelectorAll('svg rect,svg circle,svg polyline'));
    expect(shapes.length).toBeGreaterThan(0);
    for (const shape of shapes) {
      expect(shape.outerHTML).not.toMatch(/NaN|Infinity/);
    }
  });
});
