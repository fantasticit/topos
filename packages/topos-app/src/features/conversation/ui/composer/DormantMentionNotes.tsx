/**
 * `@` 列表底部的「提供 @ 选项的插件已停用」说明（S-APP-17）。判据来自插件目录，平台不写死任何插件；
 * 不弹窗、不拦发送、不进转录——手打的 `@<名字>` 仍按普通文字发给当前模型。
 */
import { Button } from '@topos/ui/controls.js';

import {
  dormantMentionTextOf,
  type DormantMentionSource,
} from '@/features/mention-sources/index.js';
import styles from '@/shared/ui/picker.module.css';

export const DORMANT_MENTION_NOTES_ID = 'composer-dormant-mention-notes';

export function DormantMentionNotes(props: {
  readonly dormant: readonly DormantMentionSource[];
  readonly onOpenPlugins: () => void;
}) {
  if (props.dormant.length === 0) {
    return null;
  }
  return (
    <div id={DORMANT_MENTION_NOTES_ID} data-dormant-mention-notes="true">
      {props.dormant.map((one) => (
        <div key={one.owner} className={styles.footnote} data-dormant-mention="true">
          <span>{dormantMentionTextOf(one)}</span>
          <Button size="small" data-dormant-mention-action="plugins" onClick={props.onOpenPlugins}>
            前往「插件」页
          </Button>
        </div>
      ))}
    </div>
  );
}

/** 有提示时交给 `FilePicker` 的底部那一格；没有即不给。 */
export function dormantFooterOf(
  dormant: readonly DormantMentionSource[] | undefined,
  onOpenPlugins: () => void,
) {
  return dormant === undefined || dormant.length === 0
    ? undefined
    : {
        id: DORMANT_MENTION_NOTES_ID,
        node: <DormantMentionNotes dormant={dormant} onOpenPlugins={onOpenPlugins} />,
      };
}
