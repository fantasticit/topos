import { Empty, Skeleton } from 'antd';
import { useEffect, useRef, useState } from 'react';

import { bytesFromBase64 } from '../model/file-preview.js';
import styles from './pptx-preview.module.css';

type PreviewState = 'loading' | 'ready' | 'failed';
type PreviewInstance = { readonly destroy: () => void };

const PPTX_MEDIA_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

/** nslide 的样式随阅读器一起按需加载，不进入 Topos 的首屏 CSS。 */
async function loadPptxPreviewSdk() {
  await import('@cloud/slide-preview-sdk/style.css');
  return import('@cloud/slide-preview-sdk');
}

/** SDK 尚未提供主题参数；在实例建立前把 Topos 当前配色写入它公开使用的偏好键。 */
function syncSdkTheme(): void {
  try {
    const scheme = document.documentElement.dataset.scheme === 'dark' ? 'dark' : 'light';
    localStorage.setItem('nslide.theme', scheme);
  } catch {
    // 存储不可用时 SDK 自己回落为亮色，预览本身仍可使用。
  }
}

export function PptxPreview(props: {
  readonly name: string;
  readonly bytes: string;
  readonly mediaType: string;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<PreviewState>('loading');

  useEffect(() => {
    const container = mountRef.current;
    if (container === null) {
      return undefined;
    }
    const controller = new AbortController();
    const content = bytesFromBase64(props.bytes);
    const blob = new Blob([content.slice().buffer], {
      // 进入本组件时格式已经判定为 PPTX；旧产物可能仍带着 ZIP 容器类型，统一校正后交给 SDK。
      type: PPTX_MEDIA_TYPE,
    });
    const url = URL.createObjectURL(blob);
    let disposed = false;
    let failed = false;
    let instance: PreviewInstance | undefined;
    let released = false;
    const releaseUrl = () => {
      if (!released) {
        released = true;
        URL.revokeObjectURL(url);
      }
    };
    const destroyInstance = () => {
      const current = instance;
      instance = undefined;
      try {
        current?.destroy();
      } catch {
        // SDK 销毁抛错时仍需继续回收宿主创建的资源。
      }
    };
    const fail = () => {
      if (disposed || failed) {
        return;
      }
      failed = true;
      controller.abort();
      destroyInstance();
      releaseUrl();
      setState('failed');
    };

    setState('loading');
    syncSdkTheme();
    void loadPptxPreviewSdk()
      .then(({ createSlidePreview }) => {
        if (disposed) {
          return undefined;
        }
        return createSlidePreview({
          container,
          env: { editorUrl: url, signal: controller.signal },
          data: {
            callback: {
              onError: fail,
            },
          },
        });
      })
      .then((result) => {
        if (!result) {
          return;
        }
        const { api } = result;
        if (disposed || failed) {
          api.destroy();
          return;
        }
        instance = api;
        setState('ready');
      })
      .catch(fail);

    return () => {
      disposed = true;
      controller.abort();
      destroyInstance();
      releaseUrl();
    };
  }, [props.bytes, props.mediaType, props.name]);

  return (
    <section className={styles.preview} data-preview-pptx-state={state}>
      <div
        ref={mountRef}
        className={styles.mount}
        data-preview-pptx-mount="true"
        hidden={state === 'failed'}
      />
      {state === 'loading' ? (
        <div className={styles.loading} aria-live="polite">
          <Skeleton active paragraph={{ rows: 3 }} title={false} />
          <span>正在准备演示文稿预览…</span>
        </div>
      ) : null}
      {state === 'failed' ? (
        <div className={styles.failed}>
          <Empty
            description={
              <>
                <span>这份演示文稿未能显示，文件可能已损坏或含有暂不支持的内容。</span>
                <br />
                <span data-preview-next-step="true">请下载原文件，并使用演示文稿应用打开。</span>
              </>
            }
          />
        </div>
      ) : null}
    </section>
  );
}
