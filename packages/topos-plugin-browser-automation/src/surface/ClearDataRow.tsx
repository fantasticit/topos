/**
 * 「浏览数据」这一行（本 change 初稿 v1 的 S7）：说明在左，「清除浏览数据」在右。
 *
 * - 点击先出居中的确认对话框；取消、Esc 与点遮罩都只是关掉它，什么都不发生。
 * - 确认后才调后端。在途时按钮标为忙且不可用（保留焦点，不用原生禁用——那会把焦点丢到页面
 *   开头），文字换成进行中的那一句并带转圈；减少动态效果时不转（见 `surface.css`）。
 * - 成功：按钮下方一句完成提示，只存在组件状态里，离开本页就没有了。
 * - 失败：交给页面在顶部显示；按钮恢复，可以重试。下一次清除开始时两种提示都收起。
 * - 对话框关闭后焦点还给这枚按钮。
 */
import { useRef, useState } from 'react';
import { Button } from 'antd';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { LoaderCircle } from '@topos/ui/icons.js';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';
import { SettingsRow } from '@topos/ui/v6.js';
import { SETTINGS_CLEAR, type BrowserClearResult } from '../settings-methods.js';
import {
  CLEAR_CONFIRM_BODY,
  CLEAR_CONFIRM_TITLE,
  CLEAR_DATA,
  CLEARED,
  CLEARING,
  DATA_HINT,
  DATA_TITLE,
} from './browser-status.js';

type Progress = 'idle' | 'clearing' | 'cleared';

export function ClearDataRow(props: {
  readonly client: PluginSurfaceClient;
  /** 清除失败与否；新一次清除开始时报 false。 */
  readonly onFailed: (failed: boolean) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [progress, setProgress] = useState<Progress>('idle');
  const trigger = useRef<HTMLButtonElement>(null);
  const clearing = progress === 'clearing';

  const clear = () => {
    setConfirming(false);
    setProgress('clearing');
    props.onFailed(false);
    // 后端只答成与不成；调用本身失败同样算没清除。
    props.client
      .callControl(SETTINGS_CLEAR)
      .then(
        (answer) => (answer as BrowserClearResult).cleared === true,
        () => false,
      )
      .then((cleared) => {
        setProgress(cleared ? 'cleared' : 'idle');
        props.onFailed(!cleared);
      });
  };

  return (
    <SettingsRow title={DATA_TITLE} description={DATA_HINT}>
      <div className="ba-clear ba-below">
        <Button
          ref={trigger}
          data-browser-wipe
          aria-busy={clearing}
          aria-disabled={clearing}
          loading={
            clearing && {
              icon: <LoaderCircle className="ba-spin" size={14} aria-hidden="true" />,
            }
          }
          onClick={() => setConfirming(true)}
        >
          {clearing ? CLEARING : CLEAR_DATA}
        </Button>
        {progress === 'cleared' ? (
          <p className="ba-clear-note" role="status" data-browser-wiped>
            {CLEARED}
          </p>
        ) : null}
      </div>
      <AppModal
        open={confirming}
        title={CLEAR_CONFIRM_TITLE}
        width={480}
        closable={false}
        destroyOnHidden
        okText={CLEAR_DATA}
        okButtonProps={{
          danger: true,
          className: 'ba-danger-confirm',
          'data-browser-wipe-confirm': '',
        }}
        // `data-initial-focus` 是平台对话框认的标记：打开后焦点落在它上面。
        cancelButtonProps={{ 'data-initial-focus': '', 'data-browser-wipe-cancel': '' }}
        onOk={clear}
        onCancel={() => setConfirming(false)}
        // 对话框收完才还焦点：还没收完时它会把焦点拉回自己打开前的位置。
        afterOpenChange={(open) => {
          if (!open) {
            trigger.current?.focus();
          }
        }}
      >
        {CLEAR_CONFIRM_BODY}
      </AppModal>
    </SettingsRow>
  );
}
