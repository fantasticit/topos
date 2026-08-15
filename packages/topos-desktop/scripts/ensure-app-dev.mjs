import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEV_PORT = 5173;

export function portListening(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    socket.once('connect', () => {
      socket.end();
      resolve(true);
    });
    socket.once('error', () => {
      resolve(false);
    });
  });
}

export async function ensureAppDev() {
  if (await portListening(DEV_PORT)) {
    return;
  }
  const cwd = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const child = spawn('pnpm', ['--filter', '@topos/app', 'dev'], {
    cwd,
    stdio: 'inherit',
  });
  const code = await new Promise((resolve) => {
    child.once('exit', (exitCode) => {
      resolve(exitCode ?? 1);
    });
  });
  if (code !== 0) {
    process.exit(code);
  }
}

const launched =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (launched) {
  void ensureAppDev();
}
