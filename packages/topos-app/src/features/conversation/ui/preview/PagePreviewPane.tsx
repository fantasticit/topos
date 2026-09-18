/**
 * **预览区里的那一格网页**（`topos-preview-open-url` D4/D6/D8）。
 *
 * 技能干完活会自己开网页，宿主把那次打开接管下来，地址送到这里由 `iframe` 画出来。
 *
 * ## 本端对这个网页知道的只有两件事
 *
 * 地址，以及它加载出来了没有。别的一概不知道——应用自己的源与 `http://127.0.0.1:*`
 * 不同源，跨源 `iframe` 的 `contentDocument` 读不到，`document.title` 自然也读不到。
 * 因此这一格**一个字都不替那个网页说**：头部不摆页面标题、加载时不画模拟它版式的骨架、
 * 出错时不断言它那边发生了什么。初稿 v0.1 三处都犯过这个错，被评审点掉（design D8）。
 *
 * ## 失败是超时判出来的，会有假阴性
 *
 * 跨源 `iframe` 的 `onerror` 在多数情况下不触发（同源策略不让本端知道那边出了什么事），
 * 因此"没加载出来"只能靠超时。页面很慢时会被说成打不开——这条口子如实记在 design 里，
 * 文案也据此写：说的是"没有加载出来"，不是"那个服务停了"。
 */
import { Button } from 'antd';
import { ArrowClockwise, ArrowSquareOut, Warning, X } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';

import { desktopOpenerOf, openExternalLink } from '@/platform/desktop/open-link.js';

import styles from './page-preview.module.css';

/**
 * 多久没加载出来就算失败。
 *
 * 本机服务通常毫秒级返回，五秒是"慢到该给个说法"的量级。**它不是安全边界**，
 * 只是一个说法的触发点：超时之后网页仍在加载，加载完照样会把这一档盖掉。
 */
export const PAGE_PREVIEW_TIMEOUT_MS = 5_000;

/**
 * `sandbox` 三项。
 *
 * **允许脚本**：在线编辑器没有脚本等于废的，页面多半白屏或只剩静态骨架，用户还是得去
 * 系统浏览器，这件事就只解决了一半（用户裁决，design D6）。
 *
 * **不许的三样**——顶层跳转、开新窗口、下载——都会把内容甩出这一格，
 * 而这一格存在的理由就是别把用户甩出去。它们不在这份名单上即不生效。
 */
const SANDBOX = 'allow-scripts allow-same-origin allow-forms';

/** 主机与端口那一段；地址本身已经由 `isLocalPageUrl` 判过，这里只负责拆开显示。 */
function partsOf(url: string): { host: string; path: string } {
  try {
    const parsed = new URL(url);
    return { host: parsed.host, path: `${parsed.pathname}${parsed.search}` };
  } catch {
    return { host: url, path: '' };
  }
}

export function PagePreviewPane(props: {
  readonly url: string;
  /** 这是第几次打开。**换了就重新加载**——同一个地址被打开两次是常事。 */
  readonly opened: number;
  readonly onClose: () => void;
  /**
   * 交给系统浏览器。**不给就自己去问平台**（下面那个 `externalOpener`）。
   *
   * 这一格存在是为了让用例把它换掉——浏览器里跑的用例摸不到桌面壳那条命令。
   */
  readonly onOpenExternally?: ((url: string) => void) | undefined;
  readonly timeoutMs?: number | undefined;
}) {
  const { url, opened } = props;
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /*
   * **换了地址、换了一次打开、或者用户点了重新加载，都回到加载态。**
   * 三者共用一个 effect：它们要做的事一模一样，分开写迟早漏掉其中一个。
   */
  useEffect(() => {
    setState('loading');
    const wait = props.timeoutMs ?? PAGE_PREVIEW_TIMEOUT_MS;
    timer.current = setTimeout(() => {
      setState((current) => (current === 'loading' ? 'failed' : current));
    }, wait);
    return () => {
      clearTimeout(timer.current);
    };
  }, [url, opened, attempt, props.timeoutMs]);
  /**
   * 还有没有"交给系统浏览器"这条路。
   *
   * **拿不到就不摆那个按钮**（`ux-design-principles` §5.4：摆一个点了没反应的按钮比
   * 不摆更糟）。判断必须是同步的，与 `ComposerAnswer` 那一处同一个做法：
   * `desktopOpenerOf` 只看壳有没有把 `invoke` 挂上来，不发起调用。
   */
  const externalOpener =
    props.onOpenExternally ??
    (desktopOpenerOf(window) === undefined
      ? undefined
      : (target: string) => void openExternalLink(window, target));
  const parts = partsOf(url);
  return (
    <aside className={styles.pane} data-page-preview="true" data-page-state={state}>
      <header className={styles.head}>
        <div className={styles.identity}>
          <strong className={styles.host} title={url}>
            {parts.host}
          </strong>
          <span className={styles.meta}>
            <span className={styles.local}>本机网页</span>
            {parts.path === '' ? null : <span className={styles.path}>{parts.path}</span>}
          </span>
        </div>
        <div className={styles.actions}>
          <Button
            type="text"
            size="small"
            aria-label="重新加载网页"
            title="重新加载"
            icon={<ArrowClockwise size={15} />}
            onClick={() => setAttempt((value) => value + 1)}
          />
          {externalOpener === undefined ? null : (
            <Button
              type="text"
              size="small"
              aria-label="在系统浏览器中打开"
              title="在系统浏览器中打开"
              icon={<ArrowSquareOut size={15} />}
              onClick={() => externalOpener(url)}
            />
          )}
          <Button
            type="text"
            size="small"
            aria-label="关闭网页预览"
            data-close-page-preview="true"
            icon={<X size={16} />}
            onClick={props.onClose}
          />
        </div>
      </header>
      <div className={styles.body}>
        {/*
         * **`key` 带上这三样**：换地址、换一次打开、点重新加载，都要真的重新取一次。
         * 只改 `src` 的话，同一个地址第二次打开时浏览器可能原样留着上一次的文档。
         */}
        <iframe
          key={`${url}#${opened}#${attempt}`}
          className={styles.frame}
          title="网页预览"
          sandbox={SANDBOX}
          src={url}
          onLoad={() => setState('ready')}
        />
        {state === 'loading' ? (
          <div className={styles.state} data-page-loading="true">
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
            <p>
              它在预期时间内没有响应。可以重新加载试一次；如果仍然打不开，在系统浏览器里打开它，那边会给出网页自己的说明。
            </p>
            <div className={styles.row}>
              <Button size="small" type="primary" onClick={() => setAttempt((v) => v + 1)}>
                重新加载
              </Button>
              {externalOpener === undefined ? null : (
                <Button size="small" onClick={() => externalOpener(url)}>
                  在系统浏览器打开
                </Button>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </aside>
  );
}
