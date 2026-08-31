import { describe, expect, it } from 'vitest';
import { render } from 'ink-testing-library';
import { FrozenPluginLinesRow, ExpandedPluginLinesPanel } from '@/render/plugin-lines-row';
import type { FrozenPluginLines } from '@/render/types';

const long: FrozenPluginLines = {
  kind: 'plugin-lines',
  lines: ['heading', 'copyable-command', '一', '二', '三', '四', '五'].map((text) => ({ text })),
};
describe('通用插件多行组件', () => {
  it('每条文本独占可复制的一行，五行之后可展开', () => {
    const view = render(<FrozenPluginLinesRow presentation={long} ascii />);
    const lines = (view.lastFrame() ?? '').split('\n');
    expect(lines[1]?.trim()).toBe('copyable-command');
    expect(lines.slice(2, 5).map((line) => line.trim())).toEqual(['一', '二', '三']);
    expect(lines.some((line) => line.includes('2'))).toBe(true);
    view.unmount();
  });
  it('展开保留后续行，短内容不制造空面板', () => {
    const expanded = render(<ExpandedPluginLinesPanel presentation={long} />);
    expect(expanded.lastFrame()).toContain('四');
    expect(expanded.lastFrame()).toContain('五');
    expanded.unmount();
    const short = render(
      <ExpandedPluginLinesPanel
        presentation={{ kind: 'plugin-lines', lines: [{ text: 'short' }] }}
      />,
    );
    expect(short.lastFrame()).toBe('');
    short.unmount();
  });
});
