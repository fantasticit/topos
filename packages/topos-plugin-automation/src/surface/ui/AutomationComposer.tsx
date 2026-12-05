import { useRef, useState } from 'react';
import { Dropdown, Select, Tooltip } from 'antd';
import {
  ComposerEditor,
  ComposerSurface,
  ComposerToolbar,
  type ComposerEditorHandle,
} from '@topos/ui/composer.js';
import { ComposerModel } from '@topos/ui/agent.js';
import { ActionButton } from '@topos/ui/v6.js';
import { FolderOpen, Plus, Shield, ChevronDown } from '@topos/ui/icons.js';
import type { AutomationEditorContext } from './AutomationPane.js';
import {
  AUTOMATION_APPROVED_MODE_OPTIONS,
  type AutomationDraft,
} from '../model/automation-draft.js';
import styles from './automation-composer.module.css';

/** 与聊天共用编辑器和外壳，只装配定时配置中已接通的能力。 */
export function AutomationComposer({
  value,
  context,
  patch,
  disabled,
}: {
  value: AutomationDraft;
  context: AutomationEditorContext;
  patch(next: Partial<AutomationDraft>): void;
  disabled: boolean;
}) {
  const editor = useRef<ComposerEditorHandle>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const modelTask = value.execution === undefined;
  const role = context.summons.find(
    (one) => one.id === value.summon?.id && one.provider === value.summon.provider,
  );
  const permission = AUTOMATION_APPROVED_MODE_OPTIONS.find(
    (one) => one.value === value.approvedMode,
  );
  const items = [
    {
      key: 'skills',
      label: '引用技能',
      children: [
        ...context.skills.map((one) => ({
          key: `skill:${one.id}`,
          label: one.displayName ?? one.id,
        })),
        { key: 'manage', label: '管理技能' },
      ],
    },
    ...(context.summons.length === 0
      ? []
      : [
          {
            key: 'roles',
            label: '执行角色',
            children: [
              { key: 'clear-role', label: '不指定执行角色' },
              ...context.summons.map((one) => ({
                key: `role:${one.provider}:${one.id}`,
                label: one.displayName ?? one.lead,
              })),
            ],
          },
        ]),
  ];
  const pick = (key: string) => {
    if (key === 'manage') {
      context.onManageSkills();
    } else if (key === 'clear-role') {
      patch({ summon: null });
    } else if (key.startsWith('skill:')) {
      const asset = context.skills.find((one) => `skill:${one.id}` === key);
      if (asset !== undefined) {
        editor.current?.insertMention({
          kind: asset.kind,
          id: asset.id,
          label: asset.displayName ?? asset.id,
        });
      }
    } else {
      const card = context.summons.find((one) => `role:${one.provider}:${one.id}` === key);
      if (card !== undefined) {
        patch({ summon: { provider: card.provider, id: card.id } });
      }
    }
    setMenuOpen(false);
  };
  return (
    <div className={styles.composer} data-automation-composer>
      <ComposerSurface>
        <ComposerEditor
          ref={editor}
          controlled
          text={value.prompt}
          ariaLabel="任务内容"
          placeholder="描述每次运行需要完成的工作，以及期望的输出。"
          editable={!disabled}
          submitOnEnter={false}
          onChange={(prompt) => patch({ prompt })}
        />
        <ComposerToolbar
          left={
            <>
              {modelTask ? (
                <Dropdown
                  open={menuOpen}
                  onOpenChange={setMenuOpen}
                  trigger={['click']}
                  disabled={disabled}
                  menu={{ items, onClick: ({ key }) => pick(key) }}
                >
                  <ActionButton
                    emphasis="tool"
                    aria-label="添加技能或执行角色"
                    icon={<Plus size={16} />}
                  />
                </Dropdown>
              ) : null}
              <Select
                prefix={<FolderOpen size={15} />}
                variant="borderless"
                aria-label="工作区"
                className={styles.workspace ?? ''}
                placeholder="不绑定工作区"
                allowClear
                disabled={disabled}
                value={value.workspaceId || undefined}
                options={context.workspaces.map((one) => ({ value: one.id, label: one.name }))}
                onChange={(workspaceId: string | undefined) =>
                  patch({ workspaceId: workspaceId ?? '' })
                }
              />
              <Dropdown
                disabled={disabled}
                trigger={['click']}
                menu={{
                  selectedKeys: [value.approvedMode],
                  items: AUTOMATION_APPROVED_MODE_OPTIONS.map((one) => ({
                    key: one.value,
                    label: (
                      <div className={styles.permissionOption}>
                        <strong>{one.label}</strong>
                        <small>{one.detail}</small>
                      </div>
                    ),
                  })),
                  onClick: ({ key }) => {
                    const option = AUTOMATION_APPROVED_MODE_OPTIONS.find(
                      (one) => one.value === key,
                    );
                    if (option !== undefined) {
                      patch({ approvedMode: option.value });
                    }
                  },
                }}
              >
                <ActionButton emphasis="tool" aria-label="执行权限" icon={<Shield size={15} />}>
                  {permission?.label}
                  <ChevronDown size={12} />
                </ActionButton>
              </Dropdown>
            </>
          }
          right={
            modelTask ? (
              <ComposerModel
                models={context.models}
                currentModelId={value.modelProfileId || null}
                placeholder="默认模型"
                onSelect={(modelProfileId) => patch({ modelProfileId })}
                onConfigure={context.onConfigureModel}
              />
            ) : null
          }
        />
        {modelTask && role !== undefined ? (
          <div className={styles.role}>
            <Tooltip title="本次自动化使用的角色设定与技能">
              <span>{role.displayName ?? role.lead}</span>
            </Tooltip>
            <ActionButton
              emphasis="tool"
              disabled={disabled}
              onClick={() => patch({ summon: null })}
              aria-label="移除执行角色"
            >
              移除
            </ActionButton>
          </div>
        ) : null}
      </ComposerSurface>
    </div>
  );
}
