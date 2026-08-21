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

/**
 * `+` 里现在只剩技能一档：专家与团队那两条「发消息前先挑一个」的路已撤
 * （用户裁决，用例在 `composer-team-removed.test.tsx`）。
 */
type PlusPane = 'root' | 'skill';

/**
 * **入参就是这一档剩下的全部。**
 *
 * 专家与团队撤掉那一轮，`onPickExpert` / `teams` / `currentTeam` / `onPickTeam` /
 * `onOpenTeams` 五个入参留在了签名里，调用方也老实传着，而渲染体一个字都不读。
 * 那不是"留着以后用"——TypeScript 不会为此报一个字，屏幕上也看不出区别，于是它能
 * 一直躺着。**签名里只留读得到的那几个**，多一个就是一句没人验证的承诺。
 */
export function ComposerPlus(props: {
  assets: readonly LaunchpadAsset[];
  onPickSkill: (id: string) => void;
  onManageSkills: () => void;
  onOpenChange?: (open: boolean) => void;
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
