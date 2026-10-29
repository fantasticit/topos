import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const createSlidePreview = vi.fn();

vi.mock('@cloud/slide-preview-sdk', () => ({ createSlidePreview }));

const { PptxPreview } = await import('@topos/ui/shared/file-preview/ui/PptxPreview.js');

describe('PPTX 预览生命周期', () => {
  const destroy = vi.fn();
  const revokeObjectURL = vi.fn();

  beforeEach(() => {
    createSlidePreview.mockReset();
    destroy.mockReset();
    revokeObjectURL.mockReset();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: vi.fn(() => 'blob:pptx-preview'),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: revokeObjectURL,
    });
    localStorage.clear();
    delete document.documentElement.dataset.scheme;
  });

  afterEach(cleanup);

  it('就绪后显示阅读器，卸载时销毁实例并撤销临时地址', async () => {
    document.documentElement.dataset.scheme = 'dark';
    createSlidePreview.mockImplementation(async (options) => {
      expect(localStorage.getItem('nslide.theme')).toBe('dark');
      options.data?.callback?.onReady?.({ slideCount: 3 });
      return { root: {}, api: { destroy } };
    });

    const view = render(
      <PptxPreview name="deck.pptx" bytes={btoa('pptx')} mediaType="application/zip" />,
    );

    await waitFor(() => {
      expect(view.container.querySelector('[data-preview-pptx-state="ready"]')).not.toBeNull();
    });
    expect(createSlidePreview).toHaveBeenCalledOnce();
    expect((vi.mocked(URL.createObjectURL).mock.calls[0]?.[0] as Blob).type).toBe(
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    );
    view.unmount();
    expect(destroy).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:pptx-preview');
  });

  it('SDK 通知就绪后仍等待导入调用收尾，避免过早露出进度遮罩', async () => {
    let resolveImport:
      ((value: { root: object; api: { destroy: () => void } }) => void) | undefined;
    createSlidePreview.mockImplementation((options) => {
      options.data?.callback?.onReady?.({ slideCount: 3 });
      return new Promise((resolve) => {
        resolveImport = resolve;
      });
    });
    const view = render(
      <PptxPreview name="deck.pptx" bytes={btoa('pptx')} mediaType="application/zip" />,
    );
    await waitFor(() => expect(createSlidePreview).toHaveBeenCalledOnce());
    expect(view.container.querySelector('[data-preview-pptx-state="loading"]')).not.toBeNull();
    resolveImport?.({ root: {}, api: { destroy } });
    await waitFor(() => {
      expect(view.container.querySelector('[data-preview-pptx-state="ready"]')).not.toBeNull();
    });
  });

  it('导入失败时给出可行动的降级结构，不遗留临时地址', async () => {
    createSlidePreview.mockRejectedValue(new Error('broken package'));
    const view = render(
      <PptxPreview
        name="broken.pptx"
        bytes={btoa('broken')}
        mediaType="application/vnd.openxmlformats-officedocument.presentationml.presentation"
      />,
    );

    await waitFor(() => {
      expect(view.container.querySelector('[data-preview-pptx-state="failed"]')).not.toBeNull();
    });
    expect(view.container.querySelector('[data-preview-next-step="true"]')).not.toBeNull();
    view.unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:pptx-preview');
  });

  it('SDK 错误回调后即使导入调用返回实例也保持失败并清理资源', async () => {
    createSlidePreview.mockImplementation(async (options) => {
      options.data?.callback?.onError?.(new Error('broken package'));
      return { root: {}, api: { destroy } };
    });
    const view = render(
      <PptxPreview name="broken.pptx" bytes={btoa('broken')} mediaType="application/zip" />,
    );

    await waitFor(() => {
      expect(view.container.querySelector('[data-preview-pptx-state="failed"]')).not.toBeNull();
      expect(destroy).toHaveBeenCalledOnce();
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:pptx-preview');
    });
  });

  it('已就绪实例销毁抛错时仍撤销临时地址并显示失败', async () => {
    let onError: ((error: Error) => void) | undefined;
    createSlidePreview.mockImplementation(async (options) => {
      onError = options.data?.callback?.onError;
      return {
        root: {},
        api: {
          destroy: () => {
            throw new Error('destroy failed');
          },
        },
      };
    });
    const view = render(
      <PptxPreview name="broken.pptx" bytes={btoa('broken')} mediaType="application/zip" />,
    );
    await waitFor(() => {
      expect(view.container.querySelector('[data-preview-pptx-state="ready"]')).not.toBeNull();
    });

    act(() => onError?.(new Error('render failed')));
    expect(view.container.querySelector('[data-preview-pptx-state="failed"]')).not.toBeNull();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:pptx-preview');
  });

  it('替换文件时取消旧导入，销毁迟到实例并分别回收临时地址', async () => {
    let resolveOld: ((value: { root: object; api: { destroy: () => void } }) => void) | undefined;
    const destroyOld = vi.fn();
    const destroyNew = vi.fn();
    vi.mocked(URL.createObjectURL)
      .mockReturnValueOnce('blob:old-pptx')
      .mockReturnValueOnce('blob:new-pptx');
    createSlidePreview
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOld = resolve;
          }),
      )
      .mockResolvedValueOnce({ root: {}, api: { destroy: destroyNew } });

    const view = render(
      <PptxPreview name="first.pptx" bytes={btoa('first')} mediaType="application/zip" />,
    );
    await waitFor(() => expect(createSlidePreview).toHaveBeenCalledOnce());
    const firstSignal = createSlidePreview.mock.calls[0]?.[0].env.signal as AbortSignal;
    view.rerender(
      <PptxPreview name="second.pptx" bytes={btoa('second')} mediaType="application/zip" />,
    );
    await waitFor(() => {
      expect(createSlidePreview).toHaveBeenCalledTimes(2);
      expect(view.container.querySelector('[data-preview-pptx-state="ready"]')).not.toBeNull();
    });
    expect(firstSignal.aborted).toBe(true);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:old-pptx');

    resolveOld?.({ root: {}, api: { destroy: destroyOld } });
    await waitFor(() => expect(destroyOld).toHaveBeenCalledOnce());
    expect(view.container.querySelector('[data-preview-pptx-state="ready"]')).not.toBeNull();
    view.unmount();
    expect(destroyNew).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:new-pptx');
  });
});
