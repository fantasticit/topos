import { Card } from 'antd';
import { UsersThree } from '@phosphor-icons/react';
import { useState } from 'react';
import { AppModal } from '../../../shared/ui/AppOverlay.js';

import { SkillMarkdownPreview } from '@/features/skill-catalog/ui/AssetPreview.js';
import styles from '@/shared/ui/panes.module.css';
import { toneOfName } from '../../../shared/lib/agent-identity.js';
import { cx } from '../../../shared/lib/cx.js';
import { EmptyState } from '../../../shared/ui/EmptyState.js';

/**
 * 连接器页上的**团队目录**：这个工作区里登记了哪些团队。
 *
 * ## 它是目录，不是黑板
 *
 * 这一档此前画的是**黑板**——一块会话级的运行时看板。两件事混在一个页签里的后果
 * 实测过：`teams` 参与了"这一档出不出现"的判断，却从没被画出来，于是登记了团队的
 * 用户点进去看到的是一片空白。目录是工作区级的静态事实（有哪些团队），黑板是会话级
 * 的运行时产物（这次派了谁、谁得出了什么结论），后者现在长在对话流里。
 *
 * ## 点得开才有用
 *
 * 一份只看得见名字的目录说不出"这个团队是干什么的、里面有谁"——而那正是用户拿来
 * 决定这次带不带它的依据。**读不到正文就不让卡片装成可点**：摆一个点了没反应的
 * 卡片比不摆更糟。
 *
 * ## 只读
 *
 * 与技能 / 专家那两档刻意不同：宿主没有 `team.write`，团章要改是去改盘上那份
 * `TEAM.md`。给它套一个"保存到当前工作区"的编辑器，等于摆一个点了必然失败的按钮。
 */
export function TeamCatalog(props: {
  teams: readonly string[];
  /** 取一份团章。**不给即点不开**——没有这个能力就别让卡片装成可点。 */
  onReadTeam?: ((name: string) => Promise<string | undefined>) | undefined;
}) {
  const [charter, setCharter] = useState<{ name: string; body: string } | null>(null);
  const open = (name: string): void => {
    void props.onReadTeam?.(name).then((body) => {
      if (body !== undefined) {
        setCharter({ name, body });
      }
    });
  };
  if (props.teams.length === 0) {
    return (
      <div data-testid="asset-empty" data-asset-empty="team">
        <EmptyState
          title="还没有团队"
          description="当前工作区尚未登记团队。添加团队定义后，可在这里查看成员与协作约定。"
        />
      </div>
    );
  }
  return (
    <div className={styles.grid} data-team-catalog={String(props.teams.length)}>
      {props.teams.map((name) => (
        <Card
          key={name}
          className={cx(styles.card, props.onReadTeam === undefined ? undefined : styles.clickable)}
          data-connector-card="true"
          data-connector-kind="team"
          data-asset-id={name}
          {...(props.onReadTeam === undefined
            ? {}
            : {
                onClick: () => {
                  open(name);
                },
              })}
        >
          <span className={styles.skillIcon} data-tone={toneOfName(name)} aria-hidden>
            <UsersThree size={16} />
          </span>
          <span className={styles.assetName}>{name}</span>
        </Card>
      ))}
      {charter === null ? null : (
        <AppModal
          open
          centered
          width={920}
          footer={null}
          title={charter.name}
          onCancel={() => {
            setCharter(null);
          }}
        >
          <div data-team-charter={charter.name} data-asset-write-scope="none">
            <SkillMarkdownPreview text={charter.body} />
          </div>
        </AppModal>
      )}
    </div>
  );
}
