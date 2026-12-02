import { readFileSync } from 'node:fs';
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { CollectionShell } from '@topos/ui/v6.js';
import collection from '@topos/ui/shared/ui/collection-shell.module.css';
import host from '@/app/routing/plugin-surface-host.module.css';

afterEach(cleanup);
/** jsdom 不排版；加载真实规则后核对可收缩高度链，不伪造 scrollHeight。 */
function stylesheet(path: string, names: Record<string, string>) {
  const style = document.createElement('style');
  style.textContent = readFileSync(new URL(path, import.meta.url), 'utf8')
    .replace(/:global\(([^)]+)\)/g, '$1')
    .replace(/\.([a-zA-Z][\w-]*)/g, (match, name: string) =>
      names[name] ? `.${names[name]}` : match,
    );
  document.head.append(style);
  return style;
}
it('集合承载链传递有限高度，正文可收缩且独占溢出滚动', () => {
  const styles = [
    stylesheet('../../../src/app/routing/plugin-surface-host.module.css', host),
    stylesheet('../../../../topos-ui/src/shared/ui/collection-shell.module.css', collection),
  ];
  try {
    const view = render(
      <div style={{ height: '360px', overflow: 'hidden' }}>
        <div className={host.surface} data-surface-layout="page">
          <div className={host.embedded}>
            <div data-plugin-surface-root>
              <CollectionShell title="资源" query="" onQuery={() => undefined} status="ready">
                {Array.from({ length: 40 }, (_, i) => (
                  <button key={i}>{i}</button>
                ))}
              </CollectionShell>
            </div>
          </div>
        </div>
      </div>,
    );
    const scroll = view.container.querySelector<HTMLElement>('[data-collection-scroll]')!;
    expect(getComputedStyle(scroll).overflow).toBe('auto');
    expect(getComputedStyle(scroll).minHeight).toBe('0');
    expect(getComputedStyle(scroll).flexGrow).toBe('1');
    const frame = scroll.parentElement!;
    expect(getComputedStyle(frame).overflow).toBe('hidden');
    expect(getComputedStyle(frame).minHeight).toBe('0');
    let node = frame.parentElement!;
    for (let i = 0; i < 4; i++) {
      expect(getComputedStyle(node).height).toBe('100%');
      node = node.parentElement!;
    }
    expect(getComputedStyle(node).height).toBe('360px');
    expect(getComputedStyle(node).overflow).toBe('hidden');
  } finally {
    styles.forEach((style) => style.remove());
  }
});
