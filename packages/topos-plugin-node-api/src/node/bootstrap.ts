/**
 * 监督进程在收到 start 前不启动程序，保证 Windows Job 归属建立在任何副作用之前。
 * 保持父进程存活，真实程序退出后由宿主收回整个 Job / 进程组。
 */
export const PROCESS_BOOTSTRAP = `
let child;
process.on('message', (message) => {
  if (message.type !== 'start' || child) return;
  const spawn = require(message.spawnModule);
  child = spawn(message.command, message.args, {
    cwd: message.cwd, env: message.env, windowsHide: true, stdio: [0, 1, 2]
  });
  child.on('error', (error) => process.send({ type: 'exit', code: null, error: error.message }));
  child.on('exit', (code, signal) => process.send({ type: 'exit', code, signal }));
});
process.on('disconnect', () => {
  if (process.platform !== 'win32') {
    try { process.kill(-process.pid, 'SIGKILL'); } catch { process.exit(1); }
  } else { process.exit(1); }
});
`;
