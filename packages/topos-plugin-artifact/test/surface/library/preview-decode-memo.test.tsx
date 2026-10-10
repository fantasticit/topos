/**
 * **预览里的文件内容解一次，不随每一帧重解。**
 *
 * 右侧预览栏与转录里展开的文件卡都挂在对话页上，而对话页随根组件每帧重渲。从前每一帧
 * 都把整份文件从 base64 解一遍（逐字节的 JS 循环），开着「差异」那一档还要重跑一次
 * 逐行差异（上限 400 万格）。取回来的那份内容在一次加载里整体替换、身份稳定，按它
 * 记住即可。判据数的是解码与差异的调用次数。
 */
import { act, cleanup, render } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ decode: 0, diff: 0 }));

vi.mock('@topos/ui/shared/file-preview/model/file-preview.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@topos/ui/shared/file-preview/model/file-preview.js')>();
  return {
    ...actual,
    bytesFromBase64: (value: string) => {
      calls.decode += 1;
      return actual.bytesFromBase64(value);
    },
  };
});

vi.mock('@topos/ui/shared/file-preview/model/text-diff.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@topos/ui/shared/file-preview/model/text-diff.js')>();
  return {
    ...actual,
    textDiff: (...args: Parameters<typeof actual.textDiff>) => {
      calls.diff += 1;
      return actual.textDiff(...args);
    },
  };
});

const { FilePreviewBody } = await import('@topos/ui/shared/file-preview/ui/FilePreviewBody.js');
const { DiffView } = await import('@topos/ui/shared/file-preview/ui/DiffView.js');

afterEach(() => {
  cleanup();
  calls.decode = 0;
  calls.diff = 0;
});

/** 子元素在父组件的渲染里现造——与真实调用点一样，否则 React 本来就会跳过它。 */
function underRerenderingParent(child: () => ReactNode): () => void {
  let bump = (): void => undefined;
  function Parent() {
    const [tick, setTick] = useState(0);
    bump = () => setTick((value) => value + 1);
    return <div data-tick={tick}>{child()}</div>;
  }
  render(<Parent />);
  return () => act(() => bump());
}

const TEXT = { mediaType: 'text/plain', bytes: btoa('const a = 1;\n'), name: 'a.ts' };

it('文本预览：父组件重渲时不重新解码', () => {
  const bump = underRerenderingParent(() => <FilePreviewBody item={TEXT} mode="text" />);
  expect(calls.decode).toBeGreaterThan(0);
  calls.decode = 0;
  bump();
  bump();
  expect(calls.decode).toBe(0);
});

it('差异：两段文本没变时不重算', () => {
  const bump = underRerenderingParent(() => (
    <DiffView before={'a\nb\n'} after={'a\nc\n'} textual />
  ));
  expect(calls.diff).toBe(1);
  bump();
  bump();
  expect(calls.diff).toBe(1);
});
