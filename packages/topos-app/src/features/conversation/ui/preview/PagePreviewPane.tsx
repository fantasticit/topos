import { useWaitIndicator } from '@topos/ui/shared/ui/use-wait-indicator.js';
import { Button, Input } from '@topos/ui/controls.js';
import {
  RotateCw as ArrowClockwise,
  ArrowLeft,
  ArrowRight,
  ExternalLink as ArrowSquareOut,
  Globe as GlobeSimple,
  TriangleAlert as Warning,
} from '@topos/ui/icons.js';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import type { BrowserAddressError } from '@/features/conversation/model/browser-navigation.js';
import { desktopOpenerOf, openExternalLink } from '@/platform/desktop/open-link.js';

import styles from './page-preview.module.css';

export const PAGE_PREVIEW_TIMEOUT_MS = 5_000;

const SANDBOX = 'allow-scripts allow-same-origin allow-forms';

const ADDRESS_ERRORS: Record<BrowserAddressError, string> = {
  empty: '请输入网页地址。',
  invalid: '地址格式无法识别，请检查后重试。',
  unsupported: '此处只支持 HTTP 或 HTTPS 地址。',
};

export function PagePreviewPane(props: {
  readonly url: string | null;
  readonly address: string;
  readonly revision: number;
  readonly canBack: boolean;
  readonly canForward: boolean;
  readonly error: BrowserAddressError | null;
  readonly setAddress: (value: string) => void;
  readonly submit: () => void;
  readonly back: () => void;
  readonly forward: () => void;
  readonly reload: () => void;
  readonly onOpenExternally?: ((url: string) => void) | undefined;
  readonly timeoutMs?: number | undefined;
}) {
  const { url, revision } = props;
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'failed'>(
    url === null ? 'idle' : 'loading',
  );
  const showWaiting = useWaitIndicator(state === 'loading', undefined, 0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    clearTimeout(timer.current);
    if (url === null) {
      setState('idle');
      return;
    }
    setState('loading');
    timer.current = setTimeout(() => {
      setState((current) => (current === 'loading' ? 'failed' : current));
    }, props.timeoutMs ?? PAGE_PREVIEW_TIMEOUT_MS);
    return () => clearTimeout(timer.current);
  }, [url, revision, props.timeoutMs]);

  const externalOpener =
    props.onOpenExternally ??
    (desktopOpenerOf(window) === undefined
      ? undefined
      : (target: string) => void openExternalLink(window, target));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    props.submit();
  };

  return (
    <section className={styles.pane} data-page-preview="true" data-page-state={state}>
      <form className={styles.toolbar} onSubmit={submit}>
        <div className={styles.navigation}>
          <Button
            type="text"
            aria-label="后退"
            icon={<ArrowLeft size={16} />}
            disabled={!props.canBack}
            onClick={props.back}
          />
          <Button
            type="text"
            aria-label="前进"
            icon={<ArrowRight size={16} />}
            disabled={!props.canForward}
            onClick={props.forward}
          />
          <Button
            type="text"
            aria-label="重新加载网页"
            icon={<ArrowClockwise size={16} />}
            disabled={url === null}
            onClick={props.reload}
          />
        </div>
        <Input
          className={styles.address}
          aria-label="网页地址"
          value={props.address}
          {...(props.error === null ? {} : { status: 'error' as const })}
          prefix={<GlobeSimple size={16} aria-hidden />}
          placeholder="输入网页地址，例如 localhost:5173"
          onChange={(event) => props.setAddress(event.target.value)}
        />
        <Button htmlType="submit" type="primary">
          打开
        </Button>
        {externalOpener === undefined || url === null ? null : (
          <Button
            type="text"
            aria-label="在系统浏览器中打开"
            title="在系统浏览器中打开"
            icon={<ArrowSquareOut size={16} />}
            onClick={() => externalOpener(url)}
          />
        )}
      </form>
      {props.error === null ? null : (
        <p className={styles.addressError} role="alert">
          {ADDRESS_ERRORS[props.error]}
        </p>
      )}
      <div className={styles.body}>
        {url === null ? (
          <div className={styles.empty} data-browser-empty="true">
            <GlobeSimple size={30} aria-hidden />
            <strong>在侧边栏中打开网页</strong>
            <p>输入 HTTP 或 HTTPS 地址。本机开发服务可直接输入 localhost 和端口。</p>
          </div>
        ) : (
          <iframe
            key={`${url}#${revision}`}
            className={styles.frame}
            title="网页预览"
            sandbox={SANDBOX}
            src={url}
            onLoad={() => setState('ready')}
          />
        )}
        {state === 'loading' && showWaiting ? (
          <div className={styles.state} data-page-loading="true" role="status">
            <div className={styles.progress} />
            <p>正在打开这个网页。</p>
          </div>
        ) : null}
        {state === 'failed' ? (
          <div className={styles.state} data-page-failed="true">
            <span className={styles.mark}>
              <Warning size={16} aria-hidden />
            </span>
            <strong>这个网页没有加载出来</strong>
            <p>网页可能响应较慢，也可能不允许嵌入。可以重新加载，或在系统浏览器中打开。</p>
            <div className={styles.row}>
              <Button size="small" type="primary" onClick={props.reload}>
                重新加载
              </Button>
              {externalOpener === undefined || url === null ? null : (
                <Button size="small" onClick={() => externalOpener(url)}>
                  在系统浏览器打开
                </Button>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
