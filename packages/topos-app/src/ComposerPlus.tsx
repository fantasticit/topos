import { useState } from 'react';
import { Button } from 'antd';
import { ChevronRight, Plus, Sparkles } from 'lucide-react';

import type { LaunchpadAsset } from './app-state.js';
import { listedSkills } from './app-state.js';
import { SkillPicker } from './SkillPicker.js';
import { useDismiss } from './use-dismiss.js';
import { cx } from './cx.js';
import menu from './composer-menu.module.css';
import styles from './composer-plus.module.css';

/** `+` 里现在只剩技能一档：专家与团队那两条「发消息前先挑一个」的路已撤（见文件头）。 */
type PlusPane = 'root' | 'skill';

/** 选择器里的一项团队。`builtin` 决定副标题写不写「包自带」。 */
export interface TeamChoice {
  readonly id: string;
  readonly builtin: boolean;
}

export function ComposerPlus(props: {
  assets: readonly LaunchpadAsset[];
  onPickSkill: (id: string) => void;
  onPickExpert: (id: string) => void;
  onManageSkills: () => void;
  onOpenChange?: (open: boolean) => void;
  /**
   * 团队这一档。**与上面两个语义不同**：技能与专家走 `placeMention`，往编辑器里插一段
   * 文本（模型可看可不看）；团队是一次真的状态变更——带不带它决定这次运行装不装黑板、
   * 装不装编排权闸门、系统提示词里有没有团章，而一段文本改变不了这三样。
   *
   * 不给 `onPickTeam` 即整档不显示（宿主不支持选团队时）。
   */
  teams?: readonly TeamChoice[] | undefined;
  currentTeam?: string | null | undefined;
  onPickTeam?: ((id: string | null) => void) | undefined;
  /** 打开这一档时重新取一次清单：模型可能刚刚 team_create 出一个新的。 */
  onOpenTeams?: (() => void) | undefined;
}) {
  const [pane, setPane] = useState<PlusPane | null>(null);
  const [query, setQuery] = useState('');
  const skills = listedSkills(props.assets);
  const setOpen = (next: PlusPane | null) => {
    setPane(next);
    props.onOpenChange?.(next !== null);
  };
  const root = useDismiss(pane !== null, () => {
    setOpen(null);
  });
  return (
    <div className={styles.wrap} ref={root}>
      <Button
        type="text"
        htmlType="button"
        data-skill-toggle="true"
        aria-expanded={pane !== null}
        aria-label="添加"
        icon={<Plus size={16} />}
        onClick={() => {
          setOpen(pane === null ? 'root' : null);
          setQuery('');
        }}
      />
      {pane === null ? null : (
        <div className={styles.flyout}>
          <div className={cx(menu.panel, styles.categories)} data-plus-menu="true">
            <Button
              type="text"
              block
              className={cx(menu.row, pane === 'skill' && menu.rowActive)}
              data-plus-item="skill"
              onClick={() => {
                setPane('skill');
                props.onOpenChange?.(true);
              }}
            >
              <Sparkles size={16} />
              <span className={menu.name}>技能</span>
              <ChevronRight size={14} className={menu.trail ?? ''} />
            </Button>
          </div>
          {pane === 'skill' ? (
            <SkillPicker
              skills={skills}
              query={query}
              nested
              onQuery={setQuery}
              onPick={(id) => {
                props.onPickSkill(id);
                setOpen(null);
                setQuery('');
              }}
              onManage={() => {
                setOpen(null);
                props.onManageSkills();
              }}
            />
          ) : null}
        </div>
      )}
    </div>
  );
}
