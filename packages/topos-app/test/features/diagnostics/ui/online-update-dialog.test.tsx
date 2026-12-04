import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ExternalLinkProvider } from '@/shared/ui/ExternalLinkProvider.js';
import { OnlineUpdateDialog } from '@/features/diagnostics/ui/OnlineUpdateDialog.js';
afterEach(cleanup);
it.each([{ route: 'signed' }, { route: 'package', canInstall: true }] as const)(
  '已就绪的更新可以重启安装，失败可重新检查',
  (route) => {
    const execute = vi.fn(async () => undefined);
    const view = render(
      <OnlineUpdateDialog
        state={{ phase: 'available', ...route }}
        execute={execute}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '下载更新' }));
    expect(execute).toHaveBeenCalledWith('download');
    view.rerender(
      <OnlineUpdateDialog
        state={{ phase: 'ready', ...route }}
        execute={execute}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '重启并安装' }));
    expect(execute).toHaveBeenCalledWith('install');
    view.rerender(
      <OnlineUpdateDialog state={{ phase: 'failed' }} execute={execute} onClose={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: '重新检查' }));
    expect(execute).toHaveBeenCalledWith('check');
  },
);

it('安装被阻挡后保留可重试入口，发布源失败交给系统浏览器打开配置地址', () => {
  const execute = vi.fn(async () => undefined);
  const view = render(
    <OnlineUpdateDialog
      state={{ phase: 'ready', route: 'signed', error: '安装前有待处理内容。' }}
      execute={execute}
      onClose={vi.fn()}
    />,
  );
  fireEvent.click(view.getByRole('button', { name: '重启并安装' }));
  expect(execute).toHaveBeenCalledWith('install');
  const invoke = vi.fn(async () => undefined);
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  try {
    view.rerender(
      <OnlineUpdateDialog
        state={{
          phase: 'failed',
          errorCode: 'source-unavailable',
          releasePage: 'https://github.com/a/public/releases',
        }}
        execute={execute}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(view.getByRole('link', { name: '打开发布页' }));
    expect(invoke).toHaveBeenCalledWith('open_external', {
      url: 'https://github.com/a/public/releases',
    });
  } finally {
    vi.unstubAllGlobals();
  }
});

it('发布说明经真实 Markdown 组件产生语义节点，桌面链接阻止导航并交给外链命令', () => {
  const invoke = vi.fn(async () => undefined);
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  try {
    const view = render(
      <OnlineUpdateDialog
        state={{
          phase: 'available',
          candidate: {
            version: '0.0.9',
            notes:
              '版本 0.0.9\n\n## 安装包\n\n- **macOS**：使用 `SHA256SUMS.txt`\n\n[详情](https://github.com/fantasticit/topos/releases)',
          },
        }}
        execute={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const region = view.getByRole('region');
    expect(region.querySelector('h2')).not.toBeNull();
    expect(region.querySelector('ul > li')).not.toBeNull();
    expect(region.querySelector('li code')).not.toBeNull();
    const link = view.getByRole('link');
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    fireEvent(link, event);
    expect(event.defaultPrevented).toBe(true);
    expect(invoke).toHaveBeenCalledWith('open_external', {
      url: 'https://github.com/fantasticit/topos/releases',
    });
  } finally {
    vi.unstubAllGlobals();
  }
});

it('不让发布说明中的脚本、事件属性和危险链接进入可执行 DOM', () => {
  const view = render(
    <OnlineUpdateDialog
      state={{
        phase: 'available',
        candidate: {
          version: '0.0.9',
          notes:
            '<script>alert(1)</script>\n\n<img src="https://127.0.0.1/p.png" onerror="alert(1)">\n\n[危险](javascript:alert(1))',
        },
      }}
      execute={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  const region = view.getByRole('region');
  expect(region.querySelector('script, [onerror], a[href^="javascript:"]')).toBeNull();
});

it('更新说明的本机网页链接也走系统外链，不继承会话内预览', () => {
  const invoke = vi.fn(async () => undefined);
  const preview = vi.fn();
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  try {
    const view = render(
      <ExternalLinkProvider open={preview}>
        <OnlineUpdateDialog
          state={{
            phase: 'available',
            candidate: {
              version: '0.0.9',
              notes: '[详情](http://127.0.0.1:4801/releases)',
            },
          }}
          execute={vi.fn()}
          onClose={vi.fn()}
        />
      </ExternalLinkProvider>,
    );
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    fireEvent(view.getByRole('link'), event);
    expect(event.defaultPrevented).toBe(true);
    expect(preview).not.toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledWith('open_external', { url: 'http://127.0.0.1:4801/releases' });
  } finally {
    vi.unstubAllGlobals();
  }
});
