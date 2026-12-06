import type { ConnectorPort } from '../model/connector-port.js';
import { Radio, Select, Tooltip } from 'antd';
import { Input, Switch } from '@topos/ui/controls.js';
import { useState, type ReactNode } from 'react';

import { cx } from '@topos/ui/shared/lib/cx.js';
import {
  AUTOMATION_APPROVED_MODE_FIELD,
  AUTOMATION_APPROVED_MODE_OPTIONS,
  type AutomationDraft,
  type AutomationIssue,
  type AutomationIssueField,
} from '../model/automation-draft.js';
import { defaultTimeZones } from '../model/automation-time.js';
import { AutomationDate, AutomationField, AutomationIssueText } from './AutomationField.js';
import { timeZoneLabel } from './time-zone-label.js';
import { AutomationSchedule } from './AutomationSchedule.js';
import { ConnectorDeliveryField } from './ConnectorDeliveryField.js';
import styles from './automation-editor.module.css';

type Patch = (next: Partial<AutomationDraft>) => void;
type IssueOf = (field: AutomationIssueField) => AutomationIssue | undefined;

/**
 * 编辑页右边那一栏：**这条任务什么时候跑、能做什么**。
 *
 * 分成几块，每块一个标题——它们是并列的决定，不是一串表单行。左边那一栏是正文，
 * 这里是正文的属性；两栏并排之后这张表从一屏半压回一屏，而**一格都没有被折叠掉**。
 */
export function AutomationSettings(props: {
  value: AutomationDraft;
  connectors?: ConnectorPort | undefined;
  timeZones?: readonly string[] | undefined;
  issueOf: IssueOf;
  patch: Patch;
  timing?: 'only' | 'omit';
  permission?: 'omit';
  /** 触发方式选 Webhook 时那一区（见 `AutomationSchedule`）。 */
  webhook?: ReactNode;
}) {
  const { value, issueOf, patch } = props;
  const timing = <AutomationTimingFields {...props} compact={props.timing === 'only'} />;
  if (props.timing === 'only') {
    return timing;
  }
  return (
    <div className={cx(styles.rail)}>
      {props.timing === 'omit' ? null : timing}

      {props.permission === 'omit' ? null : (
        <RailBlock title={AUTOMATION_APPROVED_MODE_FIELD}>
          <ApprovedModeField value={value} issue={issueOf('approvedMode')} patch={patch} />
          <AutomationNetworkRead value={value} patch={patch} />
        </RailBlock>
      )}

      <RailBlock title="运行">
        <SwitchRow
          label="启用"
          hint="停用后保留配置，暂停后续计划。"
          field="enabled"
          hook="data-automation-enabled-switch"
          checked={value.enabled}
          onChange={(enabled) => {
            patch({ enabled });
          }}
        />
        <AutomationField
          label="宽限窗（秒）"
          hint="延迟不超过此时长仍可执行，超出后跳过。"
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
        <ConnectorDeliveryField
          port={props.connectors}
          workspaceId={value.workspaceId}
          value={value.deliveryTarget}
          onChange={(deliveryTarget) => patch({ deliveryTarget })}
        />
      </RailBlock>
    </div>
  );
}

export function AutomationNetworkRead({ value, patch }: { value: AutomationDraft; patch: Patch }) {
  return (
    <SwitchRow
      label={NETWORK_READ_LABEL}
      hint="允许读取公开网页，不登录或提交表单。"
      help={NETWORK_READ_HINTS.join('\n\n')}
      field="networkRead"
      hook="data-automation-network-read-switch"
      checked={value.networkRead}
      onChange={(networkRead) => patch({ networkRead })}
    />
  );
}

function AutomationTimingFields(props: {
  compact: boolean;
  value: AutomationDraft;
  timeZones?: readonly string[] | undefined;
  issueOf: IssueOf;
  patch: Patch;
  webhook?: ReactNode;
}) {
  const zone = (
    <TimeZoneField
      value={props.value}
      zones={props.timeZones}
      issue={props.issueOf('timeZone')}
      patch={props.patch}
    />
  );
  const schedule = (
    <AutomationSchedule
      value={props.value}
      issueOf={props.issueOf}
      onPatch={props.patch}
      webhook={props.webhook}
    />
  );
  // Webhook 没有时间窗口：时区与生效区间对它不起作用，不摆出来。
  if (props.value.triggerKind === 'webhook') {
    return <RailBlock title={props.compact ? '执行计划' : '执行时间'}>{schedule}</RailBlock>;
  }
  return (
    <RailBlock title={props.compact ? '执行计划' : '执行时间'}>
      {props.compact ? schedule : zone}
      {props.compact ? zone : schedule}
      <EffectiveRangeField value={props.value} issueOf={props.issueOf} patch={props.patch} />
    </RailBlock>
  );
}

/**
 * 「允许读取网页」与它的三段说明（裁决见 `topos-automation-network-read` design §3.4、§6.3）：
 * 能做什么与不能做什么、为什么要慎重、什么时候不起作用。开与关**不换说明**，状态只由开关表达。
 */
const NETWORK_READ_LABEL = '允许读取网页';
const NETWORK_READ_HINTS = [
  '开启后，任务运行时可以打开公开网页、进行网络搜索来查阅资料，无需逐次确认。它只读取内容，不会登录账户或提交表单。',
  '网页中可能夹带误导性的指令，而任务访问的网址会被对方网站收到，工作区中的信息因此有可能随网址被带出。请仅为确实需要联网查资料的任务开启。',
  '此项仅在审批模式为「标准」时起作用：「严格」下仍会拒绝，「自主」下本就允许。审批模式可在「设置 → 安全中心」中查看和更改。',
] as const;

function RailBlock(props: { title: string; children: React.ReactNode }) {
  return (
    <section className={cx(styles.railBlock)}>
      <h3 className={cx(styles.railTitle)}>{props.title}</h3>
      {props.children}
    </section>
  );
}

/**
 * 一行开关：名字在左、一句话在下、开关在右。
 *
 * 开关这一类控件的标题与说明**必须与开关同处一行**，否则用户要在两个方向上找对应关系。
 */
function SwitchRow(props: {
  label: string;
  /** 一句或几段说明；几段时逐段成行。 */
  hint: string | readonly string[];
  help?: string;
  field: string;
  hook: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className={cx(styles.switchRow)} data-automation-field={props.field}>
      <div className={cx(styles.switchSay)}>
        <span className={cx(styles.label)}>
          {props.label}
          {props.help ? (
            <Tooltip
              trigger={['hover', 'focus']}
              title={<span style={{ whiteSpace: 'pre-line' }}>{props.help}</span>}
            >
              <button type="button" className={cx(styles.help)} aria-label={`${props.label}说明`}>
                说明
              </button>
            </Tooltip>
          ) : null}
        </span>
        {typeof props.hint === 'string' ? (
          <span className={cx(styles.hint)}>{props.hint}</span>
        ) : (
          <div className={cx(styles.switchHints)}>
            {props.hint.map((line) => (
              <span key={line} className={cx(styles.hint)}>
                {line}
              </span>
            ))}
          </div>
        )}
      </div>
      <Switch
        {...{ [props.hook]: 'true' }}
        aria-label={props.label}
        checked={props.checked}
        onChange={props.onChange}
      />
    </div>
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
    <>
      <p className={cx(styles.hint)}>无人值守运行仅使用以下权限，无法临时请求授权。</p>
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
                {option.value === 'read-only'
                  ? '只读取文件，不修改内容。'
                  : '可在工作区与临时目录内修改文件。'}
                <Tooltip trigger={['hover', 'focus']} title={option.detail}>
                  <button
                    type="button"
                    className={cx(styles.help)}
                    aria-label={`${option.label}说明`}
                  >
                    详情
                  </button>
                </Tooltip>
              </p>
            </div>
          ))}
        </div>
      </Radio.Group>
      <AutomationIssueText issue={props.issue} />
    </>
  );
}

/**
 * 生效日期区间。
 *
 * ## 为什么前面有一个开关
 *
 * 「始终生效」是绝大多数任务的答案，而它此前要靠**两格空日期**表达——一个用户读不出
 * 结论的形态（两格空的日历，谁知道是"没设"还是"忘了设"）。开关把那个结论摆到明处：
 * 关着就是始终生效，打开才有区间要填。关上时把两端清空，因为那正是"不设区间"的意思。
 *
 * **开关的初值由值决定**：一份已经带着区间的任务打开时它是开的，包括那个区间被手工
 * 改坏的情形——否则那条反馈会指着一格屏幕上根本不存在的控件。
 *
 * ## 它交出来的是**日历上的一天**，不是一个时刻
 *
 * 换算只经 `pickerDateOf` / `pickedDateTextOf` 这一对（民用字段进、民用字段出，
 * 一次都不碰 epoch）。这一格与「时区」那一格因此互不相干：日子由用户在这里指，
 * 那一天按哪里的钟点开始由 `task.timeZone` 说了算。
 */
function EffectiveRangeField(props: { value: AutomationDraft; issueOf: IssueOf; patch: Patch }) {
  const { value, issueOf, patch } = props;
  const [ranged, setRanged] = useState(value.fromDate !== '' || value.untilDate !== '');
  const open = ranged || value.fromDate !== '' || value.untilDate !== '';
  return (
    <div className={cx(styles.section)}>
      <SwitchRow
        label="设置生效区间"
        hint="关闭时始终生效。"
        field="effective-range"
        hook="data-automation-range-switch"
        checked={open}
        onChange={(next) => {
          setRanged(next);
          if (!next) {
            patch({ fromDate: '', untilDate: '' });
          }
        }}
      />
      {!open ? null : (
        <>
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
        </>
      )}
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
      hint="按所选时区执行，括号内为当前时差；夏令时会自动调整。"
      issue={props.issue}
    >
      <Select
        data-automation-timezone="true"
        aria-label="时区"
        showSearch
        placeholder="选择一个时区"
        value={current === '' ? undefined : current}
        optionFilterProp="label"
        options={zones.map((zone) => ({ value: zone, label: timeZoneLabel(zone) }))}
        onChange={(next: string | undefined) => {
          props.patch({ timeZone: next ?? '' });
        }}
      />
    </AutomationField>
  );
}
