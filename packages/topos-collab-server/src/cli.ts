#!/usr/bin/env node
import { resolve } from 'node:path';

import { startCollaborationServer } from './http/server.js';
import { createCollaborationStore } from './store/collaboration-store.js';

function option(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index < 0 ? undefined : args[index + 1];
}

async function passwordFromStdin(): Promise<string> {
  if (process.stdin.isTTY) {
    throw new Error('请通过标准输入提供口令；不要把口令写在命令行参数中。');
  }
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks).toString('utf8').trimEnd();
}

async function main(args: readonly string[]): Promise<void> {
  process.umask(0o077);
  const database = option(args, '--database');
  if (database === undefined) {
    throw new Error('请指定 --database 数据库文件路径。');
  }
  const store = createCollaborationStore(resolve(database));
  if (args[0] === 'user' && args[1] === 'create') {
    const email = args[2];
    if (email === undefined) {
      throw new Error('请指定新账号的邮箱。');
    }
    const account = store.createAccount(email, await passwordFromStdin());
    process.stdout.write(`已创建账号：${account.email}\n`);
    store.close();
    return;
  }
  if (args[0] !== 'serve') {
    store.close();
    throw new Error('支持的命令：serve 或 user create。');
  }
  const portText = option(args, '--port') ?? '8787';
  const port = Number(portText);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('端口无效。');
  }
  const host = option(args, '--host') ?? '127.0.0.1';
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
    throw new Error('服务只允许监听本机回环地址；远端访问请配置 TLS 反向代理。');
  }
  const server = await startCollaborationServer(store, { host, port });
  process.stdout.write(`协作服务正在监听 ${server.url}\n`);
  const stop = (): void => {
    void server.close().then(() => {
      store.close();
      process.exit(0);
    });
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

void main(process.argv.slice(2)).catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : '协作服务启动失败。'}\n`);
  process.exitCode = 1;
});
