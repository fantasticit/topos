/**
 * **列宽可以拖，而且拖法与产品里那根分隔条是同一套。**
 *
 * 文件名那一列是定死的 210px，长一点的名字就被省略号吃掉；用户能做的只有把鼠标停上去
 * 等提示。列宽可调之后他自己就能解决这件事。
 *
 * 判据全在语义层：`role="separator"` 加 `aria-valuenow`，以及表格真的按这个数出列宽。
 * **不断言长相**——线多宽、什么颜色由 `pane-resize.module.css` 一处说了算。
 *
 * 交互纪律与 `use-pane-resize.tsx` 那根共用一个步进常数：同一个产品里出现两种拖法
 * 是最容易发生、也最难被发现的不一致。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { cleanup, createEvent, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  LIBRARY_COLUMN_MIN_WIDTH,
  NAME_COLUMN_WIDTH,
} from '@/features/library/ui/library-column-resize.js';
import { LibraryPane } from '@/features/library/ui/AppLibrary.js';
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import { PANE_RESIZE_KEY_STEP } from '@/shared/ui/use-pane-resize.js';

afterEach(() => {
  cleanup();
});

const ROWS: readonly LibraryRow[] = [
  {
    id: 'c1',
    name: '一个相当长的文件名用来说明为什么要能拖.md',
    kind: 'document',
    status: 'available',
    bytes: 2048,
    createdAt: 5,
    mediaType: 'text/markdown',
    sessionId: 's1',
    workspaceId: 'w1',
  },
];

/*
 * **只认表头里那一根。** rc-table 会把列标题原样再渲染一份放进零高度的量宽行里
 *（`Body/MeasureRow.js`），那份拷贝由样式表摘掉（`app-library.module.css`），
 * 但 jsdom 里不跑样式表，所以这里按结构限定在 `thead`。
 */
const nameHandle = (): HTMLElement =>
  document.querySelector('thead [data-library-column-resize="name"]') as HTMLElement;

const widthNow = (): number => Number(nameHandle().getAttribute('aria-valuenow'));

/** jsdom 没有 `PointerEvent`，`fireEvent.pointerDown` 造出来的事件不带 `clientX`。 */
function pointer(type: 'pointerDown' | 'pointerMove' | 'pointerUp', x: number): void {
  const event = createEvent[type](nameHandle());
  Object.defineProperty(event, 'clientX', { value: x });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  fireEvent(nameHandle(), event);
}

function drag(from: number, to: number): void {
  pointer('pointerDown', from);
  pointer('pointerMove', to);
  pointer('pointerUp', to);
}

describe('我的文件：列宽可拖', () => {
  it('每个具名列的表头上都有一根可聚焦的分隔条，报得出当前列宽', () => {
    render(<LibraryPane items={ROWS} onReveal={() => Promise.resolve()} />);

    const handles = document.querySelectorAll('thead [data-library-column-resize]');
    expect(handles).toHaveLength(4);
    expect(nameHandle().getAttribute('role')).toBe('separator');
    expect(nameHandle().getAttribute('aria-orientation')).toBe('vertical');
    expect(nameHandle().tabIndex).toBe(0);
    expect(widthNow()).toBe(NAME_COLUMN_WIDTH);
  });

  it('往右拖多少，这一列就宽多少，而且表格真的按这个数出列', () => {
    render(<LibraryPane items={ROWS} onReveal={() => Promise.resolve()} />);

    drag(400, 460);

    expect(widthNow()).toBe(NAME_COLUMN_WIDTH + 60);
    // 数字不能只停在 aria 上：它得真的到表格的列定义里去。
    const columns = document.querySelectorAll('colgroup col');
    expect(columns[0]?.getAttribute('style')).toContain(`${String(NAME_COLUMN_WIDTH + 60)}px`);
  });

  it('键盘也能调，一步走的是与那根面板分隔条同一个数', () => {
    render(<LibraryPane items={ROWS} onReveal={() => Promise.resolve()} />);

    fireEvent.keyDown(nameHandle(), { key: 'ArrowRight' });
    expect(widthNow()).toBe(NAME_COLUMN_WIDTH + PANE_RESIZE_KEY_STEP);

    fireEvent.keyDown(nameHandle(), { key: 'ArrowLeft' });
    expect(widthNow()).toBe(NAME_COLUMN_WIDTH);
  });

  it('有下限：一路往左拖也拖不到零宽或负数', () => {
    render(<LibraryPane items={ROWS} onReveal={() => Promise.resolve()} />);

    drag(400, -4000);

    expect(widthNow()).toBe(LIBRARY_COLUMN_MIN_WIDTH);
  });

  /*
   * **量宽行里那份拷贝必须摘干净。** rc-table 把列标题原样再渲染一份去量自然宽度，
   * 那一行虽然 `aria-hidden`，里面的拖条却仍然可聚焦——Tab 走到表头之后凭空多出
   * 四次停顿，而屏幕上什么都看不到。摘它只能在样式表里做（组件分辨不出自己是哪一份），
   * 所以这一条钉的是那条规则确实在，判据是文本而不是渲染结果。
   */
  it('量宽行里那份拷贝被摘出 Tab 序——它在屏幕上并不存在', () => {
    const css = readFileSync(
      path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        '../../../../src/features/library/ui/app-library.module.css',
      ),
      'utf8',
    );

    expect(css).toMatch(
      /\.ant-table-measure-row\)?\s+\.columnResizeHandle\s*\{[^}]*display:\s*none/u,
    );
  });

  it('拖过之后翻页、搜索都不把宽度弹回去——那等于每翻一页重拖一次', () => {
    render(<LibraryPane items={ROWS} onReveal={() => Promise.resolve()} />);
    drag(400, 460);

    fireEvent.change(document.querySelector('[data-library-search="true"]') as Element, {
      target: { value: '一个' },
    });

    expect(widthNow()).toBe(NAME_COLUMN_WIDTH + 60);
  });
});
