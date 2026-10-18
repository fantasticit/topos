import { AVAILABILITY_LABELS, type Availability } from '../model/types.js';

/**
 * **状态词旁边必须有时刻。**
 *
 * 「可用」这两个字单独摆着，说的是"现在可用"——而这是一句程序说不出口的话：结论来自
 * 上一次实际去问的那一刻，之后用户可能卸载了、换了路径、退了登录。带上时刻，这句话才从
 * 断言变回观测，用户也才判断得了要不要重查。
 *
 * 卡片上摆短的（`09-10 04:12`），悬停与详情里摆全的：一行状态挤不下年份，而排障时要的
 * 恰恰是完整时刻。
 */
export function shortMoment(at: number): string {
  return new Date(at).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function fullMoment(at: number): string {
  return new Date(at).toLocaleString('zh-CN', { hour12: false });
}

export function statusOf(
  enabled: boolean,
  availability: Availability | undefined,
  checking: boolean,
) {
  if (checking) {
    return { label: '检查中', tone: 'active', detail: '正在检查程序版本与认证状态。' };
  }
  if (!enabled) {
    return { label: '已停用', tone: 'muted', detail: '启用并保存后，可在对话中选择此 Agent。' };
  }
  if (!availability) {
    /*
     * **「未检查」从前是句假话**：结论没落盘，每次重开这一页都写「未检查」，而用户
     * 上一分钟才刚查过。落盘之后这句话才重新为真，措辞也跟着改成不含歧义的那一版。
     *
     * 下一步指到**界面上真有的那个位置**：这里没有一颗写着「检查」两个字的按钮，
     * 只有卡片左下角「…」右侧那枚刷新图标（底栏右端是「保存」）。
     */
    return {
      label: '尚未检查',
      tone: 'muted',
      detail: '尚未检测过此程序的版本与登录状态。点击本卡片左下角的刷新按钮开始检查。',
    };
  }
  return {
    label:
      availability.state === 'auth-unknown' ? '待验证' : AVAILABILITY_LABELS[availability.state],
    tone: availability.state === 'ready' ? 'success' : 'warning',
    detail:
      availability.state === 'auth-unknown'
        ? '程序已安装，认证状态尚未确认。请在本机 CLI 完成登录后重试。'
        : AVAILABILITY_LABELS[availability.state],
  };
}
