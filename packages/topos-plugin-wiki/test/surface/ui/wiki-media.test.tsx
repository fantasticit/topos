// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { WikiImage } from '@/surface/ui/WikiImage.js';
import { WikiArticle } from '@/surface/ui/WikiArticle.js';
import { WikiGraph } from '@/surface/ui/WikiGraph.js';
import { buildWikiSnapshot } from '@/browser.js';
afterEach(cleanup);
const props = {
  src: 'raw/photo.png',
  alt: 'photo',
  from: 'gen/index.md',
  paths: ['raw/photo.png'],
  onLocal: vi.fn(),
};
it('本地图片读取失败可重试，也可返回资料页', async () => {
  const image = vi
    .fn()
    .mockRejectedValueOnce(new Error('不可用'))
    .mockResolvedValue('data:image/png;base64,AA==');
  render(<WikiImage {...props} image={image} />);
  await waitFor(() => expect(screen.getByRole('status')).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: '查看图片资料' }));
  expect(props.onLocal).toHaveBeenCalledWith(props.src);
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await waitFor(() =>
    expect(screen.getByAltText('photo').getAttribute('src')).toBe('data:image/png;base64,AA=='),
  );
  fireEvent.error(screen.getByAltText('photo'));
  await waitFor(() => expect(screen.getByRole('status')).toBeTruthy());
});
it('切换图片时丢弃迟到的成功和失败结果', async () => {
  let resolve: (value: string) => void = () => {};
  let reject: (value: Error) => void = () => {};
  const image = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<string>((r) => {
          resolve = r;
        }),
    )
    .mockImplementationOnce(
      () =>
        new Promise<string>((_, r) => {
          reject = r;
        }),
    )
    .mockResolvedValue('data:image/png;base64,Aw==');
  const view = render(<WikiImage {...props} image={image} />);
  view.rerender(<WikiImage {...props} src="raw/next.png" paths={['raw/next.png']} image={image} />);
  view.rerender(<WikiImage {...props} src="raw/last.png" paths={['raw/last.png']} image={image} />);
  await act(async () => {
    resolve('old');
    reject(new Error('old'));
  });
  await waitFor(() =>
    expect(screen.getByAltText('photo').getAttribute('src')).toBe('data:image/png;base64,Aw=='),
  );
  expect(screen.queryByRole('status')).toBeNull();
});
it('远程图片不请求本地服务，加载失败提供来源链接', async () => {
  const image = vi.fn();
  render(<WikiImage {...props} src="https://localhost/photo.png" image={image} />);
  await waitFor(() => expect(screen.getByAltText('photo')).toBeTruthy());
  fireEvent.error(screen.getByAltText('photo'));
  expect(screen.getByRole('link').getAttribute('href')).toBe('https://localhost/photo.png');
  expect(image).not.toHaveBeenCalled();
});
it('缺失图片服务不会无限等待', async () => {
  render(<WikiImage {...props} />);
  await waitFor(() => expect(screen.getByRole('status')).toBeTruthy());
});
it('文章区分图片、二进制与纯文本并解析站内链接和锚点', async () => {
  const snapshot = buildWikiSnapshot([
    {
      path: 'gen/index.md',
      text: '# Heading\n[链接](other.md#Anchor)\n[缺失](missing.md)\n[外链](https://localhost/path)\n![photo](../raw/photo.png)',
    },
    { path: 'gen/other.md', text: '# Anchor' },
    { path: 'raw/photo.png', text: null },
    { path: 'raw/data.csv', text: 'a,b' },
    { path: 'raw/data.bin', text: null },
  ]);
  const onSelect = vi.fn();
  const onMissing = vi.fn();
  const image = vi.fn().mockResolvedValue('data:image/png;base64,AA==');
  const common = {
    snapshot,
    onSelect,
    onMissing,
    image,
    fragment: 'heading',
    navigationRevision: 1,
  };
  const view = render(
    <WikiArticle {...common} page={snapshot.pages.find((p) => p.path === 'gen/index.md')!} />,
  );
  fireEvent.click(screen.getByRole('link', { name: '链接' }));
  expect(onSelect).toHaveBeenCalledWith('gen/other.md#Anchor');
  fireEvent.click(screen.getByRole('link', { name: '缺失' }));
  expect(onMissing).toHaveBeenCalledWith('missing.md');
  await waitFor(() => expect(image).toHaveBeenCalled());
  for (const path of ['raw/photo.png', 'raw/data.csv', 'raw/data.bin']) {
    view.rerender(
      <WikiArticle {...common} fragment="%" page={snapshot.pages.find((p) => p.path === path)!} />,
    );
    expect(view.container.querySelector('article')).not.toBeNull();
  }
});
it('关系图支持键盘和鼠标跳转', () => {
  const snapshot = buildWikiSnapshot([
    { path: 'gen/a.md', text: '# A\n[[b]]' },
    { path: 'gen/b.md', text: '# B' },
  ]);
  const onSelect = vi.fn();
  render(<WikiGraph snapshot={snapshot} selected="gen/a.md" onSelect={onSelect} />);
  fireEvent.click(screen.getAllByRole('button', { name: 'B' })[0]!);
  fireEvent.keyDown(screen.getAllByRole('button', { name: 'A' })[0]!, { key: 'Enter' });
  fireEvent.keyDown(screen.getAllByRole('button', { name: 'A' })[0]!, { key: 'Escape' });
  expect(onSelect.mock.calls).toEqual([['gen/b.md'], ['gen/a.md']]);
});
