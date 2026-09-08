import { ConnectorDeliveryField } from '@topos/ui/features/connectors/index.js';
import { type ConnectorPort } from '@topos/ui/features/connectors/model/index.js';
import type { SummonRef } from '@topos/core/protocol';
import { Button, Input, Radio, Select, Switch } from 'antd';
import { Bot, Puzzle } from 'lucide-react';
import { useState } from 'react';

import { ComposerModel } from '@topos/ui/features/models/index.js';
import { SkillPicker, SummonPicker } from '@topos/ui/features/skill-catalog/index.js';
import type { SummonCard } from '@topos/ui/features/skill-catalog/model/index.js';
import { type LaunchpadAsset } from '@topos/ui/features/skill-catalog/model/index.js';
import { type ListedModel } from '@topos/ui/platform/host/contracts/model-listings.js';
import { type ListedWorkspace } from '@topos/ui/platform/host/contracts/workspace-listings.js';
import { cx } from '@topos/ui/shared/lib/cx.js';
import { serializeMention } from '@topos/ui/shared/lib/mention.js';
import {
  useMenuFloat,
  type MenuFloatHandle,
  type MenuFloat as MenuFloatType,
} from '@topos/ui/shared/lib/menu-float.js';
import { useDismiss } from '@topos/ui/shared/lib/use-dismiss.js';
import { MentionTextArea } from '@topos/ui/shared/ui/MentionTextArea.js';
import {
  AUTOMATION_APPROVED_MODE_FIELD,
  AUTOMATION_APPROVED_MODE_OPTIONS,
  automationDraftOf,
  automationIssuesOf,
  automationTaskOf,
  type AutomationDraft,
  type AutomationIssue,
  type AutomationIssueField,
  type AutomationTaskFields,
} from '../model/automation-draft.js';
import { defaultTimeZones } from '../model/automation-time.js';
import { AutomationDate, AutomationField, AutomationIssueText } from './AutomationField.js';
import { AutomationLifecycleNotice } from './AutomationLifecycleNotice.js';
import { AutomationSaveReceipt, SAVE_BLOCKED } from './AutomationSaveReceipt.js';
import { AutomationSchedule } from './AutomationSchedule.js';
import { AutomationSection } from './AutomationSection.js';
import styles from './automation-editor.module.css';

/**
 * **定时任务的新建 / 编辑页**（design §9、tasks §8.3）。
 *
 * 一个**自足的受控组件**：值进（`value`）、变更事件出（`onChange`），填好之后把一份
 * 载荷交给 `onSubmit`。它不发 RPC、不记住任何东西、不决定自己画在哪——挂载与落盘
 * 由主面板那一侧负责。
 *
 * ## 三条必须守住的裁决
 *
 * 1. **预批准只有两档**，「完全访问」不在选项里（理由见 `automation-draft.ts` 的
 *    `AUTOMATION_APPROVED_MODES`）。列出来再报错，等于先给一个承诺再收回。
 * 2. **时区是一格真的控件**，不是兜底。"每天 09:00"必须说得出是哪里的九点。
 * 3. **保存说的是保存，不是"这一条现在会跑了"**。调度主循环已经落地并接在后台服务上
 *    （宿主 `automation/loop.ts`，由 `main.ts` 的 `startScheduleLoop` 拉起），因此
 *    "永远不会跑"那个前提已经不成立；但**这一条会不会按时执行**取决于此刻后台服务在不在，
 *    而那件事由「定时任务」那一屏顶上那一格（`AutomationServiceNotice`，措辞归宿主）说。
 *    页脚那句话因此只说保存这一下做了什么，既不说"已启动"，也不说"不会执行"。
 *
 * ## 没有的两样，都不是漏了
 *
 * - **连接器**：本仓没有这个概念，后端零命中。摆一栏空下拉是承诺一件不存在的事。
 * - **推送到某个第三方应用**：那是别家的品牌，本仓不写。
 */
export function AutomationEditor(props: {
  connectors?: ConnectorPort | undefined;
  value: AutomationDraft;
  workspaces: readonly ListedWorkspace[];
  models: readonly ListedModel[];
  skills: readonly LaunchpadAsset[];
  summons: readonly SummonCard[];
  /** 可选时区表。**不给即用运行环境认得的全部**；给了是为了让用例挑得准。 */
  timeZones?: readonly string[] | undefined;
  /** 墙钟。相位锚点与单次时刻都要它，**注入而不是现读**——否则用例只能靠睡觉去验时间。 */
  now?: (() => number) | undefined;
  onChange: (next: AutomationDraft) => void;
  /**
   * **只在一条毛病都挑不出来时才会被调用**，载荷里不含任务标识——文件名就是标识
   * （`automation/types.ts` 的裁决）。调用方发 `automation.save` 时自己补上 `taskId`：
   * 新建时它现造一个，编辑时它本来就有；**编辑页不发明标识**。
   *
   * **交回落盘后那一份，表单就用它刷新。** `automation.save` 的回执是存储层写下去的
   * 那一份（补齐了缺省、补上了时区），与递进去的那份可以不一样。不刷新的后果是：
   * 用户没填时区、存储补了一个，而屏幕上那一格仍是空的——他下次打开会看到一个
   * "凭空多出来的"时区。不交回（或交回 `null`）即不刷新。
   *
   * **失败由调用方自己报**：被拒的理由来自存储层的 fail-closed 解析，那条消息在
   * 调用方手里。编辑页此时**原样留着用户的草稿**，好让他改一格重试——这是对失败的
   * 正确反应，不是把失败吞掉。
   */
  onSubmit: (task: AutomationTaskFields) => void | Promise<AutomationTaskFields | null>;
  /**
   * 上一次保存**成功了**，且草稿从那以后没被改过。判据在调用方手里（它才知道回执
   * 长什么样），这里只负责把回执画在**按钮旁边**。
   */
  saved?: boolean | undefined;
  /**
   * 上一次保存**没成**的理由（原样来自宿主）。空串即没有。
   *
   * ## 这两格为什么摆在页脚而不是页首
   *
   * 这两句话从前画在整屏的最上方。而这张表实测 1504px 高、保存钮在最底下，
   * 900px 的窗口里按下去的那一刻它们在屏幕外一千多像素处——**回执确实生成了，
   * 用户一个字也看不见**，于是"点了保存什么都没发生"。回执要与它回执的那个动作
   * 在同一屏上，这是这两格唯一的要求。
   */
  error?: string | undefined;
  /**
   * 这两条是**必填**：两个选择器自带「配置自定义模型」与「管理技能」的出口，
   * 不接上就是两个点了没反应的钮。接到哪里由主面板决定——但要注意它们会离开本页，
   * 而此刻这份草稿还没保存。
   */
  onConfigureModel: () => void;
  onManageSkills: () => void;
  onCancel?: (() => void) | undefined;
}) {
  const { value, onChange } = props;
  const issues = automationIssuesOf(value);
  const issueOf = (field: AutomationIssueField): AutomationIssue | undefined =>
    issues.find((issue) => issue.field === field);
  const patch = (next: Partial<AutomationDraft>): void => {
    onChange({ ...value, ...next });
  };
  return (
    <div className={cx(styles.editor)} data-automation-editor="true">
      <AutomationSection
        title="任务内容"
        description="定义要执行的工作，以及执行时可以使用的工作区、模型和插件。"
      >
        <AutomationField label="名称" issue={issueOf('name')}>
          <Input
            data-automation-name="true"
            aria-label="名称"
            value={value.name}
            onChange={(event) => {
              patch({ name: event.currentTarget.value });
            }}
          />
        </AutomationField>

        <EnabledField value={value} patch={patch} />

        <AutomationField label="工作区" optional hint="留空表示这条任务不绑定工作区。">
          <Select
            data-automation-workspace="true"
            allowClear
            placeholder="不绑定工作区"
            value={value.workspaceId === '' ? undefined : value.workspaceId}
            options={props.workspaces.map((one) => ({ value: one.id, label: one.name }))}
            onChange={(next: string | undefined) => {
              patch({ workspaceId: next ?? '' });
            }}
          />
        </AutomationField>

        <AutomationField
          label="提示词"
          hint="每次执行时都会把这段内容交给模型，与您在对话框里输入它是同一件事。"
          issue={issueOf('prompt')}
        >
          {/*
           * **这一格不是 `Input.TextArea`，理由在 `MentionTextArea` 上写全了。**
           * 一句话：技能是以 `@skill{id}` 这串文法写进这段正文的，而纯文本框画不出芯片
           * ——用户在「技能」菜单里选一个，看到的是一串源码。
           */}
          <MentionTextArea
            hook="data-automation-prompt"
            label="提示词"
            text={value.prompt}
            onChange={(next) => {
              patch({ prompt: next });
            }}
          />
        </AutomationField>

        <AssetRow {...props} patch={patch} />
        <ConnectorDeliveryField
          port={props.connectors}
          workspaceId={value.workspaceId}
          value={value.deliveryTarget}
          onChange={(deliveryTarget) => patch({ deliveryTarget })}
        />
        <ApprovedModeField value={value} issue={issueOf('approvedMode')} patch={patch} />
      </AutomationSection>
      <AutomationSection
        title="执行计划"
        description="设置触发方式、生效范围、时区与错过计划时刻后的处理方式。"
      >
        {/*
         * **摆在触发方式之前。** 用户在这一段下面填的每一格都以"到点就会执行"为前提，
         * 而那个前提有边界；边界写在他做完决定之后，就只是一句免责声明。
         */}
        <AutomationLifecycleNotice />
        <AutomationSchedule value={value} issueOf={issueOf} onPatch={patch} />
        <EffectiveRangeField value={value} issueOf={issueOf} patch={patch} />
        <TimeZoneField
          value={value}
          zones={props.timeZones}
          issue={issueOf('timeZone')}
          patch={patch}
        />

        {/*
         * **收窄的是输入框，不是这一整格。** `narrow` 从前挂在 `AutomationField` 上，
         * 而那一格里装着标题、控件、说明与反馈四样东西——120px 的上限于是把底下那句
         * 说明一起夹住了，实测在 1440×900 下折成五行，而它右边是四百多像素的空白。
         */}
        <AutomationField
          label="宽限窗（秒）"
          hint="后台服务在计划时刻之后的这段时间内启动，本次仍会执行；超出则记为已跳过，不会补执行。"
          issue={issueOf('graceSeconds')}
        >
          <Input
            data-automation-grace="true"
            aria-label="宽限窗（秒）"
            className={cx(styles.narrow)}
            value={value.graceSeconds}
            onChange={(event) => {
              patch({ graceSeconds: event.currentTarget.value });
            }}
          />
        </AutomationField>
      </AutomationSection>

      <EditorFooter
        blocked={issues.length > 0}
        saved={props.saved === true}
        error={props.error ?? ''}
        onCancel={props.onCancel}
        onSave={() => {
          const task = automationTaskOf(value, (props.now ?? Date.now)());
          if (task !== null) {
            applyReceipt(props.onSubmit(task), onChange);
          }
        }}
      />
    </div>
  );
}

type Patch = (next: Partial<AutomationDraft>) => void;

/**
 * 保存的回执 → 表单。
 *
 * **落盘后那一份才是真相**：存储层会补齐缺省（缺 `enabled` 视为未启用、缺
 * `graceSeconds` 补 300）并把时区落回盘上。界面继续拿本地那份的话，屏幕与文件从这一刻
 * 起就不是同一份东西了，而分歧要等到用户下次打开才现形。
 *
 * 交回 `null` / 什么都不交回 = 不刷新（调用方还没拿到回执，或它自己会重新取数）。
 * 被拒时**什么都不动**：草稿原样留着让用户改一格重试，而那条拒绝的理由在调用方手里。
 */
function applyReceipt(
  settled: void | Promise<AutomationTaskFields | null>,
  onChange: (next: AutomationDraft) => void,
): void {
  if (settled === undefined) {
    return;
  }
  void settled.then(
    (saved) => {
      if (saved !== null && saved !== undefined) {
        onChange(automationDraftOf(saved));
      }
    },
    () => undefined,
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
    <AutomationField
      label="模型、技能与专家"
      optional
      hint="不选模型即使用默认模型档案。技能会以引用的形式写入上方提示词。"
    >
      <div className={cx(styles.assets)} ref={root} data-automation-assets="true">
        {/*
         * **量在 `pointerdown`，不在 `click`**：`ComposerModel` 自己管开合，这一层
         * 拿不到那个状态；而 `pointerdown` 早于 `click`，因此面板第一帧就落在算好的
         * 位置上，不会先画错再跳一下。
         */}
        <span
          className={cx(styles.menu)}
          data-automation-model="true"
          ref={model.ref}
          onPointerDownCapture={model.measure}
        >
          <ComposerModel
            models={props.models}
            currentModelId={value.modelProfileId === '' ? null : value.modelProfileId}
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
        <span className={cx(styles.menu)} ref={skills.ref}>
          <Button
            type="text"
            icon={<Puzzle size={14} />}
            data-automation-skills="true"
            aria-expanded={open === 'skills'}
            onClick={toggle('skills', skills)}
          >
            技能
          </Button>
        </span>
        <span className={cx(styles.menu)} ref={summon.ref}>
          <Button
            type="text"
            icon={<Bot size={14} />}
            data-automation-summon="true"
            data-automation-summon-current={value.summon === null ? '' : value.summon.id}
            aria-expanded={open === 'summon'}
            onClick={toggle('summon', summon)}
          >
            专家
          </Button>
        </span>
        {/*
         * **两个面板都挂在这一行上，不挂在各自的按钮上。**
         *
         * 按钮那个 `<span>` 是收缩宽度的（「技能」两个字加一个图标，约 84px），拿它当
         * 包含块时 `SkillPicker` 的 `width: min(360px, 100%)` 会取到一个读不出内容的
         * 值。这一行有表单的整宽，因此 `100%` 是一个真数。
         */}
        <MenuFloat float={skills.float} anchored open={open === 'skills'}>
          <SkillPicker
            skills={props.skills}
            query={skillQuery}
            lifted={skills.float?.side === 'above'}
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
    </AutomationField>
  );
}

/**
 * 一个浮层的落点。
 *
 * **量不出来就不画**（`float === null`）：那意味着这一下没经过 `measure`，此时画出来
 * 的位置是碰运气得到的，而碰对与碰错在屏幕上长得一样。
 *
 * `anchored` 说的是**里面那块自己带不带定位**：`SkillPicker` 带（`position: absolute`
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

/**
 * **启用与否。**
 *
 * 这一格不摆出来的后果不是"少了一个选项"：`automationTaskOf` 交出去的载荷里
 * `enabled` 是必填项，草稿里那个值恒为缺省，于是**新建出来的每一条任务都停着，而用户
 * 没有任何办法把它打开**。今天看不出来（后台服务恒 `unavailable`，任务本来就不会跑），
 * 后台服务一接上就是一屏"我建的任务全都不动"，且没有任何一处说得出为什么。
 *
 * ## 说明那一句只说停用那一侧
 *
 * **不许暗示"打开它就会开始跑"**：今天没有任何东西会执行这些任务，而"会不会跑"
 * 由「定时任务」那一屏顶上那一格（`AutomationServiceNotice`，措辞归宿主）统一说。
 * 这里再说一句自己的，两句话迟早会打架，而分叉的那一刻没有任何一处会报错。
 */
function EnabledField(props: { value: AutomationDraft; patch: Patch }) {
  return (
    <AutomationField
      label="启用"
      field="enabled"
      hint="停用后这条定时任务的配置会完整保留，但不会进入执行计划。您也可以在「定时任务」列表中随时启用或停用它。"
    >
      <span>
        <Switch
          data-automation-enabled-switch="true"
          aria-label="启用"
          checked={props.value.enabled}
          onChange={(next: boolean) => {
            props.patch({ enabled: next });
          }}
        />
      </span>
    </AutomationField>
  );
}

/**
 * 预批准档。
 *
 * 每一档都带着**它允许这条任务在无人看管时做什么**那一句——一个档位名解决不了这个问题，
 * 而这一格是用户唯一一次判断"让它自己跑到哪一步"的机会。
 */
function ApprovedModeField(props: {
  value: AutomationDraft;
  issue: AutomationIssue | undefined;
  patch: Patch;
}) {
  return (
    <AutomationField
      label={AUTOMATION_APPROVED_MODE_FIELD}
      hint="定时任务在无人看管时运行，无法在运行过程中向您请求授权。此处选定的范围就是它运行时的上限；需要完整系统权限的操作只能由您在提交某一次运行时当场选择，不能预先批准。"
      issue={props.issue}
    >
      <Radio.Group
        value={props.value.approvedMode}
        onChange={(event) => {
          props.patch({ approvedMode: String(event.target.value) });
        }}
      >
        <div className={cx(styles.modes)}>
          {AUTOMATION_APPROVED_MODE_OPTIONS.map((option) => (
            <div
              key={option.value}
              className={cx(
                styles.mode,
                props.value.approvedMode === option.value && styles.modeCurrent,
              )}
              data-automation-mode-option={option.value}
            >
              <Radio value={option.value}>{option.label}</Radio>
              <p className={cx(styles.modeDetail)} data-automation-mode-detail="true">
                {option.detail}
              </p>
            </div>
          ))}
        </div>
      </Radio.Group>
    </AutomationField>
  );
}

/**
 * 生效日期区间。**两端都可留空**，留空即那一端不设限。
 *
 * ## 为什么是日期选择控件而不是文本框
 *
 * 这两格的合法形态只有 `YYYY-MM-DD` 一种，而一个文本框对用户的要求是"猜对我要的格式"
 * ——猜错的下场是一条挡着保存的反馈，而他本来只想指一个日子。日历还顺手答掉了
 * "那一天是星期几""这个月有没有 31 号"，那正是选一段生效区间时真正在问的事。
 *
 * ## 它交出来的是**日历上的一天**，不是一个时刻
 *
 * 换算只经 `pickerDateOf` / `pickedDateTextOf` 这一对（民用字段进、民用字段出，
 * 一次都不碰 epoch，理由写在那两个函数上）。这一格与「时区」那一格因此是**互不相干**
 * 的两件事：日子由用户在这里指，那一天按哪里的钟点开始由 `task.timeZone` 说了算，
 * 保存前后都不会有任何一层去替它换算。
 */
function EffectiveRangeField(props: {
  value: AutomationDraft;
  issueOf: (field: AutomationIssueField) => AutomationIssue | undefined;
  patch: Patch;
}) {
  const { value, issueOf, patch } = props;
  return (
    <div className={cx(styles.section)}>
      <div className={cx(styles.row)}>
        <AutomationField
          label="生效日期"
          optional
          issue={issueOf('fromDate')}
          className={cx(styles.rowItem)}
        >
          <AutomationDate
            hook="data-automation-from"
            label="生效日期"
            value={value.fromDate}
            onPick={(next) => {
              patch({ fromDate: next });
            }}
          />
        </AutomationField>
        <AutomationField
          label="结束日期"
          optional
          hint="两端都留空表示这条任务始终生效。"
          issue={issueOf('untilDate')}
          className={cx(styles.rowItem)}
        >
          <AutomationDate
            hook="data-automation-until"
            label="结束日期"
            value={value.untilDate}
            onPick={(next) => {
              patch({ untilDate: next });
            }}
          />
        </AutomationField>
      </div>
      <AutomationIssueText issue={issueOf('effectiveRange')} />
    </div>
  );
}

/**
 * 时区。
 *
 * **草稿里那个值即便不在表上也要摆得出来**：一份手工改过的任务文档可能带着一个
 * 拼错的时区名，而这一格正是让用户看见并改掉它的地方——从表里消失只会让那份文档
 * 在每次保存时被悄悄换成另一个时区。
 */
function TimeZoneField(props: {
  value: AutomationDraft;
  zones: readonly string[] | undefined;
  issue: AutomationIssue | undefined;
  patch: Patch;
}) {
  const known = props.zones ?? defaultTimeZones();
  const current = props.value.timeZone;
  const zones = current === '' || known.includes(current) ? known : [current, ...known];
  return (
    <AutomationField
      label="时区"
      hint="周期与单次两档的时刻都按这个时区解释，与运行这条任务的机器所在时区无关。"
      issue={props.issue}
    >
      <Select
        data-automation-timezone="true"
        showSearch
        placeholder="选择一个时区"
        value={current === '' ? undefined : current}
        options={zones.map((zone) => ({ value: zone, label: zone }))}
        onChange={(next: string | undefined) => {
          props.patch({ timeZone: next ?? '' });
        }}
      />
    </AutomationField>
  );
}

/**
 * 页脚：一句"保存这一下做了什么"、两个动作，以及**上一次保存的回执**。
 *
 * ## 那句常驻的话
 *
 * 它说的是**保存到底做了什么**：它记下了配置，仅此而已。调度主循环今天已经在后台服务
 * 里跑着（宿主 `automation/loop.ts`），所以"存了也永远不会跑"已经不成立；但**这一条
 * 会不会按时执行**取决于此刻后台服务在不在，而那件事由这一屏顶上那一格说。这里因此
 * 既不说"已启动"，也不说"不会执行"——两句都是这一层答不上来的。
 *
 * ## 回执为什么在这里
 *
 * 用户按的是这颗钮，眼睛就在这儿。这两句话从前画在整屏最上方，而这张表实测 1504px 高
 * ——按下保存的那一刻它们在屏幕外一千多像素处，于是"点了保存，什么都没发生"。
 *
 * **成功与失败各占一档，且互斥**：一次失败之后屏幕上不许还留着上一次的"已保存"。
 * 两段都是活区（`role="status"` / `role="alert"`），读屏用户不必回头去找。
 */
/**
 * 保存钮点不了时那一句。**指的是"上方"而不是某一格**：挡着保存的可能不止一处，
 * 而每一处旁边本来就画着它自己那条反馈——这里要做的是把人的视线送回去，不是
 * 在这里把那些话再说一遍（两处说法迟早会分叉）。
 */
function EditorFooter(props: {
  blocked: boolean;
  saved: boolean;
  error: string;
  onCancel?: (() => void) | undefined;
  onSave: () => void;
}) {
  return (
    <div className={cx(styles.footer)} data-automation-footer="true">
      <div className={cx(styles.footerSay)}>
        <p className={cx(styles.notice)} data-automation-run-notice="true">
          保存会记录这条任务的配置。它是否按计划执行取决于后台服务此刻的状态，请在本页顶部查看。
        </p>
        <AutomationSaveReceipt saved={props.saved} error={props.error} blocked={props.blocked} />
      </div>
      {props.onCancel === undefined ? null : (
        <Button type="text" data-automation-cancel="true" onClick={props.onCancel}>
          取消
        </Button>
      )}
      <Button
        type="primary"
        data-automation-save="true"
        disabled={props.blocked}
        /*
         * **点不了的时候要说得出为什么。** 这一页其余每一颗置灰的钮都带着这句话
         * （新建、编辑、删除、刷新、启用开关），唯独最要紧的这一颗没有：用户改完一格
         * 去按保存，钮是灰的、屏幕上没有一句话，他只会以为自己已经存过了——而那正是
         * 「改了之后不生效」这类报障里最难查的一种。
         */
        title={props.blocked ? SAVE_BLOCKED : '保存这条定时任务的配置'}
        onClick={props.onSave}
      >
        保存
      </Button>
    </div>
  );
}
