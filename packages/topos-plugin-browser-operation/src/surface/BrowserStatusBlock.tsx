/**
 * 「本机浏览器」状态块（初稿 v1 面板 A–D）：图标形状（勾 / 叹号）与标题文字各自表达状态，
 * 颜色只是第三重。四种状态都给「重新检测」：可用时用于取版本或换装浏览器后刷新。
 * 重新检测进行中：按钮内图标旋转 + aria-busy；减少动态效果时只保留静态图标（`RefreshIcon`）。
 */
import { useState } from 'react';
import { Button } from 'antd';
import { CircleAlert, CircleCheck, RefreshCw } from '@topos/ui/icons.js';
import { RefreshIcon } from '@topos/ui/shared/ui/RefreshIcon.js';
import { statusTitleOf, UNAVAILABLE_WHY, type BrowserStatus } from './browser-status.js';

export function BrowserStatusBlock(props: {
  readonly status: BrowserStatus;
  readonly onRedetect: () => Promise<void>;
}) {
  const { status } = props;
  const [checking, setChecking] = useState(false);
  const redetect = () => {
    if (checking) {
      return;
    }
    setChecking(true);
    void props.onRedetect().finally(() => setChecking(false));
  };
  const Glyph = status.available ? CircleCheck : CircleAlert;
  return (
    <div
      className="q4-browser-status"
      data-browser-status={status.available ? 'available' : status.reason}
    >
      <Glyph
        className={status.available ? 'q4-browser-glyph-ok' : 'q4-browser-glyph-warn'}
        size={20}
        aria-hidden="true"
      />
      <div className="q4-browser-status-body">
        <p className="q4-browser-what">{statusTitleOf(status)}</p>
        {status.available ? (
          <p className="q4-browser-why q4-browser-location">{status.executable}</p>
        ) : (
          <p className="q4-browser-why">{UNAVAILABLE_WHY[status.reason]}</p>
        )}
        <div className="q4-browser-actions">
          <Button
            data-browser-redetect
            aria-busy={checking}
            aria-disabled={checking}
            icon={
              <RefreshIcon waiting={checking}>
                <RefreshCw size={14} />
              </RefreshIcon>
            }
            onClick={redetect}
          >
            重新检测
          </Button>
          {!status.available && status.reason === 'not-found' ? (
            <span className="q4-browser-note">安装完成后无需重启应用。</span>
          ) : null}
        </div>
      </div>
    </div>
  );
}
