import { spawn } from 'node:child_process';

const OUTPUT_LIMIT = 8 * 1024 * 1024;

function collectLines(onLine) {
  let parts = [];
  let size = 0;
  let skipped = 0;

  function finishLine() {
    if (size > OUTPUT_LIMIT) {
      skipped++;
    } else if (size > 0) {
      onLine(Buffer.concat(parts, size).toString('utf8'));
    }
    parts = [];
    size = 0;
  }

  return {
    push(chunk) {
      let start = 0;
      while (start < chunk.length) {
        const newline = chunk.indexOf(10, start);
        const end = newline === -1 ? chunk.length : newline;
        size += end - start;
        if (size <= OUTPUT_LIMIT) {
          parts.push(chunk.subarray(start, end));
        } else {
          parts = [];
        }
        if (newline === -1) {
          break;
        }
        finishLine();
        start = end + 1;
      }
    },
    finish() {
      finishLine();
      return skipped;
    },
  };
}

export function runProcess(
  command,
  args,
  { cwd, env, input = '', timeoutMs = 300_000, excludedMs, queueMs = excludedMs, onStdoutLine },
) {
  return new Promise((resolve) => {
    const group = process.platform !== 'win32';
    const child = spawn(command, args, {
      cwd,
      env,
      detached: group,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const startedAt = performance.now();
    const stdout = [];
    const lines = onStdoutLine === undefined ? undefined : collectLines(onStdoutLine);
    let bytes = 0;
    let stderrBytes = 0;
    let reason;

    function stop(why) {
      if (reason !== undefined) {
        return;
      }
      reason = why;
      try {
        if (child.pid !== undefined) {
          if (group) {
            process.kill(-child.pid, 'SIGKILL');
          } else {
            child.kill('SIGKILL');
          }
        }
      } catch (error) {
        if (error.code !== 'ESRCH') {
          reason = 'kill-error';
        }
      }
    }

    function expire() {
      const remaining = timeoutMs - (performance.now() - startedAt - (excludedMs?.() ?? 0));
      if (remaining <= 0) {
        stop('timeout');
      } else {
        timer = setTimeout(expire, Math.min(1000, remaining));
      }
    }
    let timer = setTimeout(expire, Math.max(1, timeoutMs));
    child.on('error', (error) => {
      reason = error.code === 'ENOENT' ? 'executable-missing' : 'spawn-error';
    });
    child.stdout.on('data', (chunk) => {
      if (lines !== undefined) {
        lines.push(chunk);
        return;
      }
      bytes += chunk.length;
      if (bytes > OUTPUT_LIMIT) {
        stop('output-limit');
      } else {
        stdout.push(chunk);
      }
    });
    child.stderr.on('data', (chunk) => {
      stderrBytes += chunk.length;
      if (lines === undefined && stderrBytes > OUTPUT_LIMIT) {
        stop('output-limit');
      }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
    child.on('close', (exitCode) => {
      clearTimeout(timer);
      resolve({
        stdout: Buffer.concat(stdout).toString('utf8'),
        exitCode,
        reason,
        wallMs: Math.round(performance.now() - startedAt),
        ...(lines === undefined ? {} : { stdoutSkippedLines: lines.finish(), stderrBytes }),
        ...(queueMs ? { queueMs: Math.round(queueMs()) } : {}),
      });
    });
  });
}
