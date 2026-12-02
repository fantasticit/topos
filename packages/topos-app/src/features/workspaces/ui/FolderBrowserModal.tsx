import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
/**
 * **没有原生目录选择器时，用它把一条绝对路径点出来。**
 *
 * 一次只做一件事：列出当前目录下的子目录、能进下一级、能回上一级、能确认当前这一级。
 * 不列文件（宿主那一侧根本不回），也不新建目录——那是另一件事，混进来会让「选择」
 * 这个动作变成两个。
 *
 * **「没有子目录」与「读不出来」画成两样东西**：读不出来时摆的是宿主那句三段式，
 * 不是空态——一片正常的空白会让一次权限失败看起来像"这个目录确实是空的"。
 * 截断与隐藏目录同理：少列了几行就说出口（`control/rules/user-facing-copy.md`）。
 */
import { Button } from '@topos/ui/controls.js';
import { ChevronUp as CaretUp, Folder, X } from '@topos/ui/icons.js';

import { cx } from '@/shared/lib/cx.js';
import { AppModal } from '@/shared/ui/AppOverlay.js';

import type { FolderBrowserPort } from '../application/use-folder-browser.js';
import styles from './folder-browser.module.css';

export function FolderBrowserModal(props: { readonly browser: FolderBrowserPort }) {
  const { browser } = props;
  const { listing, status } = browser;
  const settled = status === 'ready';
  return (
    <AppModal
      open={browser.open}
      footer={
        <div className={styles.actions}>
          <Button data-folder-cancel="true" onClick={browser.onCancel}>
            取消
          </Button>
          <Button
            type="primary"
            data-folder-confirm="true"
            disabled={!settled || listing.path === ''}
            onClick={browser.onConfirm}
          >
            选择当前目录
          </Button>
        </div>
      }
      closable={false}
      width={560}
      centered
      destroyOnHidden
      onCancel={browser.onCancel}
    >
      <div data-folder-browser="true" className={styles.box}>
        <header className={styles.head}>
          <strong>选择目录</strong>
          <Button type="text" aria-label="关闭" icon={<X size={16} />} onClick={browser.onCancel} />
        </header>
        <p className={styles.hint}>
          逐级进入目标目录后，点击「选择当前目录」即可使用它的完整路径。
        </p>
        <div className={styles.bar}>
          <Button
            data-folder-up="true"
            aria-label="上一级"
            icon={<CaretUp size={14} />}
            disabled={listing.parent === null}
            onClick={browser.onUp}
          >
            上一级
          </Button>
          <span className={styles.here} data-folder-path={listing.path} title={listing.path}>
            {listing.path === '' ? '正在确定起始目录……' : listing.path}
          </span>
        </div>
        <div className={styles.list}>
          <FolderRows browser={browser} />
        </div>
        <Footnotes browser={browser} />
      </div>
    </AppModal>
  );
}

/**
 * 目录行。
 *
 * **还在读、或者读不出来时不画空态**：那两档下的空白不代表"这里没有子目录"，
 * 而空态说的恰恰是那句话。
 */
function FolderRows(props: { readonly browser: FolderBrowserPort }) {
  const { browser } = props;
  if (browser.status === 'failed') {
    return (
      <div className={cx(styles.notice, styles.error)} role="alert" data-folder-notice="failed">
        {browser.failure}
        {browser.onRetry === undefined ? null : (
          <Button size="small" onClick={browser.onRetry}>
            重试
          </Button>
        )}
      </div>
    );
  }
  if (browser.status === 'loading' && browser.listing.directories.length === 0) {
    return (
      <div data-folder-notice="loading">
        <WaitSkeleton className={styles.notice} label="正在读取目录" />
      </div>
    );
  }
  if (browser.listing.directories.length === 0) {
    return (
      <p className={styles.notice} data-folder-notice="empty">
        该目录下没有子目录。可直接选择当前目录，或返回上一级另选。
      </p>
    );
  }
  return (
    <>
      {browser.listing.directories.map((row) => (
        <Button
          key={row.path}
          type="text"
          block
          htmlType="button"
          className={styles.row ?? ''}
          data-folder-entry={row.path}
          icon={
            <span className={styles.icon} aria-hidden="true">
              <Folder size={14} />
            </span>
          }
          onClick={() => {
            browser.onEnter(row.path);
          }}
        >
          <span>{row.name}</span>
        </Button>
      ))}
    </>
  );
}

/**
 * 少列了什么，就在这里说出来。
 *
 * 两句**可以并排出现**（截断与隐藏是同一份清单上的两件独立事实），因此各自的下一步
 * 不同：一条是缩小范围再找，一条是改用手输完整路径。
 */
function Footnotes(props: { readonly browser: FolderBrowserPort }) {
  const { listing, status } = props.browser;
  if (status !== 'ready') {
    return null;
  }
  return (
    <>
      {listing.truncated ? (
        <p className={styles.hint} data-folder-notice="truncated">
          该目录下的子目录较多，此处仅列出其中一部分。如未找到目标目录，请先进入范围更小的上级目录，或在输入框中直接填写完整路径。
        </p>
      ) : null}
      {listing.hidden > 0 ? (
        <p className={styles.hint} data-folder-notice="hidden">
          另有 {listing.hidden}{' '}
          个以点号开头的隐藏目录未列于此。如需使用其中的目录，请在输入框中直接填写完整路径。
        </p>
      ) : null}
    </>
  );
}
