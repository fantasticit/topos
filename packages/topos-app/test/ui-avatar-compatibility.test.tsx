import { act, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { UiAvatarInput, UiCatalog } from '@topos/ui-extension';
import { createUiAvatar } from '@/ui-avatar.js';

const disposers: Array<() => void> = [];
afterEach(async () => {
  await act(async () => {
    for (const dispose of disposers.splice(0)) {
      dispose();
    }
  });
});
const input: UiAvatarInput = {
  reference: { owner: 'fixture', id: 'package', path: 'portrait.png' },
  icon: 'bot',
  tone: 'slate',
};
async function mount(catalog?: UiCatalog, over: Partial<UiAvatarInput> = {}) {
  const node = document.createElement('div');
  document.body.append(node);
  await act(async () => {
    const handle = createUiAvatar(catalog).mount(node, { ...input, ...over });
    disposers.push(() => {
      handle.dispose();
      node.remove();
    });
  });
  return node;
}
function catalog(items: unknown) {
  const query = vi.fn(async () => [{ owner: 'fixture', items }]);
  return {
    query,
    workspaces: async () => [],
    models: async () => [],
    capabilities: async () => [],
  };
}
it('未提供资源服务时保留图标，不画破图', async () => {
  const node = await mount();
  expect(node.querySelector('img')).toBeNull();
  expect(node.querySelector('svg')).not.toBeNull();
});
it('没有引用与身份提示时不请求资源', async () => {
  const provider = catalog({ url: 'data:image/png;base64,YQ==' });
  const node = await mount(provider, { reference: undefined });
  expect(provider.query).not.toHaveBeenCalled();
  expect(node.querySelector('img')).toBeNull();
});
it('真实资源目录返回图片后按owner与reference展示', async () => {
  const provider = catalog({ url: 'data:image/png;base64,YQ==' });
  const node = await mount(provider);
  await waitFor(() =>
    expect(node.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,YQ=='),
  );
  expect(provider.query).toHaveBeenCalledWith('avatar', { reference: input.reference });
});
it('不完整或未知URL不会变成损坏图片', async () => {
  const provider = catalog({ bytes: 'YQ==' });
  const node = await mount(provider);
  expect(provider.query).toHaveBeenCalledTimes(1);
  expect(node.querySelector('img')).toBeNull();
});
it('同连接中同一资源多次挂载只读取一次', async () => {
  const provider = catalog({ url: 'data:image/png;base64,YQ==' });
  const nodes = [await mount(provider), await mount(provider), await mount(provider)];
  await waitFor(() => expect(nodes.every((node) => node.querySelector('img') !== null)).toBe(true));
  expect(provider.query).toHaveBeenCalledTimes(1);
});
it('fill模式让图片尺寸由外层决定，不写固定像素属性', async () => {
  const node = await mount(catalog({ url: 'data:image/png;base64,YQ==' }), {
    fill: true,
    size: 18,
  });
  await waitFor(() => expect(node.querySelector('img')).not.toBeNull());
  expect(node.querySelector('img')?.hasAttribute('width')).toBe(false);
  expect(node.querySelector('img')?.hasAttribute('height')).toBe(false);
});
it('fill的容器与图片都铺满父尺寸', async () => {
  const node = await mount(catalog({ url: 'data:image/png;base64,YQ==' }), { fill: true });
  await waitFor(() => expect(node.querySelector('img')).not.toBeNull());
  expect(node.querySelector('img')?.style.width).toBe('100%');
  expect(node.querySelector('span')?.style.height).toBe('100%');
});
it('未声明fill时继续使用明确尺寸', async () => {
  const node = await mount(catalog({ url: 'data:image/png;base64,YQ==' }), { size: 24 });
  await waitFor(() => expect(node.querySelector('img')?.getAttribute('width')).toBe('24'));
  expect(node.querySelector('img')?.getAttribute('height')).toBe('24');
});
it('身份提示由资源目录解析，宿主不需要专家包映射表', async () => {
  const provider = catalog({ url: 'data:image/png;base64,YQ==' });
  const node = await mount(provider, { reference: undefined, agent: 'researcher' });
  await waitFor(() => expect(node.querySelector('img')).not.toBeNull());
  expect(provider.query).toHaveBeenCalledWith('avatar', { agent: 'researcher' });
});
