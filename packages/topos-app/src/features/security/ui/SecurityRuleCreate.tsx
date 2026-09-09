/**
 * **在安全中心直接建一条规则**（UX-23）。
 *
 * ## 它补的是什么
 *
 * 此前配得出规则的路只有两条：把一条已有规则复制到另一个作用域
 * （`SecurityRulesPane` 的 `duplicate`），或从一条审计记录派生（`SecurityAuditPane`）。
 * 两条都要求**先撞上一次审批**。用户要的是反过来：事先配好，让那次审批根本不发生。
 *
 * ## 为什么只建「整个工具」这一种
 *
 * `command-pattern` 匹配器要绑一个确切的 `cwd`（匹配时按路径相等判），而只有审批发生的
 * 那一刻才知道是哪个目录。让用户在设置里手打一个工作目录，得到的多半是一条永远匹配不上
 * 的规则——比不提供更糟。通配式那一档留在审批面板里，那里知道目录。
 *
 * ## 为什么整张表跟着高风险开关走
 *
 * 「放开整个工具」是长期授权里最宽的一档，存储层要求先开那个开关
 * （`assertPersistableApprovalRule`）。摆一个填得完、保存必被拒掉的表单，比不摆更糟。
 *
 * command-tool-name: 非数据用法——文件里的 `Bash` 只是输入框的**举例文案**。
 * 工具名在这张表上是用户自己敲进去的自由文本，这里不枚举任何工具名；
 * Windows 上该填 `PowerShell` 的人自己会填。
 */
import { Alert, Button, Input, Select } from 'antd';
import { useState } from 'react';

import type { ApprovalRule } from '@topos/core/protocol';

import type { SecurityPort } from '@/features/security/model/security-port.js';
import { useSecurityOperation } from '@/features/security/application/use-security-operation.js';
import styles from '@/features/security/ui/security-center.module.css';

type Effect = ApprovalRule['effect'];
type Scope = 'user' | 'workspace';
type SandboxMode = 'read-only' | 'workspace-write' | 'danger-full-access';

const EFFECTS: readonly { value: Effect; label: string }[] = [
  { value: 'allow', label: '允许' },
  { value: 'deny', label: '拒绝' },
];

const SCOPES: readonly { value: Scope; label: string }[] = [
  { value: 'workspace', label: '当前工作区' },
  { value: 'user', label: '用户级' },
];

const MODES: readonly { value: SandboxMode; label: string }[] = [
  { value: 'workspace-write', label: '工作区写入' },
  { value: 'read-only', label: '只读' },
  { value: 'danger-full-access', label: '完全访问' },
];

function modeLabel(mode: SandboxMode): string {
  return MODES.find((one) => one.value === mode)?.label ?? mode;
}

/**
 * 保存前摆给用户看的那句话。**说的是"变更后会发生什么"，不是规则对象长什么样**
 * （`rules/user-facing-copy.md`：判据是读完知不知道接下来会发生什么）。
 */
function outcomeOf(effect: Effect, scope: Scope, mode: SandboxMode, tool: string): string {
  const where = scope === 'user' ? '所有工作区' : '当前工作区';
  const what = effect === 'allow' ? '不再询问' : '一律拒绝';
  const name = tool.trim() === '' ? '该工具' : tool.trim();
  return `变更后：${where}内，${modeLabel(mode)}模式下的 ${name} 调用${what}。沙箱边界、拒绝规则与内核拦截不受影响。`;
}

export function SecurityRuleCreate(props: {
  readonly port: SecurityPort;
  readonly allowHighRisk: boolean;
  readonly onSaved: () => Promise<void> | void;
}) {
  const [effect, setEffect] = useState<Effect>('allow');
  const [scope, setScope] = useState<Scope>('workspace');
  const [mode, setMode] = useState<SandboxMode>('workspace-write');
  const [tool, setTool] = useState('');
  const { error, busy, perform } = useSecurityOperation();
  if (!props.allowHighRisk) {
    /*
     * **说明写成一段正文，不用 `Alert`。**
     *
     * 这一页上 `role="alert"` 是留给"刚才那次操作失败了"的——常驻一条信息级横幅会让
     * 那条真错误挤在第二位，而这一页的既有用例正是按"页面上应当只有那一条 alert"写的。
     * 这段话是页面状态，不是一次事件。
     */
    return (
      <p className={styles.ruleCreateOutcome} data-rule-create-locked>
        放开整个工具属于长期授权，需要先在「高级」里开启「高风险长期授权」。
      </p>
    );
  }
  const save = () => {
    if (tool.trim() === '') {
      return;
    }
    void perform(async () => {
      await props.port.saveRule(
        {
          id: `rule-${Date.now().toString(36)}-${Math.random().toString(16).slice(2)}`,
          effect,
          scope,
          matcher: { kind: 'tool', toolId: tool.trim(), sandboxMode: mode },
          enabled: true,
          createdAt: new Date().toISOString(),
        },
        // 用户级允许规则由宿主再要一次确认；这张表把那次确认前置成上面那句"变更后"。
        true,
      );
      setTool('');
      await props.onSaved();
    });
  };
  return (
    <section className={styles.ruleCreate} data-rule-create>
      {error === '' ? null : <Alert type="error" showIcon message={error} />}
      <div className={styles.ruleCreateRow}>
        <label>
          效果
          <Select aria-label="效果" value={effect} options={[...EFFECTS]} onChange={setEffect} />
        </label>
        <label>
          作用域
          <Select aria-label="作用域" value={scope} options={[...SCOPES]} onChange={setScope} />
        </label>
        <label>
          沙箱模式
          <Select aria-label="沙箱模式" value={mode} options={[...MODES]} onChange={setMode} />
        </label>
        <label>
          工具
          <Input
            aria-label="工具"
            value={tool}
            placeholder="例如 Bash"
            onChange={(event) => setTool(event.target.value)}
          />
        </label>
      </div>
      <p className={styles.ruleCreateOutcome} data-rule-outcome>
        {outcomeOf(effect, scope, mode, tool)}
      </p>
      <Button
        className={styles.ruleCreateSubmit ?? ''}
        type="primary"
        loading={busy}
        onClick={save}
      >
        保存规则
      </Button>
    </section>
  );
}
