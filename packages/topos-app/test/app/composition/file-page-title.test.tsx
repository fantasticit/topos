/**
 * 平台文案指路到「文件列表那一页」时，页面名取自插件清单声明的标题，平台源码不写死。
 *
 * 判据：装了（来源声明的页面在目录里且在运行）→ 文案里出现清单给的标题；没装 / 页面不在
 * 目录里 → 整句降级，标题不出现、对应入口不摆。示例标题是夹具造的哨兵串，不是任何真实插件的名字。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { fileSourcePageTitleOf } from '@/app/composition/use-conversation-files.js';
import { pluginCatalogRowsOf } from '@/features/capabilities/data/index.js';
import { failureTextOf } from '@/features/conversation/ui/transcript/inline-file-state.js';
import { ProcessCard } from '@/features/conversation/ui/transcript/ProcessCard.js';
import { FilePageTitleProvider } from '@/shared/ui/FilePageTitleProvider.js';
import { FileTruncationNotice } from '@/shared/ui/FileTruncationNotice.js';

afterEach(cleanup);

const SENTINEL = '哨兵页标题-7f3a';
/** 平台从前写死的泛称：没有页面时它同样不该出现，否则等于换了个名字继续硬写。 */
const GENERIC_PAGE_NOUN = '文件页';

function catalogOf(options: { state?: string; withSurface?: boolean; withSource?: boolean }) {
  const { state = 'active', withSurface = true, withSource = true } = options;
  return pluginCatalogRowsOf([
    {
      id: '@fixture/files',
      version: '1.0.0',
      digest: 'sha256:fixture',
      source: 'bundled',
      state,
      capability: { title: 'f', description: 'f', icon: null },
      controls: ['files.list', 'files.read'],
      surfaces: withSurface
        ? [
            {
              id: 'files-page',
              title: SENTINEL,
              icon: 'books',
              slot: 'route',
              layout: 'page',
              lifecycle: 'runtime',
            },
          ]
        : [],
      fileSources: withSource
        ? [
            {
              id: 'files',
              title: '文件',
              list: 'files.list',
              read: 'files.read',
              surface: 'files-page',
            },
          ]
        : [],
    },
  ]);
}

describe('页面标题取自清单', () => {
  it('装了且页面在运行：取该页面声明的标题', () => {
    expect(fileSourcePageTitleOf(catalogOf({}))).toBe(SENTINEL);
  });

  it('未装、停用、没有来源或页面不在目录里：没有标题', () => {
    expect(fileSourcePageTitleOf([])).toBeUndefined();
    expect(fileSourcePageTitleOf(catalogOf({ state: 'disabled' }))).toBeUndefined();
    expect(fileSourcePageTitleOf(catalogOf({ withSource: false }))).toBeUndefined();
    expect(fileSourcePageTitleOf(catalogOf({ withSurface: false }))).toBeUndefined();
  });
});

describe('文案按有无标题降级', () => {
  const row = {
    id: 'c1',
    kind: 'tool' as const,
    callId: 'c1',
    seq: 1,
    frozen: false,
    name: 'Write',
    preview: '内容',
    locator: 'sha256:9f2b',
  };

  it('失败提示：有标题时指路，无标题时不含它', () => {
    expect(failureTextOf(undefined, SENTINEL)).toContain(SENTINEL);
    expect(failureTextOf(undefined)).not.toContain(SENTINEL);
    expect(failureTextOf(undefined)).not.toContain(GENERIC_PAGE_NOUN);
    expect(failureTextOf(undefined).length).toBeGreaterThan(0);
  });

  it('截断提示：有标题时指路，无标题时不含它', () => {
    const notice = (title: string | undefined) => (
      <FilePageTitleProvider title={title}>
        <FileTruncationNotice shown={10} omitted={5} surface="transcript" />
      </FilePageTitleProvider>
    );
    const withTitle = render(notice(SENTINEL));
    expect(withTitle.container.textContent).toContain(SENTINEL);
    withTitle.unmount();
    const without = render(notice(undefined));
    expect(without.container.textContent).not.toContain(SENTINEL);
    expect(without.container.textContent).not.toContain(GENERIC_PAGE_NOUN);
    expect(without.container.querySelector('[data-file-truncated]')).not.toBeNull();
  });

  it('过程卡片的打开入口：只有页面存在才摆', () => {
    const card = (title: string | undefined) => (
      <FilePageTitleProvider title={title}>
        <ProcessCard row={row as never} onOpenLibrary={() => undefined} />
      </FilePageTitleProvider>
    );
    const installed = render(card(SENTINEL));
    expect(installed.container.querySelector('[data-open-library]')?.textContent).toContain(
      SENTINEL,
    );
    installed.unmount();
    const absent = render(card(undefined));
    expect(absent.container.querySelector('[data-open-library]')).toBeNull();
  });
});
