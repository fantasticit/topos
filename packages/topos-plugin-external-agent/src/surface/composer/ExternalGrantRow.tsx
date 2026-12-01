/**
 * **@ 一个 Agent 运行时之后，输入框上方那一条授权行。**
 *
 * 它从前是两行四样东西：一枚工作区芯片、一句「发送即授权本次任务」、一句「发送给 X」、
 * 一枚**同名的**目录标签，外加一枚没有标签的图标钮。三处毛病，一处比一处重：
 *
 *  1. **同一个目录出现两次**（可点的选择器 + 不可点的标签），读者以为有两个目录；
 *  2. **后果说明占着最重的位置**——「发送即授权」是"你按下去会发生什么"，不是标题，
 *     而真正的主语（交给谁、什么范围）在下一行、更轻；
 *  3. **授权的边界一个字都没说**：什么权限、能不能改、管多久。这一格是安全边界
 *     （`design.md` D3：授权那一格照传，不许自动放行），说不清就等于没有。
 *
 * 现在是**一行一句话**：发给谁 · 什么范围 · 什么时候生效、管多久；展开之后才是可改的
 * 那几格。**收起行一律不说路径**——范围才是"能动哪儿"的答案，而路径一旦进了这一行，
 * 就与它上面那一格的工作区名撞成同一个词。路径只在展开态出现，且只出现一次。
 *
 * **这次重做不碰默认给多少**：档位与额外目录来自 `DIRECT_MENTION_GRANT`，那两个常量
 * 与运行时"不给 access 即最宽档"逐字对齐，由 `external-grant.test.ts` 守着。
 */
import { Button } from '@topos/ui/controls.js';
import { CaretDown, ShieldWarning, Sliders, Warning } from '@phosphor-icons/react';
import { useState } from 'react';

import {
  DIRECT_MENTION_GRANT,
  grantScopeDetail,
  grantScopeWord,
  type ExternalGrant,
} from './external-grant.js';
import { GrantRecoveryRow } from './GrantRecoveryRow.js';
import { RecipientDirectory } from './RecipientDirectory.js';
import type { GrantRecovery } from '../entries/use-grant-recovery.js';
import { BRAND_NAME } from '../shared/brand.js';
import type { ComposerRecipients } from './recipients.js';
import styles from './external-grant.module.css';

export interface ExternalGrantRowProps {
  readonly recipients: ComposerRecipients | undefined;
  readonly label: string | undefined;
  /**
   * 这一轮的授权边界。**不给即通过 @ 直接指派那条路径的固定档**——那条路上用户按下
   * 发送就是亲手授权，而运行时给的正是最宽档。团队成员那条路径会把更窄的档位交下来。
   */
  readonly grant?: ExternalGrant | undefined;
  /** 收件人的检查结论要求先恢复（未安装、版本、程序授权、登录等）时，这一行换成恢复态。 */
  readonly recovery?: GrantRecovery | undefined;
}

export function ExternalGrantRow(props: ExternalGrantRowProps) {
  // 目录被锁住是一条用户必须看见的约束，因此那一档开着进场，不等他去点。
  const [open, setOpen] = useState(props.recipients?.projectLocked === true);
  if (props.recipients === undefined || props.label === undefined) {
    return null;
  }
  const { recipients } = props;
  if (props.recovery !== undefined) {
    return <GrantRecoveryRow recovery={props.recovery} onConfigure={recipients.onConfigure} />;
  }
  const grant = props.grant ?? DIRECT_MENTION_GRANT;
  const problem = recipients.status === 'failed' || recipients.problem !== undefined;
  const loading = recipients.status === 'loading';
  const rowState = problem ? 'problem' : (recipients.status ?? 'ready');
  let summary = <GrantSentence agent={props.label} grant={grant} />;
  if (loading) {
    summary = <span>正在读取所选运行时配置…</span>;
  }
  if (problem) {
    summary = <ProblemSentence reason={recipients.problem} />;
  }
  return (
    <div
      className={styles.grant}
      data-external-grant="true"
      data-external-grant-level={grant.level}
      data-external-grant-extra-dirs={String(grant.extraDirs.length)}
      data-external-grant-directory={recipients.project}
      data-external-grant-state={rowState}
      data-external-grant-error={recipients.problem}
      data-external-grant-error-code={recipients.errorCode}
      data-external-grant-open={String(open && !problem)}
    >
      <div className={styles.head}>
        <span className={styles.mark} aria-hidden="true">
          {problem ? <Warning size={13} /> : <ShieldWarning size={13} />}
        </span>
        <span className={styles.summary} data-external-grant-summary="true">
          {summary}
        </span>
        {problem && recipients.onRetry !== undefined ? (
          <Button type="text" size="small" data-external-grant-retry onClick={recipients.onRetry}>
            重新读取
          </Button>
        ) : null}
        {problem || loading ? (
          <ConfigureButton onClick={recipients.onConfigure} />
        ) : (
          <Button
            type="text"
            size="small"
            className={styles.disclose ?? ''}
            data-external-grant-toggle="true"
            aria-expanded={open}
            aria-label="授权范围详情"
            onClick={() => setOpen((value) => !value)}
          >
            <span>{open ? '收起' : '查看并调整'}</span>
            <CaretDown size={13} aria-hidden="true" className={styles.caret} />
          </Button>
        )}
      </div>
      {problem || loading ? null : (
        <div
          className={styles.body}
          data-external-grant-body="true"
          {...(open ? {} : { inert: true })}
        >
          <div className={styles.inner}>
            <GrantFacts recipients={recipients} grant={grant} fixed={props.grant === undefined} />
            <div className={styles.foot}>
              <ConfigureButton onClick={recipients.onConfigure} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function GrantSentence(props: { agent: string; grant: ExternalGrant }) {
  const extras = props.grant.extraDirs.length;
  return (
    <>
      发送后立即授权 <strong>{props.agent}</strong> 执行本次任务，范围为
      <em className={styles.scope}>{grantScopeWord(props.grant.level)}</em>：
      {grantScopeDetail(props.grant.level)}
      {extras === 0 ? null : `另有 ${extras} 个额外目录。`}
      <span className={styles.term}>仅本次任务</span>
    </>
  );
}

function ProblemSentence(props: { reason?: string | undefined }) {
  const messages: Record<string, string> = {
    'profile-missing': '所选运行时档案已不存在，请打开设置重新配置或更换收件人。',
    'profile-disabled': '所选运行时已停用，请打开设置启用或更换收件人。',
    'navigation-failed': '设置入口暂不可用，请重新读取后再次打开。',
  };
  return (
    <>
      {messages[props.reason ?? ''] ??
        '运行时配置读取失败，请重新读取；若问题持续，请打开设置检查。'}
      <span className={styles.term}>尚未发送任务</span>
    </>
  );
}

function ConfigureButton(props: { onClick: () => void }) {
  return (
    <Button
      type="text"
      size="small"
      className={styles.disclose ?? ''}
      data-external-grant-configure="true"
      icon={<Sliders size={13} aria-hidden="true" />}
      onClick={props.onClick}
    >
      Agent 运行时设置
    </Button>
  );
}

function GrantFacts(props: {
  recipients: ComposerRecipients;
  grant: ExternalGrant;
  /** 这一档由指派方式定死，在这里改不了。摆一个改不动的控件比不摆更糟。 */
  fixed: boolean;
}) {
  return (
    <dl className={styles.facts}>
      <Fact term="权限范围">
        <span className={styles.value}>
          {grantScopeWord(props.grant.level)}
          {props.fixed ? <span className={styles.fixed}>由指派方式决定</span> : null}
        </span>
        <span className={styles.hint}>
          {grantScopeDetail(props.grant.level)}
          {props.fixed
            ? '若需要更小的范围，请把该 Agent 配置为团队成员，并在成员配置中设定可访问范围。'
            : ''}
        </span>
      </Fact>
      <Fact term="起始目录">
        <RecipientDirectory recipients={props.recipients} />
        <span className={styles.hint}>
          Git 项目在一份独立副本中开始执行，不改动您当前的未提交修改。
        </span>
      </Fact>
      <Fact term="额外目录">
        <ExtraDirs dirs={props.grant.extraDirs} />
      </Fact>
      <Fact term="有效期">
        <span className={styles.value}>仅本次任务</span>
        <span className={styles.hint}>
          {`更换 Agent、程序路径、模型或起始目录后需要重新授权；退出${BRAND_NAME}后失效。自动执行与其他 Agent 的委派不继承这次授权。`}
        </span>
      </Fact>
    </dl>
  );
}

function Fact(props: { term: string; children: import('react').ReactNode }) {
  return (
    <div className={styles.fact}>
      <dt className={styles.factTerm}>{props.term}</dt>
      <dd className={styles.factValue}>{props.children}</dd>
    </div>
  );
}

function ExtraDirs(props: { dirs: readonly string[] }) {
  if (props.dirs.length === 0) {
    return <span className={styles.value}>无</span>;
  }
  return (
    <span className={styles.value} data-external-grant-extra-list="true">
      {props.dirs.map((dir) => (
        <span key={dir} className={styles.path} title={dir}>
          {dir}
        </span>
      ))}
    </span>
  );
}
