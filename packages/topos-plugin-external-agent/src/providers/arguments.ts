import type { ExternalAccess, ProviderTurn } from '../ports.js';
import { randomUUID } from 'node:crypto';

export function claudeArgs(turn: ProviderTurn): string[] {
  const args = [
    '-p',
    '--output-format',
    'stream-json',
    '--include-partial-messages',
    '--verbose',
    '--permission-mode',
    turn.purpose ? 'dontAsk' : claudePermission(turn.access),
    /*
     * **「会弹窗的一律自动拒绝」。** `claude --help` 原话：`none` —— *nobody:
     * anything that would prompt is denied automatically; the permission mode
     * still decides everything else*。缺省是 `host`，而 `-p` 这条路上既没有
     * SDK host、也没给 `--permission-prompt-tool`：回落到 `host` 的结果要么挂着
     * 等一个不会来的答复、要么报错，**都不是"拒绝"**。
     *
     * 权限档只说"什么算越界"，这一格才兑现"越界之后怎么办"。**两格缺一不可**——
     * 把成员执行迁进本插件时这一格被无声丢掉过一次（`main` 的 `agent-delegate.ts`
     * 里它与 `--permission-mode` 成对出现），而当时那条名叫「只读的成员真的只读」
     * 的用例照样是绿的：它断的是 argv 里有没有 `dontAsk`，那是参数拼装层，
     * 而缺陷在进程实际权限层。
     */
    '--permission-prompts',
    'none',
    ...(turn.access?.extraDirs ?? []).flatMap((dir) => ['--add-dir', dir]),
  ];
  if (turn.sessionId !== undefined) {
    args.push('--resume', turn.sessionId);
  }
  if (turn.bridge?.claudeConfigPath && !turn.purpose) {
    args.push('--mcp-config', turn.bridge.claudeConfigPath);
  }
  if (turn.purpose) {
    args.push('--tools', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}');
  }
  if (turn.profile.model !== undefined) {
    args.push('--model', turn.profile.model);
  }
  if (turn.profile.effort !== undefined) {
    args.push('--effort', turn.profile.effort);
  }
  return args;
}

/** 档位 → Claude Code 原生权限档；`-p` 每轮进程与 SDK 持久会话共用（`claude-session.ts`）。 */
export function claudePermission(
  access: ExternalAccess | undefined,
): 'bypassPermissions' | 'auto' | 'acceptEdits' | 'dontAsk' {
  if (access === undefined || access.level === 'full') {
    return 'bypassPermissions';
  }
  if (access.level === 'workspace-write') {
    /*
     * 「自动」档用 Claude Code 原生的 `auto`（SDK 类型 `PermissionMode`，录制
     * `claude-auto-1796132011160.jsonl` 实测被接受）。分类器拿不准要弹窗的：常驻会话里带申请端口时
     * 经 `canUseTool` 出宿主卡（`claude-permission.ts` 的 `claudeAsksHost`）；`-p` 每轮进程与没有
     * 端口的轮次仍由 `--permission-prompts none` 拒掉。
     */
    return access.nativeReview === true ? 'auto' : 'acceptEdits';
  }
  return 'dontAsk';
}

function geminiApproval(access: ExternalAccess | undefined): string {
  if (access === undefined || access.level === 'full') {
    return 'yolo';
  }
  return access.level === 'workspace-write' ? 'auto_edit' : 'plan';
}

export function geminiArgs(turn: ProviderTurn): string[] {
  const args = [
    '--output-format',
    'stream-json',
    '--approval-mode',
    turn.purpose ? 'plan' : geminiApproval(turn.access),
    '--skip-trust',
    ...(turn.access?.extraDirs ?? []).flatMap((dir) => ['--include-directories', dir]),
  ];
  if (turn.sessionId) {
    args.push('--resume', turn.sessionId);
  }
  if (turn.profile.model) {
    args.push('--model', turn.profile.model);
  }
  if (turn.purpose) {
    args.push('--allowed-mcp-server-names', `__topos_summary_${randomUUID()}`);
  }
  return args;
}
