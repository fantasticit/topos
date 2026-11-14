/* global process, __dirname */
/* eslint no-redeclare: ["error", { "builtinGlobals": false }] */
// generated-by: sumi update
// 此资产不依赖 node_modules，允许新 worktree 安装依赖后恢复正常守卫。
async function readInput() {
  const { clearTimeout, setTimeout } = await import('node:timers');
  return new Promise((done) => {
    let raw = '';
    const finish = () => {
      clearTimeout(timer);
      process.stdin.destroy();
      done(raw);
    };
    const timer = setTimeout(finish, 5000);
    process.stdin.setEncoding('utf8');
    process.stdin
      .on('end', finish)
      .on('error', finish)
      .on('data', (chunk) => {
        raw += chunk;
        if (raw.length > 1024 * 1024) return finish();
        try {
          JSON.parse(raw);
          finish();
        } catch {
          // 完整 JSON 到达前继续读取，宿主可以保持 stdin 打开。
        }
      });
  });
}

function simpleWords(command) {
  // 动态与复合 shell 输入在无依赖状态下一律拒绝。
  if (typeof command !== 'string' || /[\n\r;&|<>`$%!\\(){}]/.test(command)) return null;
  const parts = command.trim().match(/'[^']*'|"[^"]*"|[^\s'"]+/g);
  if (!parts || parts.join(' ').replace(/\s+/g, ' ') !== command.trim().replace(/\s+/g, ' ')) return null;
  // shell 展开可能把文件名变成 --output / --pre 等选项；只保留完整引号内的字面参数。
  const quoted = (part) => part.startsWith("'") || part.startsWith('"');
  if (parts.some((part) => !quoted(part) && /[*?[\]~]/.test(part))) return null;
  return parts.map((part) => part.replace(/^(['"])(.*)\1$/, '$2'));
}

function allowedCommand(command) {
  const words = simpleWords(command);
  if (!words) return false;
  const [program, operation, ...args] = words;
  if (allowedRecovery(words)) return true;
  if (['pnpm', 'npm', 'yarn', 'bun'].includes(program)) {
    if (['install', 'add'].includes(operation)) return true;
    if (operation === 'i') return ['pnpm', 'npm'].includes(program);
    return program === 'npm' && operation === 'ci';
  }
  if (['pwd', 'ls', 'cat', 'head', 'tail', 'wc'].includes(program)) return true;
  if (program === 'rg') return !words.some((word) => /^--(?:pre|pre-glob|hostname-bin)(?:=|$)/.test(word));
  if (program !== 'git') return false;
  if (allowedGitRecovery(operation, args)) return true;
  if (words.some((word) => /^--(?:output|ext-diff|textconv|exec-path|config-env)(?:=|$)/.test(word))) return false;
  if (operation === 'branch') return args.length === 1 && args[0] === '--show-current';
  return ['status', 'diff', 'log', 'show', 'ls-files', 'ls-tree', 'rev-parse'].includes(operation);
}

function allowedGitRecovery(operation, args) {
  const ref = (value) => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._/~^-]*$/.test(value);
  if (['merge', 'rebase', 'revert', 'cherry-pick', 'am'].includes(operation)) return args.length === 1 && args[0] === '--abort';
  if (operation === 'switch') return args.length === 1 && (ref(args[0]) || args[0] === '-');
  if (operation === 'checkout') {
    const separator = args.indexOf('--');
    const target = separator === 0 || (separator === 1 && ref(args[0]));
    if (separator >= 0) return target && args.length > separator + 1;
    return args.length === 1 && (ref(args[0]) || args[0] === '-');
  }
  if (operation === 'reset') {
    const separator = args.indexOf('--');
    const options = separator < 0 ? args : args.slice(0, separator);
    if (separator >= 0 && args.length <= separator + 1) return false;
    let mode = false;
    let target = false;
    return options.every((arg) => {
      if (['--hard', '--mixed', '--soft', '--keep', '--merge'].includes(arg) && !mode) return (mode = true);
      if (ref(arg) && !target) return (target = true);
      return false;
    });
  }
  if (operation !== 'restore') return false;
  let paths = 0;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--') return args.length > index + 1;
    if (['--staged', '--worktree', '-S', '-W'].includes(arg)) continue;
    if (arg === '--source' || arg === '-s') {
      if (!ref(args[++index])) return false;
    } else if (arg.startsWith('--source=')) {
      if (!ref(arg.slice('--source='.length))) return false;
    } else if (arg.startsWith('-')) return false;
    else paths++;
  }
  return paths > 0;
}

function allowedRecovery(words) {
  let args = words;
  if (
    args[0] === 'node' &&
    /^(?:\.\/)?(?:node_modules\/(?:@fantasticit\/sumi|@sumi\/cli)\/dist\/bin\.js|control\/bin\/sumi\.cjs)$/.test(args[1] ?? '')
  )
    args = args.slice(2);
  else if (args[0] === 'sumi') args = args.slice(1);
  else if (['pnpm', 'npm', 'yarn', 'bun'].includes(args[0]) && args[1] === 'exec' && args[2] === 'sumi') args = args.slice(3);
  else return false;
  if (args[0] === 'vendor') {
    const options = args.slice(1).filter((arg) => arg !== '--json');
    const namedPackage = options.length === 2 && ['@fantasticit/sumi', '@sumi/cli'].includes(options[1]);
    return options[0] === '--dependency' && (options.length === 1 || namedPackage);
  }
  if (['--version', 'version'].includes(args[0])) return args.length === 1 || (args.length === 2 && args[1] === '--json');
  if (args[0] === 'update') return args.slice(1).every((arg) => ['--check', '--json', '--plan'].includes(arg));
  return args[0] === 'doctor' && args.slice(1).every((arg) => ['--json'].includes(arg));
}

function allowedInput(raw, projectRoot, { resolve, dirname, basename, realpathSync }) {
  try {
    const input = JSON.parse(raw);
    if (['Read', 'Glob', 'Grep'].includes(input.tool_name)) return true;
    const patchTool = ['apply_patch', 'functions.apply_patch'].includes(input.tool_name);
    const data =
      typeof input.tool_input === 'string' ? (patchTool ? { patch: input.tool_input } : JSON.parse(input.tool_input)) : input.tool_input;
    const shellTool = ['Bash', 'Shell', 'exec_command', 'functions.exec_command'].includes(input.tool_name);
    {
      const root = realpathSync(projectRoot);
      const cwd = typeof input.cwd === 'string' ? resolve(root, input.cwd) : process.cwd();
      const base = typeof data?.workdir === 'string' ? resolve(cwd, data.workdir) : cwd;
      const configPath = (path) => {
        if (typeof path !== 'string') return false;
        const absolute = resolve(base, path);
        const canonical = resolve(realpathSync(dirname(absolute)), basename(absolute));
        return ['control/config.yaml', 'sumi.config.yaml'].some((file) => canonical === resolve(root, file));
      };
      if (['Edit', 'Write', 'MultiEdit', 'StrReplace'].includes(input.tool_name)) return configPath(data?.file_path);
      if (patchTool) {
        const patch = data?.patch ?? data?.input ?? data?.command;
        if (typeof patch !== 'string' || /^\*\*\* (?:Delete|Move)/m.test(patch)) return false;
        const paths = [...patch.matchAll(/^\*\*\* (?:Add|Update) File: (.+)$/gm)].map((match) => match[1]);
        return paths.length > 0 && paths.every(configPath);
      }
    }
    if (!shellTool) return false;
    return allowedCommand(data?.command ?? data?.cmd);
  } catch {
    return false;
  }
}

function diagnosticLine(value) {
  const lines = String(value)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const header = lines.find((line) => /^(?:\w*Error):/.test(line));
  const message = header || lines.find((line) => !/^at |^Node\.js |^\^/.test(line)) || 'Sumi hook 运行失败';
  return message
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function main() {
  const { spawnSync } = await import('node:child_process');
  const { existsSync, realpathSync } = await import('node:fs');
  const { resolve, dirname, basename } = await import('node:path');
  const configRecovery = process.argv[2] === '--recover-config';
  const recovery = process.argv[2] === '--recover' || configRecovery;
  const original = recovery ? JSON.parse(process.argv[3]) : process.argv.slice(2);
  let host = recovery ? original[2] : process.argv[4];
  const entry = recovery ? process.argv[4] : process.argv[5];
  const raw = await readInput();
  const input = (() => {
    try {
      const value = JSON.parse(raw);
      return value && typeof value === 'object' ? value : {};
    } catch {
      return {};
    }
  })();
  const detectedHost =
    input.sumi_host ?? (input.conversation_id || input.cursor_version ? 'cursor' : input.thread_id || input.turn_id ? 'codex' : 'claude');
  host = ['claude', 'codex', 'cursor'].includes(host) ? host : detectedHost;
  const runtime = recovery ? null : resolve(__dirname, '../..', entry);
  const projectRoot = recovery ? process.cwd() : resolve(__dirname, '../..');
  const notification =
    original[0] === 'hook' &&
    [
      'session-start',
      'subagent-start',
      'post-compact',
      'model-switch',
      'user-prompt',
      'after-tool',
      'stop',
      'agent-session-start',
      'agent-subagent-start',
      'agent-user-prompt',
      'agent-after-edit',
      'agent-after-read',
      'agent-stop',
      'routed-receipt',
    ].includes(original[1]);
  let failure = recovery ? process.argv[6] : '';
  if (runtime && existsSync(runtime)) {
    const child = spawnSync(process.execPath, [runtime, ...original.slice(0, 3)], {
      input: raw,
      encoding: 'utf8',
      maxBuffer: 1024 * 1024,
      windowsHide: true,
      timeout: notification ? 125000 : 15000,
      killSignal: 'SIGKILL',
    });
    let invalidProtocol = false;
    if (child.status === 0 && child.stdout?.trim()) {
      try {
        const output = JSON.parse(child.stdout);
        invalidProtocol = !output || typeof output !== 'object' || Array.isArray(output);
      } catch {
        invalidProtocol = true;
      }
    }
    const crashed = /\n\s+at /.test(child.stderr ?? '');
    // Cursor 的正常拒绝在退出 0 的 JSON 中；退出 2 的明确策略拒绝继续保留。
    const completed = child.status === 0 || child.status === 2;
    const valid = !child.error && !invalidProtocol && !crashed;
    if (completed && valid) {
      process.stdout.write(child.stdout ?? '');
      process.stderr.write(child.stderr ?? '');
      process.exitCode = child.status ?? 2;
      return;
    }
    failure = invalidProtocol
      ? 'hook 输出协议未被识别'
      : child.error?.code === 'ETIMEDOUT'
        ? 'hook 运行超时'
        : child.stderr || `hook 运行失败（退出码 ${child.status ?? child.signal}）`;
  }
  const allow = allowedInput(raw, projectRoot, { resolve, dirname, basename, realpathSync });
  const detail =
    runtime && !existsSync(runtime)
      ? `缺少项目依赖 ${entry}，请先在仓库根目录安装依赖`
      : failure || 'Sumi runtime 与项目锁定或 hook 协议不兼容';
  const config = existsSync(resolve(projectRoot, 'control/config.yaml'))
    ? 'control/config.yaml'
    : existsSync(resolve(projectRoot, 'sumi.config.yaml'))
      ? 'sumi.config.yaml'
      : 'control/config.yaml';
  const reason = `${diagnosticLine(detail)}；请在仓库根目录执行 pnpm install，然后 node ./${entry || 'node_modules/@fantasticit/sumi/dist/bin.js'} vendor --dependency、update；可直接编辑项目配置或 git checkout -- ${config} 恢复`;
  const notificationEvent = [
    'SessionStart',
    'sessionStart',
    'PostModelSwitch',
    'postModelSwitch',
    'Stop',
    'PostToolUse',
    'PostToolUseFailure',
    'postToolUse',
    'afterFileEdit',
    'afterShellExecution',
    'UserPromptSubmit',
    'SubagentStart',
    'subagentStart',
    'PostCompact',
    'postCompact',
    'beforeSubmitPrompt',
    'stop',
  ].includes(input.hook_event_name);
  const declaredNotification = recovery && process.argv[5] === 'notification';
  const unifiedTool = original[0] === 'hook' && ['before-tool', 'context-before-edit'].includes(original[1]);
  const knownTool = unifiedTool || original[0] === 'context-before-edit';
  const legacyNotification = !knownTool && notificationEvent;
  process.stderr.write(`${reason}\n`);
  if (notification || declaredNotification || legacyNotification) {
    return;
  }
  if (host === 'cursor') {
    process.stdout.write(
      JSON.stringify(allow ? { permission: 'allow' } : { permission: 'deny', user_message: reason, agent_message: reason }),
    );
    return;
  }
  if (!allow) {
    process.stdout.write(
      JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }),
    );
    process.exitCode = 2;
  }
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 2;
});
