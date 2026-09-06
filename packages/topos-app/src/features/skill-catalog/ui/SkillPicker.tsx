import { Button, Input } from 'antd';
import { Search, Settings2 } from 'lucide-react';

import {
  matchingSkills,
  type LaunchpadAsset,
} from '@/features/skill-catalog/model/launchpad-asset.js';
import {
  expertIdentityOf,
  toneOfName,
  type AgentIdentity,
} from '../../../shared/lib/agent-identity.js';
import { cx } from '../../../shared/lib/cx.js';
import { AgentIcon } from '../../../shared/ui/AgentIcon.js';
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
            <span className={styles.avatar} data-tone={identityOf(skill).tone} aria-hidden>
              <AgentIcon icon={identityOf(skill).icon} size={15} />
            </span>
            <span className={styles.copy}>
              <span className={styles.name} data-skill-name={skill.id}>
                {identityOf(skill).label}
              </span>
              {skill.summary === undefined ? null : (
                <span className={styles.summary} data-skill-summary="true">
                  {skill.summary}
                </span>
              )}
            </span>
            <span className={styles.kind} data-tone={identityOf(skill).tone}>
              {skill.kind === 'expert' ? '专家' : '技能'}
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

/**
 * 一行的身份。**专家显示中文名**（内置那几位），技能与认不出的专家原样显示标识——
 * 与转录、面板、斜杠菜单是同一份判定（`agent-identity.ts`）。
 */
function identityOf(asset: LaunchpadAsset): AgentIdentity {
  if (asset.kind === 'expert') {
    return expertIdentityOf(asset.id);
  }
  return { label: asset.id, tone: toneOfName(asset.id), icon: 'puzzle' };
}
