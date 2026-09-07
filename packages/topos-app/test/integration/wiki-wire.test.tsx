import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { App } from '@/app/App';
import { initialState } from '@/app/composition/app-state';
import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);
it('真实应用经插件入口读取知识库，在页内切换工作区后继续读取目标知识库', async () => {
  const bridge = createFakeHost();
  const inner = bridge.call.bind(bridge);
  const reads: string[] = [];
  const images: string[] = [];
  bridge.call = async (method, params) => {
    if (method === 'workspace.list') {
      return [
        { id: 'one', name: 'One' },
        { id: 'two', name: 'Two' },
      ];
    }
    if (method === 'desktop.settings') {
      return { workspaceId: 'one' };
    }
    if (method === 'capability.list') {
      return [
        {
          id: 'wiki',
          packageName: '@topos/plugin-wiki',
          enabled: true,
          selfEnabled: true,
          requires: [],
        },
      ];
    }
    if (method === 'wiki.image') {
      images.push(String(params?.workspaceId));
      return 'data:image/png;base64,iVBORw0KGgo=';
    }
    if (method === 'wiki.snapshot') {
      reads.push(String(params?.workspaceId));
      return {
        initialized: true,
        pages: [
          {
            path: 'gen/index.md',
            title: 'Index',
            kind: 'index',
            text: '# Index\n![图](../raw/picture.png)',
          },
          { path: 'raw/picture.png', title: 'picture', kind: 'source', text: null },
        ],
        links: [],
      };
    }
    return inner(method, params);
  };
  const { container } = render(
    <App bridge={bridge} initial={{ ...initialState(), workspaceId: 'one' }} />,
  );
  const nav = await waitFor(() => {
    const node = container.querySelector('[data-nav-route="wiki"]');
    expect(node).not.toBeNull();
    return node!;
  });
  fireEvent.click(nav);
  await waitFor(() => expect(reads).toContain('one'));
  await waitFor(() => expect(images).toContain('one'));
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '知识库工作区' }));
  const option = await screen.findByText('Two', { selector: '.ant-select-item-option-content' });
  fireEvent.click(option);
  await waitFor(() => expect(reads).toContain('two'));
  await waitFor(() => expect(images).toContain('two'));
  expect(container.querySelector('[data-main="wiki"]')).not.toBeNull();
});
