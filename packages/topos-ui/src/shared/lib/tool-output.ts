/**
 * 工具输出在行上留多少字符。
 *
 * 200 是原本就有的上限，这里没有动它——动的是**截法与交代**：
 *
 *  - 从前 `slice(0, 200)` 一刀切在头 200 个字符上，尾巴（也就是这次调用的**结论**）
 *    全丢；实测屏幕上出现的是「The file … has been updated successfully. (file state
 *    is current in your context」——断在没闭合的左括号上，用户报「看起来不对」。
 *  - 现在留头 140、留尾 60，中间那一段折掉并**在正文里留一个可见的记号**，
 *    行上另记 `previewOmitted` 供界面说出省了多少。
 *
 * 留头也留尾，是因为这两端各自不可替代：头一句说的是"对哪个文件做了什么"，
 * 末一句说的是"成了还是砸了"。
 */
export const OUTPUT_LIMIT = 200;
const OUTPUT_HEAD = 140;
const OUTPUT_ELLIPSIS = '\n…\n';

/**
 * `carriesMarker`：`text` 是在一段**已经截过**的正文（里面夹着那个省略记号）后面续写的。记号
 * 不是正文，再截一次时它不能算进「省略了多少字符」——否则流式续写每到一片就多算三个字符，
 * 同一段输出分几片到达与一次到达报出的字数不一样。
 */
export function clampOutput(
  text: string,
  priorOmitted: number,
  carriesMarker = false,
): { preview: string; previewOmitted?: number } {
  if (text.length <= OUTPUT_LIMIT) {
    return priorOmitted > 0 ? { preview: text, previewOmitted: priorOmitted } : { preview: text };
  }
  // 记号本身占位置：留下的正文必须是 `OUTPUT_LIMIT - 记号长度`，好让上限逐字节成立。
  const kept = OUTPUT_LIMIT - OUTPUT_ELLIPSIS.length;
  const preview = `${text.slice(0, OUTPUT_HEAD)}${OUTPUT_ELLIPSIS}${text.slice(text.length - (kept - OUTPUT_HEAD))}`;
  const marker = carriesMarker ? OUTPUT_ELLIPSIS.length : 0;
  return { preview, previewOmitted: priorOmitted + text.length - marker - kept };
}
