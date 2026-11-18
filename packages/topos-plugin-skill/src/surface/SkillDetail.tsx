import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import { Modal } from 'antd';
import { Button } from '@topos/ui/controls.js';

import type { SkillSurfaceItem } from '../browser.js';
import { readableSkillBody } from './markdown-body.js';
import { isEnabled, labelOf } from './skill-model.js';
import { SkillMarkdownBody } from './skill-markdown-body.js';

/** 详情页脚是停用/删除/新建对话的第二入口，与卡片「…」菜单是同一组动作的复述。 */
export function SkillDetail(props: {
  readonly item: SkillSurfaceItem | undefined;
  readonly body: string;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onUse: () => void;
  readonly onToggle: () => void;
  readonly onRemove: () => void;
}) {
  const { item } = props;
  const enabled = item === undefined || isEnabled(item);
  return (
    <Modal
      className="skill-reader-modal"
      open={item !== undefined}
      title={item === undefined ? '' : labelOf(item)}
      footer={
        <div className="skill-detail-footer">
          {item?.removable === true ? (
            <Button danger className="skill-detail-remove" onClick={props.onRemove}>
              删除
            </Button>
          ) : null}
          {enabled ? <Button onClick={props.onToggle}>停用</Button> : null}
          <Button type="primary" onClick={enabled ? props.onUse : props.onToggle}>
            {enabled ? '使用此技能新建对话' : '启用'}
          </Button>
        </div>
      }
      onCancel={props.onClose}
      destroyOnHidden
      width={860}
    >
      {enabled ? null : (
        <p className="skill-reader-off">已停用的技能不会出现在模型的可用清单中，也无法被引用。</p>
      )}
      {props.busy ? (
        <div className="skill-reader-state" aria-label="正在载入技能详情">
          <WaitSkeleton label="正在读取技能详情" />
        </div>
      ) : (
        <article className="skill-reader" data-md>
          <SkillMarkdownBody text={readableSkillBody(props.body)} />
        </article>
      )}
    </Modal>
  );
}
