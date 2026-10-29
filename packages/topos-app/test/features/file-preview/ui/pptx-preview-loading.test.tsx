import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const sdk = vi.hoisted(() => {
  let releaseStyle: () => void = () => undefined;
  const styleGate = new Promise<void>((resolve) => {
    releaseStyle = resolve;
  });
  return { styleGate, releaseStyle: () => releaseStyle(), createSlidePreview: vi.fn() };
});

vi.mock('@cloud/slide-preview-sdk/style.css', async () => {
  await sdk.styleGate;
  return {};
});
vi.mock('@cloud/slide-preview-sdk', () => ({ createSlidePreview: sdk.createSlidePreview }));

const { PptxPreview } = await import('@topos/ui/shared/file-preview/ui/PptxPreview.js');

afterEach(cleanup);

it('SDK 动态加载结束前替换文件时不再调用已取消的旧预览', async () => {
  const revokeObjectURL = vi.fn();
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: vi.fn().mockReturnValueOnce('blob:old-pptx').mockReturnValueOnce('blob:new-pptx'),
  });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
  const destroy = vi.fn();
  sdk.createSlidePreview.mockResolvedValue({ root: {}, api: { destroy } });

  const view = render(
    <PptxPreview name="first.pptx" bytes={btoa('first')} mediaType="application/zip" />,
  );
  view.rerender(
    <PptxPreview name="second.pptx" bytes={btoa('second')} mediaType="application/zip" />,
  );
  sdk.releaseStyle();

  await waitFor(() => {
    expect(view.container.querySelector('[data-preview-pptx-state="ready"]')).not.toBeNull();
  });
  expect(sdk.createSlidePreview).toHaveBeenCalledOnce();
  expect(sdk.createSlidePreview.mock.calls[0]?.[0].env.editorUrl).toBe('blob:new-pptx');
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:old-pptx');
  view.unmount();
  expect(destroy).toHaveBeenCalledOnce();
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:new-pptx');
});
