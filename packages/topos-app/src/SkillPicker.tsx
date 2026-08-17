import { Button, Input } from 'antd';
import { Search, Settings2 } from 'lucide-react';

import type { LaunchpadAsset } from './app-state.js';
import { matchingSkills } from './app-state.js';
import { cx } from './cx.js';
import styles from './skill-picker.module.css';

export function SkillPicker(props: {
  skills: readonly LaunchpadAsset[];
  query: string;
  lifted?: boolean;
  nested?: boolean;
  onQuery: (query: string) => void;
  onPick: (id: string) => void;
  onManage: () => void;
}) {
  const visible = matchingSkills(props.skills, props.query);
  return (
    <div
      className={cx(
        styles.panel,
        props.lifted === true && styles.lifted,
        props.nested === true && styles.nested,
      )}
      data-skill-menu="true"
    >
      <Input
        className={styles.search ?? ''}
        prefix={<Search size={14} />}
        value={props.query}
        data-skill-search="true"
        onChange={(event) => {
          props.onQuery(event.currentTarget.value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
          }
        }}
      />
      <div className={styles.list}>
        {visible.map((skill) => (
          <Button
            key={skill.id}
            type="text"
            block
            className={styles.row ?? ''}
            data-asset-id={skill.id}
            data-asset-kind={skill.kind}
            onClick={() => {
              props.onPick(skill.id);
            }}
          >
            <span className={styles.avatar} aria-hidden>
              {initialOf(skill.id)}
            </span>
            <span className={styles.copy}>
              <span className={styles.name} data-skill-name={skill.id}>
                {skill.id}
              </span>
              {skill.summary === undefined ? null : (
                <span className={styles.summary} data-skill-summary="true">
                  {skill.summary}
                </span>
              )}
            </span>
          </Button>
        ))}
      </div>
      <div className={styles.footer}>
        <Button
          type="text"
          htmlType="button"
          data-skill-manage="true"
          icon={<Settings2 size={14} />}
          onClick={props.onManage}
        >
          管理技能
        </Button>
      </div>
    </div>
  );
}

function initialOf(id: string): string {
  const first = [...id][0];
  return first === undefined ? '?' : first.toUpperCase();
}
