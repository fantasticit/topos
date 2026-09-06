/**
 * 资料库永远扁表、永远跨空间。出处落在 data-*，不绑文案。
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LibraryPane } from '@/features/library/ui/AppLibrary.js';
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

afterEach(() => {
  cleanup();
});

const ROW: LibraryRow = {
  id: 'a1',
  name: '报告.md',
  kind: 'document',
  status: 'available',
  bytes: 12,
  createdAt: 1,
  mediaType: 'text/markdown',
  sessionId: 's1',
};

describe('资料库扁表', () => {
  it('没有空间段控；有 workspaceId 的行标出处', () => {
    render(
      <LibraryPane
        items={[
          { ...ROW, workspaceId: 'w1' },
          { ...ROW, id: 'a2', workspaceId: 'w2' },
        ]}
      />,
    );
    expect(document.querySelector('[data-library-scope]')).toBeNull();
    expect(document.querySelectorAll('[data-library-session]').length).toBe(0);
    expect(
      [...document.querySelectorAll('[data-library-id]')]
        .map((node) => node.getAttribute('data-library-id'))
        .sort(),
    ).toEqual(['a1', 'a2']);
    expect(
      screen
        .getAllByTestId('library-workspace')
        .map((node) => node.dataset.libraryWorkspace)
        .sort(),
    ).toEqual(['w1', 'w2']);
  });

  it('无 workspaceId 的行不标出处', () => {
    render(<LibraryPane items={[ROW]} />);
    expect(screen.queryAllByTestId('library-workspace')).toHaveLength(0);
  });

  it('时间给人看短格式，测试只认时间戳属性', () => {
    render(<LibraryPane items={[ROW]} />);
    expect(
      document.querySelector('[data-library-id="a1"]')?.getAttribute('data-library-time'),
    ).toBe('1');
    expect(document.querySelector('[data-library-time-format="short"]')).not.toBeNull();
  });
});

describe('进入资料库就要问宿主', () => {
  it('页面一挂上就问一遍全部类型，不是等用户切一次筛选才请求', () => {
    const onKindChange = vi.fn();
    render(<LibraryPane items={[]} onKindChange={onKindChange} />);
    expect(onKindChange).toHaveBeenCalledTimes(1);
    expect(onKindChange).toHaveBeenCalledWith('');
  });
});
