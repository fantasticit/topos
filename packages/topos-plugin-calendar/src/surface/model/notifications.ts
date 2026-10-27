/** 系统通知由宿主注入，插件不认识桌面壳或浏览器权限实现。 */
export interface CalendarNotificationPort {
  deliver(payload: { title: string; body: string }): Promise<boolean>;
  requestPermission(): Promise<boolean>;
}
