/**
 * 「本机浏览器」的状态行（初稿 S1、S2）：一句状态加「重新检测」。
 * 不可用时句首带叹号图标，图标形状与文字各自表达状态，颜色只是第三重。
 * 重新检测进行中：按钮内图标旋转并标 aria-busy；减少动态效果时只保留静态图标（`RefreshIcon`）。
 */
import { useState } from 'react';
import { Button } from 'antd';
import { CircleAlert, RefreshCw } from '@topos/ui/icons.js';
import { RefreshIcon } from '@topos/ui/shared/ui/RefreshIcon.js';
import { SettingsRow } from '@topos/ui/v6.js';
import { REDETECT, statusLineOf, type BrowserStatus } from './browser-status.js';

export function BrowserStatusRow(props: {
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
  return (
    <SettingsRow
      title={
        <span
          className="ba-status"
          role="status"
          data-browser-status={status.available ? 'available' : status.reason}
        >
          {status.available ? null : (
            <CircleAlert className="ba-status-glyph" size={16} aria-hidden="true" />
          )}
          <span>{statusLineOf(status)}</span>
        </span>
      }
    >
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
        {REDETECT}
      </Button>
    </SettingsRow>
  );
}
