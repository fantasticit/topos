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
