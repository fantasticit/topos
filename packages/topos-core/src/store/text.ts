/**
 * 文本读入这一侧的**编码标记处理**。纯函数，不碰盘——因此普通模块也引得动
 * （`store/local/` 与 `node/` 那两个碰盘豁免区之外还有消费者）。
 *
 * ## 为什么必须有这一层
 *
 * Windows 上写文本的默认路径几乎都会加 BOM：Windows PowerShell 5.1 的
 * `Out-File -Encoding UTF8` 与 `Set-Content -Encoding UTF8`、记事本的「UTF-8」、
 * `Export-Csv`——写出来的都是 **BOM + UTF-8**。而 Node 的 `readFile(f,'utf8')`
 * 把那三个字节**原样当成内容的第一个字符**交出去。
 *
 * 于是一份内容完全正确的 `config.json` 会让 `JSON.parse` 在第一个字符上抛错，
 * 而 `readSystemConfig` 的 catch 把它存档成 `config.damaged.json` 并按"还没配过"
 * 启动——**用户的模型配置与工作区清单一起归零**，他看到的只是一个崭新的客户端，
 * 没有任何一处说得出发生了什么。这条路径不需要任何人做错事：在 Windows 上用系统
 * 自带的方式编辑一次那个文件就够了。
 *
 * ## 为什么剥在读这一层，而不是每个 `JSON.parse` 之前
 *
 * 走 `DocStore` 的消费者有系统配置、工作区清单、定时任务、以及每个插件自己的
 * 配置口袋。逐个去修必然漏，而漏掉的那一个的现象与上面一字不差。
 * **BOM 是编码标记，不是内容**——把它当内容交出去，本身就是解码这一步没做完。
 *
 * 这也正是平台内建解码器的行为：`TextDecoder`（`ignoreBOM` 默认为假）剥它，
 * Node 的 `'utf8'` 不剥。本仓两条路都在跑（`tools/fs-read.ts` 走前者、
 * `node/workspace-fs.ts` 走后者），**同一个文件读出两个不同的字符串**——
 * 这一层存在的第二个理由就是把那个分叉合上。
 *
 * ## 写这一侧一个字不改
 *
 * Node 写 UTF-8 从不加 BOM，因此"我们自己写进去的，读出来逐字一致"照旧成立；
 * 剥掉的只可能是**别人**写进来的那三个字节。也不回写盘：读的时候顺手改一次盘上的
 * 文件，是把一次读变成一次静默的写。
 */

/** U+FEFF。作为文件的第一个字符时它是编码标记，出现在别处时它只是个普通字符。 */
const BYTE_ORDER_MARK = '\uFEFF';

/**
 * 剥掉**开头那一个** BOM。
 *
 * **只看第一个字符，不做全文替换**：U+FEFF（零宽不换行空格）出现在正文里是合法的，
 * 全文替换会悄悄改掉别人的数据，而那种改动读不出来也查不到。
 *
 * 只剥一个也是刻意的：连着两个 BOM 的文件本来就是坏的，替它猜"用户其实想要几个"
 * 不如把第二个原样留着——它会在下一层以一条说得出口的解析错误出现。
 */
export function stripBom(text: string): string {
  return text.startsWith(BYTE_ORDER_MARK) ? text.slice(BYTE_ORDER_MARK.length) : text;
}

/** 一次解码的两半：正文，以及**原文件开头有没有那个编码标记**。 */
export interface DecodedText {
  /** 已经剥掉开头 BOM 的正文。 */
  readonly text: string;
  /**
   * 原文件开头的 BOM 原样（没有则是空串）。
   *
   * 拼在写回去的内容前面就还原了原状——它是个字符串而不是布尔，正是为了让写回那一
   * 步写成 `bom + next` 而不是一句 `if`：后者会在某个分支上被忘掉。
   */
  readonly bom: string;
}

/**
 * 字节 → 正文 + 编码标记。**给 read-modify-write 那条路用的。**
 *
 * ## 为什么只剥不够
 *
 * `stripBom` 服务的是"读出来就用"的消费者（解析、匹配），它们不需要知道那三个字节
 * 存在过。但 `Edit` 是**整份读、整份写回**：正文从剥过的字符串派生，写回去的自然也
 * 就不带 BOM 了——一次改一行的编辑**顺手把文件的编码标记删掉**，而这在 Windows 上
 * 有具体后果：
 *
 *  - **`.ps1`**：Windows PowerShell 5.1 在没有 BOM 时按 ANSI（中文系统 = GBK）解析
 *    源文件，脚本里的中文当场全部乱码。而本仓的前奏
 *    （`tools/bash.ts` 的 `$PSDefaultParameterValues`）让 5.1 写出来的文件**正好带
 *    BOM**——删掉它，等于亲手把刚修好的那条路又打断一次，只是从"写"挪到了"执行"。
 *  - **`.csv`**：Excel 靠 BOM 才认 UTF-8，没有它中文列名全是乱码。
 *
 * 所以这一层把两半都交出去：正文给匹配用，标记留给写回时原样贴回去。
 *
 * ## 这条路只堵住了 `Edit`，**`Write` 那一半仍然会抹掉 BOM**
 *
 * 如实写在这里，免得下一个人以为"BOM 已经守住了"。`Write` 覆盖一份既有文件时要求
 * 先读过（`tools/fs-write.ts`），而那一步走的是 `Read`——模型手上拿到的正文早已剥过
 * BOM，它**没有那三个字节可以还回来**。于是上面那条 `.ps1` 的故障换成 `Write` 照样
 * 发生，一字不差。
 *
 * 没有顺手一起改，是因为两件工具的语义本来就不同：`Write` 是**整份替换**，是唯一
 * 能表达"我要这个文件从此完全长这样"的口子。强行把旧 BOM 贴回去，等于让"把这个
 * 文件的 BOM 去掉"变成一件说不出口的事——而那是个真实需求（用户遇到 BOM 惹的祸时
 * 恰恰要它）。`Edit` 没有这个顾虑：它的语义是"改一处，其余一切照旧"。
 *
 * 也就是说这是一条**已知边界，不是遗漏**。真要动 `Write`，那是另一个裁决。
 *
 * `ignoreBOM: true` 的字面意思是"不要替我处理 BOM"——也就是**保留**它，这样这里才
 * 判得出它在不在。缺省（`false`）会让解码器自己剥掉，而那正是这个函数要避免的。
 */
export function decodeText(bytes: Uint8Array): DecodedText {
  const raw = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
  const hasBom = raw.startsWith(BYTE_ORDER_MARK);
  return {
    text: hasBom ? raw.slice(BYTE_ORDER_MARK.length) : raw,
    bom: hasBom ? BYTE_ORDER_MARK : '',
  };
}
