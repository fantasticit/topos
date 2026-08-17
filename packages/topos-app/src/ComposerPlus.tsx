import { useState } from 'react';
import { Button } from 'antd';
import { ChevronRight, Plus, Sparkles, UserRound } from 'lucide-react';

import type { LaunchpadAsset } from './app-state.js';
import { listedExperts, listedSkills } from './app-state.js';
import { SkillPicker } from './SkillPicker.js';
import { useDismiss } from './use-dismiss.js';
import { cx } from './cx.js';
import menu from './composer-menu.module.css';
import styles from './composer-plus.module.css';

type PlusPane = 'root' | 'skill' | 'expert';

export function ComposerPlus(props: {
  assets: readonly LaunchpadAsset[];
  onPickSkill: (id: string) => void;
  onPickExpert: (id: string) => void;
  onManageSkills: () => void;
  onOpenChange?: (open: boolean) => void;
}) {
  const [pane, setPane] = useState<PlusPane | null>(null);
  const [query, setQuery] = useState('');
  const skills = listedSkills(props.assets);
  const experts = listedExperts(props.assets);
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
              className={cx(menu.row, pane === 'expert' && menu.rowActive)}
              data-plus-item="expert"
              onClick={() => {
                setPane('expert');
                props.onOpenChange?.(true);
              }}
            >
              <UserRound size={16} />
              <span className={menu.name}>专家</span>
              <ChevronRight size={14} className={menu.trail ?? ''} />
            </Button>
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
          {pane === 'expert' ? (
            <div className={cx(menu.panel, styles.categories, menu.wide)} data-expert-menu="true">
              <div className={menu.list}>
                {experts.map((expert) => (
                  <Button
                    key={expert.id}
                    type="text"
                    block
                    className={menu.row ?? ''}
                    data-asset-id={expert.id}
                    data-asset-kind={expert.kind}
                    onClick={() => {
                      props.onPickExpert(expert.id);
                      setOpen(null);
                    }}
                  >
                    <span className={menu.copy}>
                      <span className={menu.name}>{expert.id}</span>
                      {expert.summary === undefined ? null : (
                        <span className={menu.summary}>{expert.summary}</span>
                      )}
                    </span>
                  </Button>
                ))}
              </div>
            </div>
          ) : null}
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
