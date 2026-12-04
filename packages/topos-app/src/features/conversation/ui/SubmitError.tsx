import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { Alert, Button } from 'antd';
import { useState } from 'react';

import { BRAND_NAME } from '../../../shared/lib/brand.js';
import styles from '../../../shared/ui/layout.module.css';

/** 被别端握着时宿主给的码。界面靠它决定摆不摆接管入口——不靠匹配中文。 */
export const SESSION_LOCKED_CODE = 'SESSION_LOCKED';

/**
 * 发不出去的那句话，摆在**输入框旁边**。
 *
 * 会话被另一端握着（`SESSION_LOCKED`）、模型档案不存在、宿主断了——这些失败此前
 * 只渲染在滚动区的最顶上。长对话里用户在底部，那个位置在屏幕之外：话说了，
 * 等于没说，用户看到的是"按了回车没有任何反应"。
 *
 * **可关掉**：读完了就该能收走，否则它一直挡在输入框上方。
 */
export interface SubmitErrorProps {
  readonly message: string;
  readonly code?: string | undefined;
  readonly onDismiss?: (() => void) | undefined;
  readonly onTakeover?: (() => void) | undefined;
  readonly onChooseImageModel?: (() => void) | undefined;
}

export function SubmitError(props: SubmitErrorProps) {
  if (props.message === '') {
    return null;
  }
  const locked = props.code === SESSION_LOCKED_CODE;
  const imageUnavailable = props.code === 'IMAGE_INPUT_UNAVAILABLE';
  return (
    <Alert
      type={locked ? 'warning' : 'error'}
      showIcon
      closable
      className={styles.submitError ?? ''}
      data-submit-error="true"
      data-host-error="true"
      {...(locked ? { 'data-session-locked': 'true' } : {})}
      // antd 6 把 `message` 废弃成了 `title`（跑测试时它每次都在刷弃用警告）。
      title={locked ? `该会话已在另一个 ${BRAND_NAME} 窗口中打开。` : props.message}
      description={locked ? <LockedDetail message={props.message} /> : undefined}
      {...(locked && props.onTakeover !== undefined
        ? { action: <TakeoverButton key={props.message} onTakeover={props.onTakeover} /> }
        : {})}
      {...(imageUnavailable && props.onChooseImageModel !== undefined
        ? {
            action: (
              <Button size="small" onClick={props.onChooseImageModel}>
                选择支持图片的模型
              </Button>
            ),
          }
        : {})}
      onClose={() => {
        props.onDismiss?.();
      }}
    />
  );
}

/**
 * 被占用时多说两句：**去哪儿找**，以及**抢过来的代价**。
 *
 * 宿主原话（含 pid）留着——它是排障时唯一的线索；但它排在人话后面，
 * 因为用户先要知道该干什么。
 */
function LockedDetail(props: { message: string }) {
  return (
    <>
      <div>
        请关闭该窗口后重新发送，或强制接管本会话；接管后，另一端再发送的内容会写入同一份记录。
      </div>
      {/* 桌面壳整页禁选，而它是排障时唯一的线索——上面那句注释已经说过一遍。 */}
      <div className={styles.submitErrorRaw ?? ''} data-selectable>
        {props.message}
      </div>
    </>
  );
}

/**
 * **按下去就锁住，但只锁住这一次。**
 *
 * 提示要等 `session.takeover` 那次 RPC 往返之后才收走，而那段窗口足够按第二下：
 * 实测连点两下会抢两次锁、把同一句话发两遍——同一句话在会话日志里落两轮。
 * 抢锁本来就是一次有代价的决定，它不该因为手抖发生两次。
 *
 * **`key` 绑在这条错误上**：成功时组件随提示一起卸载，`busy` 自然清掉；而失败时
 * 提示还在（换成了另一条错误），元素树同一位置，React 会保留 state——按钮就此
 * 永久 disabled，用户再也点不动。绑上 key 之后，换一条错误就是换一个按钮。
 */
function TakeoverButton(props: { onTakeover: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <WaitButton
      size="small"
      danger
      waiting={busy}
      disabled={busy}
      data-session-takeover="true"
      onClick={() => {
        setBusy(true);
        props.onTakeover();
      }}
    >
      强制接管
    </WaitButton>
  );
}
