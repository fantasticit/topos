/**
 * Topos 这一臂：走**命令行的非交互模式**，不另写驱动。
 *
 * 这是 tasks 3.0 的落点，理由在 `packages/topos-cli/README.md` 的「退出码」一节：
 * 那张表本就把「达到最大轮数」单列成码 3，而那恰恰是评测最需要与成功区分开的
 * 一种结局。自己写一个驱动，等于把这条已经被设计过、被测试守着的边界重新实现一遍，
 * 并且大概率把它实现错。
 *
 * 命令行是**子进程**而不是库调用：`--json` 的逐行帧与退出码都是进程边界上的契约，
 * 在进程内直接调 `runCli` 拿不到退出码那一半。
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI_BIN = path.resolve(HERE, '../../../packages/topos-cli/bin/topos.mjs');

/**
 * 跑一次。
 *
 * `TOPOS_MODEL_FILL_USAGE=cache` 是**关于这个端点的一句事实**，不是图省事：
 * 实测该端点不回传缓存写入量，不声明的话每次运行都会以一条与任务毫不相干的
 * 记账错误终止（见 topos-cli README 的协议缺口 3）。
 */
export function runTopos({ prompt, workspace, endpoint, maxTurns, timeoutMs }) {
  const env = {
    ...process.env,
    TOPOS_HOME: workspace.home,
    TOPOS_USER: 'local',
    TOPOS_WORKSPACE: 'eval',
    TOPOS_MODEL_BASE_URL: endpoint.baseUrl,
    TOPOS_MODEL_API_KEY: endpoint.apiKey,
    TOPOS_MODEL: endpoint.model,
    TOPOS_MODEL_FILL_USAGE: 'cache',
    TOPOS_ASCII: '1',
  };
  const args = ['run', prompt, '--json', '--max-turns', String(maxTurns)];
  return collect(
    spawn(process.execPath, [CLI_BIN, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] }),
    timeoutMs,
  );
}

function collect(child, timeoutMs) {
  return new Promise((resolve) => {
    const lines = [];
    const stderr = [];
    let pending = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      pending += chunk;
      const parts = pending.split('\n');
      pending = parts.pop() ?? '';
      lines.push(...parts);
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => stderr.push(chunk));

    child.on('close', (code) => {
      clearTimeout(timer);
      if (pending.trim() !== '') {
        lines.push(pending);
      }
      resolve({
        lines,
        // 超时被杀时退出码是 `null`。**不折成 0，也不折成 1**：把它单列成一个
        // 可辨认的值，报告里"这次是被我们掐死的"才说得出来。
        exitCode: timedOut ? 'timeout' : code,
        stderr: stderr.join(''),
      });
    });
  });
}
