import { readDisabledCapabilities } from './capability-state.js';
import type { ToposHost } from './host.js';

/**
 * 桌宠目录同样受能力开关约束，不能只在界面上隐藏入口。
 *
 * 停用后返回空目录而不是报错：应用启动时会先读取外观与目录，再收到能力清单；空目录
 * 能让旧客户端安全降级，同时保证宿主不再读取或暴露任何已安装宠物。
 */
export async function listDesktopPetsWhenEnabled(host: ToposHost): Promise<unknown> {
  const disabled = await readDisabledCapabilities(host.process.docs);
  return disabled.has('desktop-pet') ? [] : host.listDesktopPets();
}
