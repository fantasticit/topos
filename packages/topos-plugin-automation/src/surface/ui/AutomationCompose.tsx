import type { SummonRef } from '@topos/core/protocol';
import { Select, Tooltip } from 'antd';
import { Input } from '@topos/ui/controls.js';
import { ActionButton } from '@topos/ui/v6.js';
import { FolderOpen, Puzzle as PuzzlePiece, Bot as Robot } from '@topos/ui/icons.js';
import { useState } from 'react';

import { ComposerModel } from '@topos/ui/agent.js';
import { AssetPicker, SummonPicker } from '@topos/ui/agent.js';
import type { SummonCard } from '@topos/ui/surface.js';
import { type LaunchpadAsset } from '@topos/ui/surface.js';
import { type ListedModel } from '@topos/ui/surface.js';
import { type ListedWorkspace } from '@topos/ui/surface.js';
import { cx } from '@topos/ui/shared/lib/cx.js';
import { serializeMention } from '@topos/ui/shared/lib/mention.js';
import {
  useMenuFloat,
  type MenuFloatHandle,
  type MenuFloat as MenuFloatType,
} from '@topos/ui/shared/lib/menu-float.js';
import { useDismiss } from '@topos/ui/shared/lib/use-dismiss.js';
import { MentionTextArea } from '@topos/ui/shared/ui/MentionTextArea.js';
import type { AutomationDraft, AutomationIssue } from '../model/automation-draft.js';
import { AutomationIssueText } from './AutomationField.js';
import styles from './automation-editor.module.css';

type Patch = (next: Partial<AutomationDraft>) => void;

/**
 * 提示词那一格的占位语。
 *
 * **它是一份骨架，不是一句提示。** 这一格的空白页问题不是"用户不知道该在这儿打字"，
 * 而是"不知道该写到什么程度"——一条每天自己跑一次、没人盯着的任务，写成一句
 * 「看看昨天的构建」和写成目标 / 背景 / 步骤三段，产出的东西不是一个量级。占位语
 * 因此直接把那三段摆出来：用户照着填，得到的就是一份能自己跑的说明。
 *
 * 它**只是占位**，不预填正文——预填的后果是用户不删就存进去，于是每条任务的提示词
 * 里都躺着三行模板标题。
 */
const PROMPT_PLACEHOLDER = `# 目标
这条任务每次运行要完成什么？

# 背景
面向谁？有哪些前提与约束？

# 步骤
1.
2.`;

/**
 * 编辑页左边那一栏：**这条任务要做什么**。
 *
 * 名称与提示词是这一页真正的正文，因此它们长得像一份文稿而不是两格表单——大字标题、
 * 无边框正文、工具收在底下一行。右边那一栏（时间、权限、开关）是这份文稿的属性。
 *
 * 底下那一行里的四样（工作区、模型、技能、专家）**都是既有部件**，一个都没有新造；
 * 它们从前各占一格带标题的表单行，摞起来接近一屏高，而它们每一个都是"多数人不改"的
 * 那一类——摆成一排图标按钮买到的是把整页的高度还给正文。
 */
export function AutomationCompose(props: {
  selectorsOnly?: boolean;
  value: AutomationDraft;
  workspaces: readonly ListedWorkspace[];
  models: readonly ListedModel[];
  skills: readonly LaunchpadAsset[];
  summons: readonly SummonCard[];
  issueOf: (field: 'name' | 'prompt') => AutomationIssue | undefined;
  onConfigureModel: () => void;
  onManageSkills: () => void;
  patch: Patch;
}) {
  const { value, patch } = props;
  return (
    <div className={cx(styles.compose, props.selectorsOnly && styles.selectorsOnly)}>
      {props.selectorsOnly ? null : (
        <>
          {/*
           * **不摆「名称」那个标题。** 占位语已经说出了这一格是什么，而它是这一页上唯一
           * 一行大字——再压一个标签上去只是把同一句话说两遍。读屏那一侧由 `aria-label` 管。
           */}
          <Input
            className={cx(styles.title)}
            variant="borderless"
            data-automation-name="true"
            aria-label="名称"
            placeholder="定时任务名称"
            value={value.name}
            onChange={(event) => {
              patch({ name: event.currentTarget.value });
            }}
          />
          <AutomationIssueText issue={props.issueOf('name')} />
          {/*
           * **这一格不是 `Input.TextArea`，理由在 `MentionTextArea` 上写全了。**
           * 一句话：技能是以 `@skill{id}` 这串文法写进这段正文的，而纯文本框画不出芯片
           * ——用户在「技能」菜单里选一个，看到的是一串源码。
           */}
          <div className={cx(styles.prompt)}>
            <MentionTextArea
              hook="data-automation-prompt"
              label="提示词"
              placeholder={PROMPT_PLACEHOLDER}
              text={value.prompt}
              onChange={(next) => {
                patch({ prompt: next });
              }}
            />
          </div>
          <AutomationIssueText issue={props.issueOf('prompt')} />
        </>
      )}
      <div className={cx(styles.tools)}>
        <Tooltip title="留空表示这条任务不绑定工作区">
          <Select
            data-automation-workspace="true"
            className={cx(styles.workspace)}
            variant="borderless"
            allowClear
            aria-label="工作区"
            prefix={<FolderOpen size={15} />}
            placeholder="不绑定工作区"
            value={value.workspaceId === '' ? undefined : value.workspaceId}
            options={props.workspaces.map((one) => ({ value: one.id, label: one.name }))}
            onChange={(next: string | undefined) => {
              patch({ workspaceId: next ?? '' });
            }}
          />
        </Tooltip>
        {value.execution === undefined ? <AssetRow {...props} /> : null}
      </div>
    </div>
  );
}

/**
 * 模型 / 技能 / 专家三格。**三个选择器都是既有的那一份**，没有新造。
 *
 * 技能与专家在这里是**两件不同的事**，不是一件事的两种写法：
 *
 * - **技能**走既有的 mention 文法写进提示词（`@skill{id}`）。那一串是提交给模型的
 *   同一段文本，因此不需要任务文档上多一个字段。
 * - **召唤**是一次真的状态变更——带不带那位专家决定这一轮装不装他的正文、进不进他
 *   那几份技能，两样都在 `createAgent` 那一刻定死，一段文本改变不了它们。
 */
function AssetRow(props: {
  selectorsOnly?: boolean;
  value: AutomationDraft;
  models: readonly ListedModel[];
  skills: readonly LaunchpadAsset[];
  summons: readonly SummonCard[];
  onConfigureModel: () => void;
  onManageSkills: () => void;
  patch: Patch;
}) {
  const { value, patch } = props;
  const [skillQuery, setSkillQuery] = useState('');
  const [summonQuery, setSummonQuery] = useState('');
  const [open, setOpen] = useState<'skills' | 'summon' | null>(null);
  const model = useMenuFloat();
  const skills = useMenuFloat();
  const summon = useMenuFloat();
  const root = useDismiss(open !== null, () => {
    setOpen(null);
  });
  const toggle = (which: 'skills' | 'summon', handle: MenuFloatHandle) => () => {
    handle.measure();
    setOpen((current) => (current === which ? null : which));
  };
  return (
    <div className={cx(styles.assets)} ref={root} data-automation-assets="true">
      {/*
       * **量在 `pointerdown`，不在 `click`**：`ComposerModel` 自己管开合，这一层
       * 拿不到那个状态；而 `pointerdown` 早于 `click`，因此面板第一帧就落在算好的
       * 位置上，不会先画错再跳一下。
       */}
      {props.selectorsOnly && props.models.length === 0 ? null : (
        <span
          className={cx(styles.menu)}
          data-automation-model="true"
          ref={model.ref}
          onPointerDownCapture={model.measure}
        >
          <ComposerModel
            models={props.models}
            currentModelId={value.modelProfileId === '' ? null : value.modelProfileId}
            placeholder="默认模型"
            placement={model.float?.side === 'below' ? 'down-start' : 'up-start'}
            /*
             * **量出来的高度也要用上。** 三个菜单都调了 `useMenuFloat()`，而这一格此前
             * 只取了 `side`，`maxHeight` 被扔掉——旁边那两个走 `<MenuFloat>` 收进了剩余
             * 空间，只有它仍按自带的 `min(360px, 50vh)` 画。1366×768 的笔记本上任一侧
             * 只剩约 290px，被裁掉的正是底部那颗「配置自定义模型」。
             */
            {...(model.float === null ? {} : { maxHeight: model.float.maxHeight })}
            onSelect={(profileId) => {
              patch({ modelProfileId: profileId });
            }}
            onConfigure={props.onConfigureModel}
          />
        </span>
      )}
      <span className={cx(styles.menu)} ref={skills.ref}>
        <Tooltip title="技能会以引用的形式写入上方提示词">
          <ActionButton
            icon={<PuzzlePiece size={14} />}
            data-automation-skills="true"
            aria-expanded={open === 'skills'}
            onClick={toggle('skills', skills)}
          >
            技能
          </ActionButton>
        </Tooltip>
      </span>
      {props.summons.length === 0 ? null : (
        <span className={cx(styles.menu)} ref={summon.ref}>
          <Tooltip title="选择本次任务使用的角色设定与技能">
            <ActionButton
              icon={<Robot size={14} />}
              data-automation-summon="true"
              data-automation-summon-current={value.summon === null ? '' : value.summon.id}
              aria-expanded={open === 'summon'}
              onClick={toggle('summon', summon)}
            >
              执行角色
            </ActionButton>
          </Tooltip>
        </span>
      )}
      {/*
       * **两个面板都挂在这一行上，不挂在各自的按钮上。**
       *
       * 按钮那个 `<span>` 是收缩宽度的（「技能」两个字加一个图标，约 84px），拿它当
       * 包含块时资产选择器的 `width: min(360px, 100%)` 会取到一个读不出内容的
       * 值。这一行有整栏的宽度，因此 `100%` 是一个真数。
       */}
      <MenuFloat float={skills.float} anchored open={open === 'skills'}>
        <AssetPicker
          assets={props.skills}
          query={skillQuery}
          lifted={skills.float?.side === 'above'}
          kindLabel="技能"
          manageLabel="管理技能"
          onQuery={setSkillQuery}
          onPick={(id) => {
            patch({ prompt: promptWithSkill(value.prompt, props.skills, id) });
            setOpen(null);
          }}
          onManage={props.onManageSkills}
        />
      </MenuFloat>
      <MenuFloat float={summon.float} open={open === 'summon'}>
        <SummonPicker
          cards={props.summons}
          summoned={value.summon}
          query={summonQuery}
          onQuery={setSummonQuery}
          onPick={(ref: SummonRef) => {
            patch({ summon: ref });
            setOpen(null);
          }}
          onClear={() => {
            patch({ summon: null });
            setOpen(null);
          }}
        />
      </MenuFloat>
    </div>
  );
}

/**
 * 一个浮层的落点。
 *
 * **量不出来就不画**（`float === null`）：那意味着这一下没经过 `measure`，此时画出来
 * 的位置是碰运气得到的，而碰对与碰错在屏幕上长得一样。
 *
 * `anchored` 说的是**里面那块自己带不带定位**：资产选择器带（`position: absolute`
 * 连同 8px 间距），`SummonPicker` 不带。间距只能让其中一方出，两边都出就是双倍。
 */
function MenuFloat(props: {
  float: MenuFloatType | null;
  anchored?: boolean;
  open: boolean;
  children: React.ReactNode;
}) {
  if (!props.open || props.float === null) {
    return null;
  }
  const { side, left, maxHeight } = props.float;
  const down = props.anchored === true ? styles.floatDown : styles.floatGapDown;
  const up = props.anchored === true ? styles.floatUp : styles.floatGapUp;
  return (
    <span
      className={cx(styles.float, side === 'below' ? down : up)}
      style={{ left, maxHeight }}
      data-automation-float={side}
    >
      {props.children}
    </span>
  );
}

/** 追加一段技能引用。**已经有正文时补一个空格**，否则两段会粘成一个词。 */
function promptWithSkill(prompt: string, skills: readonly LaunchpadAsset[], id: string): string {
  const asset = skills.find((one) => one.id === id);
  if (asset === undefined) {
    return prompt;
  }
  const token = serializeMention({
    kind: asset.kind,
    id: asset.id,
    label: asset.displayName ?? asset.id,
  });
  if (token === '' || prompt.includes(token)) {
    return prompt;
  }
  if (prompt === '' || /\s$/.test(prompt)) {
    return `${prompt}${token}`;
  }
  return `${prompt} ${token}`;
}
