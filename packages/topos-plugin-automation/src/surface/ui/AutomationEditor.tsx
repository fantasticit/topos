import { type ConnectorPort } from '@topos/ui/features/connectors/model/index.js';
import { Button } from 'antd';
import { X } from '@phosphor-icons/react';
import { useState } from 'react';

import type { SummonCard } from '@topos/ui/features/skill-catalog/model/index.js';
import { type LaunchpadAsset } from '@topos/ui/features/skill-catalog/model/index.js';
import { type ListedModel } from '@topos/ui/platform/host/contracts/model-listings.js';
import { type ListedWorkspace } from '@topos/ui/platform/host/contracts/workspace-listings.js';
import { cx } from '@topos/ui/shared/lib/cx.js';
import {
  automationDraftOf,
  automationIssuesOf,
  automationTaskOf,
  type AutomationDraft,
  type AutomationIssue,
  type AutomationIssueField,
  type AutomationTaskFields,
} from '../model/automation-draft.js';
import { AutomationCompose } from './AutomationCompose.js';
import { AutomationLifecycleNotice } from './AutomationLifecycleNotice.js';
import { AutomationSaveReceipt, SAVE_BLOCKED } from './AutomationSaveReceipt.js';
import { AutomationSettings } from './AutomationSettings.js';
import styles from './automation-editor.module.css';

/**
 * **定时任务的新建 / 编辑页**（design §9、tasks §8.3）。
 *
 * 一个**自足的受控组件**：值进（`value`）、变更事件出（`onChange`），填好之后把一份
 * 载荷交给 `onSubmit`。它不发 RPC、不记住任何东西、不决定自己画在哪——挂载与落盘
 * 由主面板那一侧负责。
 *
 * ## 为什么是两栏
 *
 * 此前是一根 900px 宽的单列，实测 1902px 高：用户要滚过一屏半才看得到保存钮，而屏幕
 * 右边空着四百多像素。两件事在这张表里本来就不是一回事——**左边是这条任务要做什么**
 * （名称与提示词，它们是正文），**右边是它什么时候跑、能做什么**（时间、权限、开关，
 * 它们是正文的属性）。分成两栏之后整张表落回一屏，**一格都没有被折叠掉**。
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
  /** 打开的是一条已经存在的任务吗。只影响标题那一行的措辞。 */
  existing?: boolean | undefined;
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
   * 它与「已保存」互斥，且两句都摆在页脚——回执要与它回执的那个动作在同一屏上。
   */
  error?: string | undefined;
  /**
   * 这两条是**必填**：两个选择器自带「配置自定义模型」与「管理技能」的出口，
   * 不接上就是两个点了没反应的钮。接到哪里由主面板决定——但要注意它们会离开本页，
   * 而此刻这份草稿还没保存。
   */
  onConfigureModel: () => void;
  onManageSkills: () => void;
  /**
   * 关掉这一页。**标题栏的叉与页脚的「取消」是同一个动作**。
   *
   * 此前这一页刻意不接它，只留主面板顶上一颗「返回定时任务列表」——那条裁决针对的是
   * 「两个措辞不同的出口散在两个组件里」（返回 / 取消），用户得先判断哪个更安全。
   * 现在这一页自己是一个有头有脚的框，出口收进框里：叉是关掉这个框的通用手势，
   * 页脚那颗是"我不保存了"的明说，两者在同一个框里读起来不冲突。
   */
  onCancel?: (() => void) | undefined;
}) {
  const { value, onChange } = props;
  /**
   * **碰过的那几格。**
   *
   * 一张刚打开的空表不该先红着脸骂人：此前新建一条任务，名称与提示词两格在用户敲下
   * 第一个字之前就各挂着一条红字。那不是校验，是噪音——它在用户还没走到那一格时就
   * 已经出现，于是他学会了无视红字，而真正该看的那一条也一起被无视掉。
   *
   * **只压住"必填留空"这一类**（名称、提示词），其余一律照旧当场报：一个越界的时刻、
   * 一个认不出的时区、一份带着完全访问的文档，全都是**已经写错了**的东西，
   * 而不是"还没写到"。
   */
  const [touched, setTouched] = useState<readonly string[]>([]);
  const issues = automationIssuesOf(value);
  const pending = (field: 'name' | 'prompt'): boolean =>
    !touched.includes(field) && value[field].trim() === '';
  const issueOf = (field: AutomationIssueField): AutomationIssue | undefined => {
    if ((field === 'name' || field === 'prompt') && pending(field)) {
      return undefined;
    }
    return issues.find((issue) => issue.field === field);
  };
  const patch = (next: Partial<AutomationDraft>): void => {
    setTouched((current) => [...new Set([...current, ...Object.keys(next)])]);
    onChange({ ...value, ...next });
  };
  const silent = issues.length > 0 && issues.every((issue) => issueOf(issue.field) === undefined);
  return (
    <div className={cx(styles.editor)} data-automation-editor="true">
      <header className={cx(styles.head)}>
        <div className={cx(styles.headSay)}>
          <h2>{props.existing === true ? '编辑定时任务' : '新建定时任务'}</h2>
          <p>设置这条任务要做什么、什么时候运行，以及它在无人看管时能做到哪一步。</p>
        </div>
        {props.onCancel === undefined ? null : (
          <Button
            type="text"
            aria-label="关闭"
            data-automation-close="true"
            icon={<X size={16} />}
            onClick={props.onCancel}
          />
        )}
      </header>
      {/*
       * **这张契约摆在所有决定之前，而且是整宽的一条。**
       *
       * 它说的是这个功能的边界（退出应用就不执行、错过不补跑），而用户在这一页上填的
       * 每一格都以"到点就会执行"为前提——写在他做完决定之后，就只是一句免责声明。
       * 从前它塞在「执行计划」那一段的开头；现在右栏只有 400px 宽，同样几句话会撑成
       * 九行、把计划时间那几格全顶到折叠线以下。整宽一条是同一句话更便宜的说法。
       */}
      <AutomationLifecycleNotice />
      <div className={cx(styles.body)}>
        <AutomationCompose
          value={value}
          workspaces={props.workspaces}
          models={props.models}
          skills={props.skills}
          summons={props.summons}
          issueOf={issueOf}
          onConfigureModel={props.onConfigureModel}
          onManageSkills={props.onManageSkills}
          patch={patch}
        />
        <AutomationSettings
          value={value}
          connectors={props.connectors}
          timeZones={props.timeZones}
          issueOf={issueOf}
          patch={patch}
        />
      </div>
      <EditorFooter
        blocked={issues.length > 0}
        blockedText={silent ? '请先填写任务名称与提示词，之后即可保存。' : SAVE_BLOCKED}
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
 * 用户按的是这颗钮，眼睛就在这儿。**成功与失败各占一档，且互斥**：一次失败之后屏幕上
 * 不许还留着上一次的"已保存"。两段都是活区（`role="status"` / `role="alert"`），
 * 读屏用户不必回头去找。
 */
function EditorFooter(props: {
  blocked: boolean;
  blockedText: string;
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
        <AutomationSaveReceipt
          saved={props.saved}
          error={props.error}
          blocked={props.blocked}
          blockedText={props.blockedText}
        />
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
        title={props.blocked ? props.blockedText : '保存这条定时任务的配置'}
        onClick={props.onSave}
      >
        保存
      </Button>
    </div>
  );
}
