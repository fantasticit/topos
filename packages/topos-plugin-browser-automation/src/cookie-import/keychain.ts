/**
 * 从 macOS 钥匙串取浏览器的「Safe Storage」口令（U29）。
 *
 * 用系统自带的 `/usr/bin/security`，不经 shell。系统会弹出授权窗口，由用户决定允许与否；
 * 用户拒绝、超时或没有这一项都以不带细节的错误收场。口令只以字节交还调用方，
 * 不写日志、不进错误信息（子进程的输出与错误一概丢弃）。
 */
import { execFile } from 'node:child_process';

const SECURITY = '/usr/bin/security';
/** 等用户在系统授权窗口里作答的上限。 */
const KEYCHAIN_TIMEOUT_MS = 3 * 60_000;

export type ReadKeychain = (service: string, account: string) => Promise<Buffer>;

export const readKeychainPassword: ReadKeychain = (service, account) =>
  new Promise((resolve, reject) => {
    execFile(
      SECURITY,
      ['find-generic-password', '-w', '-s', service, '-a', account],
      { encoding: 'buffer', timeout: KEYCHAIN_TIMEOUT_MS, windowsHide: true },
      (error, stdout) => {
        if (error !== null) {
          reject(new Error('KEYCHAIN_UNAVAILABLE'));
          return;
        }
        // 输出末尾带一个换行。
        const end = stdout.length > 0 && stdout[stdout.length - 1] === 0x0a ? -1 : undefined;
        const password = Buffer.from(stdout.subarray(0, end));
        stdout.fill(0);
        if (password.length === 0) {
          reject(new Error('KEYCHAIN_UNAVAILABLE'));
          return;
        }
        resolve(password);
      },
    );
  });
