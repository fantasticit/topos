/**
 * 撤销授权的确认（B-S2，破坏性确认）：打开时焦点在「取消」，Esc 等同取消；确认后由调用方撤销并
 * 重新检测，这一行回到「需要程序授权」。
 */
import { Button } from '@topos/ui/controls.js';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';

import { ENGINE_ACTION_LABELS } from '../model/engine-view.js';

export function RevokeDialog(props: {
  // 必传、可为空：为空即弹窗关闭，调用方不能漏传。
  readonly name: string | undefined;
  readonly busy: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}) {
  return (
    <AppModal
      open={props.name !== undefined}
      title={props.name === undefined ? undefined : `撤销 ${props.name} 的授权？`}
      onCancel={() => {
        if (!props.busy) {
          props.onCancel();
        }
      }}
      destroyOnHidden
      footer={
        <>
          <Button
            data-local-engine-revoke="cancel"
            autoFocus
            disabled={props.busy}
            onClick={props.onCancel}
          >
            取消
          </Button>
          <Button
            danger
            data-local-engine-revoke="confirm"
            loading={props.busy}
            aria-busy={props.busy}
            onClick={props.onConfirm}
          >
            {ENGINE_ACTION_LABELS.revoke}
          </Button>
        </>
      }
    >
      <p data-local-engine-revoke="body">
        {props.name === undefined
          ? null
          : `撤销后，梅莉将不再运行本机 ${props.name}，模型列表中也不再显示它的模型。您在终端中的登录不受影响，之后可随时重新授权。`}
      </p>
    </AppModal>
  );
}
