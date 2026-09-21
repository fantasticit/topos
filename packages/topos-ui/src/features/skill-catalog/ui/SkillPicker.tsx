import type { ReactNode } from 'react';
import { Button, Input } from 'antd';
import { MagnifyingGlass, Sliders } from '@phosphor-icons/react';

import { matchingSkills, type LaunchpadAsset } from '../model/launchpad-asset.js';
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
  renderAvatar?: ((skill: LaunchpadAsset) => ReactNode) | undefined;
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
        prefix={<MagnifyingGlass size={14} />}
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
            {props.renderAvatar?.(skill) ?? (
              <span className={styles.avatar} data-tone={identityOf(skill).tone} aria-hidden>
                <AgentIcon icon={identityOf(skill).icon} size={15} />
              </span>
            )}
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
              {skill.kind === 'expert' ? 'Agent' : '技能'}
            </span>
          </Button>
        ))}
      </div>
      <div className={styles.footer}>
        <Button
          type="text"
          htmlType="button"
          data-skill-manage="true"
          icon={<Sliders size={14} />}
          onClick={props.onManage}
        >
          管理技能
        </Button>
      </div>
    </div>
  );
}

/** 技能优先展示声明的名称；专家沿用已有身份。 */
function identityOf(asset: LaunchpadAsset): AgentIdentity {
  if (asset.kind === 'expert') {
    return expertIdentityOf(asset.id);
  }
  return { label: asset.displayName ?? asset.id, tone: toneOfName(asset.id), icon: 'puzzle' };
}
