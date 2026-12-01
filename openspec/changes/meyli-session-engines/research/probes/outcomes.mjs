import { existsSync } from 'node:fs';
import { join } from 'node:path';

export function expectedAbort(error, state) {
  const knownAbort =
    error.name === 'AbortError' ||
    ['Claude Code process aborted by user', 'Operation aborted'].includes(error.message);
  return state.requested && state.controller.signal.aborted && knownAbort;
}

export function assertRealtime(c) {
  const state = {
    helperStarted: existsSync(join(c.cwd, 'started')),
    helperExited: existsSync(join(c.cwd, 'exited')),
    helperFinished: existsSync(join(c.cwd, 'finished')),
    observed: c.firstOutputObserved(),
  };
  c.log('realtime-result', state);
  if (!state.helperStarted) {
    throw new Error('辅助程序未启动，实时输出实验前提未满足');
  }
  if (!state.observed || !state.helperFinished) {
    throw new Error('未观察到命令退出前的真实首段输出');
  }
}

export function activeTurn(events, threadId, turnId) {
  const matching = (method) =>
    events.some(
      (m) =>
        m.method === method && m.params?.threadId === threadId && m.params?.turn?.id === turnId,
    );
  return matching('turn/started') && !matching('turn/completed');
}

export function failureReason(error) {
  if (error.message === 'RPC 错误' && typeof error.rpcCode === 'number') {
    const method = [
      'turn/interrupt',
      'turn/start',
      'thread/start',
      'thread/resume',
      'command/exec',
      'initialize',
      'model/list',
      'account/rateLimits/read',
    ].includes(error.method)
      ? error.method
      : '已脱敏请求';
    return `RPC ${method} 被拒绝（code=${error.rpcCode}${error.inactiveTurn ? '，没有活跃回合' : ''}）`;
  }
  const known = new Map([
    ['ERR_PACKAGE_PATH_NOT_EXPORTED', '公开包入口的解析条件不匹配'],
    ['ERR_MODULE_NOT_FOUND', '缺少依赖或已构建的公开入口'],
    ['ENOENT', '缺少依赖或已构建的公开入口'],
    ['PROBE_BUILD_REQUIRED', '请先构建公开依赖包再运行 supervisor 探针'],
  ]);
  if (known.has(error.code)) {
    return known.get(error.code);
  }
  const messages = new Set([
    '其他会话未正常完成',
    'RPC 超时',
    'RPC 错误',
    '服务已退出',
    '预期事件未出现',
    '本机 CLI 不存在',
    '版本读取失败',
    '辅助程序未启动，实时输出实验前提未满足',
    '未观察到命令退出前的真实首段输出',
    '回合尚未进入可中断状态',
    '取消后发生了文件写入',
    '未触发预期的权限取消',
    '取消后进程未退出',
  ]);
  if (messages.has(error.message)) {
    return error.message;
  }
  if (error.name === 'AbortError') {
    return '收到未预期的进程取消';
  }
  return '未分类错误，详细消息已脱敏，请核对录制中的错误结构';
}
