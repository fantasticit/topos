import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { Modal } from 'antd';
import { Button } from '@topos/ui/controls.js';
import { useRef } from 'react';

import type { SkillSurfaceItem } from '../browser.js';
import { labelOf } from './skill-model.js';

function aftermathOf(item: SkillSurfaceItem): string {
  if (item.fallback === 'builtin') {
    return '随应用提供的同名内置版本会重新生效。';
  }
  if (item.fallback === 'user') {
    return '用户级的同名版本会重新生效。';
  }
  return '正在进行的对话之后再调用该技能时，会提示找不到。';
}

/** 删除确认：默认焦点在「取消」，「删除」为危险样式；文案说清不可恢复。 */
export function SkillRemoveDialog(props: {
  readonly item: SkillSurfaceItem | undefined;
  readonly busy: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}) {
  const { item } = props;
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <Modal
      className="skill-remove-modal"
      open={item !== undefined}
      title={item === undefined ? '' : `删除技能“${labelOf(item)}”？`}
      width={440}
      destroyOnHidden
      // 弹窗自己的聚焦会晚于子元素的 autoFocus，所以打开结束后再把焦点明确交给「取消」。
      afterOpenChange={(open) => open && cancel.current?.focus()}
      onCancel={props.onCancel}
      footer={
        <>
          <Button ref={cancel} autoFocus onClick={props.onCancel}>
            取消
          </Button>
          <WaitButton danger type="primary" waiting={props.busy} onClick={props.onConfirm}>
            删除
          </WaitButton>
        </>
      }
    >
      {item === undefined ? null : (
        <>
          <p>将永久删除该技能的全部文件，包括其中的脚本与参考资料，无法恢复。</p>
          <p>{aftermathOf(item)}</p>
        </>
      )}
    </Modal>
  );
}
