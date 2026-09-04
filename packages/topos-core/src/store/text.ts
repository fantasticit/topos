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
