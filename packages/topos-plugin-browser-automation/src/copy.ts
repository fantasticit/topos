/**
 * 本插件给用户看的文字。逐字取自本 change `design.md` §7.4 与 §13.1 的已批文字清单，括号里是
 * 清单编号；清单之外的句子不得写在这里。
 */

/** 插件名、设置页标题（1）。 */
export const SETTINGS_TITLE = '浏览器自动化';

/** 插件说明（2）；设置页左栏那一格与表头下的一行说明也用它。 */
export const PLUGIN_DESCRIPTION = '让梅莉在独立的浏览器中打开网页、阅读内容并完成操作。';

/** 工具行标题（3）。 */
export const TOOL_TITLE = '操作浏览器';

/** 工具结果·拒填（14）。 */
export const FIELD_NOT_FILLED = '本次输入未执行：该输入框用于密码或验证码，需要由用户本人填写。';

/** 工具结果·离站（15）。 */
export function leftSiteNote(site: string): string {
  return `页面已跳转到 ${site}，该网站尚未授权，内容未返回。`;
}

/**
 * 对话右侧实时画面页签的标题（U30）：用插件名（1）。初稿页签头写「浏览器」，但那是平台也在用的
 * 通用词，作插件界面标题会被平台中立词表守卫判为插件显示名，所以不用。
 */
export const LIVE_TITLE = SETTINGS_TITLE;

/** 接管卡·标题（16）。 */
export const HANDOFF_TITLE = '需要您在浏览器中完成操作';

/** 接管卡·按钮：已完成（17）。 */
export const HANDOFF_DONE = '已完成，继续';

/** 接管卡·按钮：取消（18）。 */
export const HANDOFF_CANCEL = '取消';

/** 接管卡·说明（20）。 */
export const HANDOFF_INSTRUCTION = '请在浏览器窗口中完成登录或验证，完成后回到此处继续。';

/** 接管卡·网站（21）的前半句；接管卡上站点要换成等宽字，单独取用。 */
export const HANDOFF_SITE_LABEL = '网站：';

/** 接管卡·网站（21）。 */
export function handoffSiteLine(site: string): string {
  return `${HANDOFF_SITE_LABEL}${site}`;
}

/** 工具行·用户取消接管（22）。 */
export const HANDOFF_CANCELLED = '您已取消在浏览器中的操作，本步骤未继续。';

/** 工具行·接管等待超时（23）。 */
export const HANDOFF_TIMED_OUT =
  '等待已超时：未收到您完成操作的确认，本步骤未继续。如需继续，请在对话中重新发起。';

/** 工具行·无法显示接管卡（24）。 */
export const HANDOFF_UNAVAILABLE =
  '此步骤需要您本人在浏览器窗口中完成登录或验证。请完成后在对话中告知梅莉继续。';

/** 审批卡·操作说明：提交含密码字段的表单（26）。 */
export const SUBMIT_PASSWORD_FORM = '提交包含密码的表单';

/** 审批卡·操作说明：提交含银行卡字段的表单（27）。 */
export const SUBMIT_PAYMENT_FORM = '提交包含支付信息的表单';

/** 审批卡·操作说明：上传文件（28）。`name` 只是文件名，不带目录。 */
export function uploadFileAction(name: string): string {
  return `上传文件 ${name}`;
}

/** 就绪自报（19）。 */
export const BROWSER_NOT_FOUND =
  '尚未检测到可用的浏览器。请打开「设置 → 浏览器自动化」查看检测结果。';

/** 设置·程序·路径不可用（6）；就绪自报里「配置的路径不可用」一态也用它（§7.4 末）。 */
export const BROWSER_PATH_INVALID =
  '填写的路径不可用。请确认该路径指向浏览器程序本身，然后重新检测。';
