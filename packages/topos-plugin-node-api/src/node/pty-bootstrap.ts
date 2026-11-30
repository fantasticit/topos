/** 原生扩展只在隔离进程加载；父进程先建立进程组 / Job，再发送启动参数。 */
export const PTY_BOOTSTRAP = `
const fs = require('node:fs');
const path = require('node:path');
const fail = (code) => { throw Object.assign(new Error(code), { code }); };
let child;
let stopped = false;
const send = (message) => { if (process.connected) process.send(message); };
const stop = () => {
  if (stopped) return;
  stopped = true;
  if (child) {
    if (process.platform !== 'win32') {
      try { process.kill(-child.pid, 'SIGKILL'); } catch {}
    }
    try { child.kill(); } catch {}
  }
};
process.on('message', (message) => {
  try {
    if (message.type === 'start' && !child) {
      try {
        if (!fs.statSync(message.cwd).isDirectory()) throw new Error();
        fs.accessSync(message.cwd, fs.constants.R_OK | fs.constants.X_OK);
      } catch { fail('PROCESS_CWD_UNAVAILABLE'); }
      try {
        if (!fs.statSync(message.command).isFile()) throw new Error();
        fs.accessSync(message.command, fs.constants.X_OK);
      } catch { fail('PROCESS_EXECUTABLE_UNAVAILABLE'); }
      const pty = require(message.module);
      if (process.platform !== 'win32') {
        const lib = path.dirname(require.resolve(message.module));
        const native = require(path.join(lib, 'utils.js')).loadNativeModule('pty');
        const helper = path.resolve(lib, native.dir, 'spawn-helper')
          .replace('app.asar', 'app.asar.unpacked')
          .replace('node_modules.asar', 'node_modules.asar.unpacked');
        try {
          if (!fs.statSync(helper).isFile()) throw new Error();
        } catch { fail('PTY_COMPONENT_MISSING'); }
        try { fs.accessSync(helper, fs.constants.X_OK); }
        catch { fail('PTY_COMPONENT_NOT_EXECUTABLE'); }
      }
      child = pty.spawn(message.command, message.args, {
        name: 'xterm-256color', cols: message.columns, rows: message.rows,
        cwd: message.cwd, env: { ...message.env, TERM: 'xterm-256color' }
      });
      child.onData((text) => process.stdout.write(text));
      child.onExit((exit) => send({ type: 'exit', code: exit.exitCode,
        ...(exit.signal ? { signal: String(exit.signal) } : {}) }));
      send({ type: 'ready', pid: child.pid });
      return;
    }
    if (message.type === 'stop') { stop(); process.exit(0); }
    if (!child || stopped) throw new Error('交互进程已关闭，请重试。');
    if (message.type === 'write') child.write(message.text);
    if (message.type === 'resize') child.resize(message.columns, message.rows);
    if (message.type === 'interrupt') child.write('\\u0003');
    if (message.type === 'end') child.write('\\u0004');
    send({ type: 'ack', id: message.id });
  } catch (error) {
    send({ type: 'failure', error: error.message, code: error.code });
    stop();
    process.exitCode = 1;
    process.disconnect();
  }
});
process.on('disconnect', () => { stop(); process.exit(1); });
`;
