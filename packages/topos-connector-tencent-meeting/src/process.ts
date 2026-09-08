import { spawn } from 'node:child_process';
import { join } from 'node:path';

export interface MeetingExecution {
  binary: string;
  directory: string;
  signal?: AbortSignal | undefined;
  timeout?: number;
  onOutput?: ((chunk: string) => void) | undefined;
}
/** 仅宿主调用；不继承 CLI 配置覆盖项；系统密钥设施由官方 CLI 按独立应用身份管理。 */
export function runMeeting(args: readonly string[], options: MeetingExecution): Promise<string> {
  const env: NodeJS.ProcessEnv = {};
  for (const key of [
    'HOME',
    'USERPROFILE',
    'PATH',
    'SystemRoot',
    'SYSTEMROOT',
    'TEMP',
    'TMP',
    'LOCALAPPDATA',
    'HTTPS_PROXY',
    'HTTP_PROXY',
    'NO_PROXY',
  ]) {
    if (process.env[key]) {
      env[key] = process.env[key];
    }
  }
  Object.assign(env, {
    TMEET_CLI_CONFIG_DIR: options.directory,
    TMEET_CLI_DATA_DIR: join(options.directory, 'data'),
    TMEET_AGENT: 'topos',
    NO_COLOR: '1',
  });
  const signal = AbortSignal.any([
    AbortSignal.timeout(options.timeout ?? 120_000),
    ...(options.signal ? [options.signal] : []),
  ]);
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(options.binary, [...args], {
      env,
      cwd: options.directory,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      signal,
      killSignal: 'SIGKILL',
    });
    let output = '';
    let bytes = 0;
    let overflow = false;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    const consume = (chunk: string, stdout: boolean) => {
      bytes += Buffer.byteLength(chunk);
      if (bytes > 8 * 1024 * 1024) {
        overflow = true;
        child.kill('SIGKILL');
        return;
      }
      if (stdout) {
        output += chunk;
      }
      options.onOutput?.(chunk);
    };
    child.stdout.on('data', (chunk: string) => consume(chunk, true));
    child.stderr.on('data', (chunk: string) => consume(chunk, false));
    child.on('error', () =>
      reject(
        new Error(signal.aborted ? '连接操作已取消或超时。' : '腾讯会议组件启动失败，请重新安装。'),
      ),
    );
    child.on('close', (code) => {
      if (signal.aborted || overflow) {
        reject(new Error('腾讯会议操作已中止或返回内容过大；写入结果可能未知，请先检查外部系统。'));
      } else if (code !== 0) {
        reject(
          new Error(
            '腾讯会议操作未成功，请检查授权和参数后重试；写入前请先确认外部系统的当前结果。',
          ),
        );
      } else {
        resolve(output);
      }
    });
  });
}
