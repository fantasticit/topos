/**
 * 派生会话身份（G4 / U11）：**一条会话由另一条会话派生出来**这件事的唯一格式。
 *
 * 插件可以在自己的会话上再开会话（例如替父运行跑一段隔离的子过程）。那些日志与用户的对话住在
 * 同一个会话目录里，于是任何一处「把会话列出来」的地方都要分得清：哪条是用户开的，哪条是派生的、
 * 它的父会话是谁、它归哪个插件。此前这件事由每个插件各定一套记号，宿主逐个 import 去认——
 * 平台因此点名了插件。这里把它收成**一个领域无关的格式**，平台只认格式，不认插件。
 *
 * ## 格式
 *
 * `<父会话>--<记号>-<本地标识>`。记号由声明它的插件在 manifest 里登记
 * （`toposPlugin.declares.derivedSessions[].mark`），记号到插件的归属由组合根按目录建立
 * （{@link derivedSessionOwnersOf}）；**记号本身不含插件身份**——把插件键编进去会让一层派生多出
 * 三十多个字符，而会话标识有 128 个字符的上限，两层嵌套就会超限（design §23.10）。
 *
 * - 记号：`[a-z]{3,16}`。下限 3 不是随手定的：插件对本地标识做逐字节转义时，转义段是
 *   `-` 加两位十六进制，它紧跟在记号后面会拼出 `--xx-` 这种两字符的伪记号——三位起步让它永远
 *   不可能被当成记号。
 * - 本地标识：非空，不含 `--`；整条标识仍须满足会话标识的字符集与长度
 *   （{@link SESSION_ID_PATTERN}）。
 * - 派生之派生：父会话本身可以是派生会话，解析按**最右**一个合法记号切分。
 *
 * ## 为什么生成时要做往返校验
 *
 * 本地标识是插件给的。一个以 `-beta-x` 开头的本地标识会让 `p--alpha--beta-x` 被解析成
 * 「`p--alpha` 派生出的另一种会话」——即借格式冒充别的插件的派生会话。{@link derivedSessionIdOf}
 * 生成后立刻用 {@link parseDerivedSessionId} 解析回来，三段对不上就抛：**能生成出来的标识，
 * 解析结果必然就是生成它的那三段**。
 *
 * 本模块零依赖，界面（webview）可以直接引入。
 */

/** 会话标识的字符集与长度。会话标识会拼进存储路径，所以绝不能含路径分隔符。 */
export const SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** 派生会话记号的文法。理由见文件头。 */
export const DERIVED_SESSION_MARK_PATTERN = /^[a-z]{3,16}$/;

const SEPARATOR = '--';

/** 一条派生会话标识解析出来的三段。 */
export interface DerivedSessionIdentity {
  readonly parentId: string;
  readonly mark: string;
  readonly localId: string;
}

/** 按格式切分的那一下：`at` 处必须是 `--`，其后是 `<记号>-<本地标识>`。 */
function identityAt(sessionId: string, at: number): DerivedSessionIdentity | undefined {
  const parentId = sessionId.slice(0, at);
  if (!SESSION_ID_PATTERN.test(parentId)) {
    return undefined;
  }
  const rest = sessionId.slice(at + SEPARATOR.length);
  const dash = rest.indexOf('-');
  if (dash < 0) {
    return undefined;
  }
  const mark = rest.slice(0, dash);
  const localId = rest.slice(dash + 1);
  if (!DERIVED_SESSION_MARK_PATTERN.test(mark) || localId === '' || localId.includes(SEPARATOR)) {
    return undefined;
  }
  return { parentId, mark, localId };
}

/**
 * 解析一条派生会话标识；不是派生会话即 `undefined`。**只判格式**，不判记号是否已登记——
 * 归属由 {@link derivedSessionOwnersOf} 回答。
 *
 * 从右往左找第一个能切出合法三段的 `--`：不合记号文法的 `--`（转义段造成的）跳过。
 */
export function parseDerivedSessionId(sessionId: string): DerivedSessionIdentity | undefined {
  if (!SESSION_ID_PATTERN.test(sessionId)) {
    return undefined;
  }
  for (
    let at = sessionId.lastIndexOf(SEPARATOR);
    at > 0;
    at = sessionId.lastIndexOf(SEPARATOR, at - 1)
  ) {
    const identity = identityAt(sessionId, at);
    if (identity !== undefined) {
      return identity;
    }
  }
  return undefined;
}

/** 这条会话是不是派生出来的。只判格式；列会话时据此把派生会话挡在用户的清单之外。 */
export function isDerivedSessionId(sessionId: string): boolean {
  return parseDerivedSessionId(sessionId) !== undefined;
}

/**
 * 生成派生会话标识。**派生会话标识的唯一生成点**，插件不得自拼。
 *
 * 任一段不合格、拼出来超出会话标识的字符集或长度、或解析不回原来三段，一律抛 `TypeError`。
 */
export function derivedSessionIdOf(parentId: string, mark: string, localId: string): string {
  if (!SESSION_ID_PATTERN.test(parentId)) {
    throw new TypeError(`派生会话的父会话标识非法：${JSON.stringify(parentId)}。`);
  }
  if (!DERIVED_SESSION_MARK_PATTERN.test(mark)) {
    throw new TypeError(`派生会话记号非法：${JSON.stringify(mark)}；只允许 3–16 个小写字母。`);
  }
  const sessionId = `${parentId}${SEPARATOR}${mark}-${localId}`;
  const parsed = parseDerivedSessionId(sessionId);
  if (
    parsed === undefined ||
    parsed.parentId !== parentId ||
    parsed.mark !== mark ||
    parsed.localId !== localId
  ) {
    throw new TypeError(
      `派生会话本地标识非法：${JSON.stringify(localId)}；不得为空、不得含 "--"，` +
        '拼出的会话标识须合法且只能解析回同一父会话与记号。',
    );
  }
  return sessionId;
}

/** 一个插件对一种派生会话记号的登记（来自它的 manifest）。 */
export interface DerivedSessionDeclaration {
  readonly ownerId: string;
  readonly mark: string;
  /**
   * 该插件为它的每一条派生会话在父会话日志里留一条作证事件。为真时，没有作证的派生会话
   * 不计入父会话某次运行的用量（同一会话的两次运行各派了一条，作证是唯一能把它们分开的东西）。
   */
  readonly attested: boolean;
}

/** 解析结果加上归属：记号登记给了谁。 */
export interface OwnedDerivedSession extends DerivedSessionIdentity {
  readonly ownerId: string;
  readonly attested: boolean;
}

/** 记号 → 插件的归属表。 */
export interface DerivedSessionOwners {
  /** 派生会话且记号有唯一的登记者时给出归属；否则 `undefined`。 */
  resolve(sessionId: string): OwnedDerivedSession | undefined;
}

/**
 * 按登记建归属表。**撞记号即两边都不认**（fail-closed）：两个插件登记了同一个记号时，
 * 哪一方都不能借它认领派生会话——按先到者裁决等于让后装的插件看不见自己的会话，或者反过来，
 * 让一个插件借撞名读另一个插件的执行记录。不合记号文法的登记同样不认。
 */
export function derivedSessionOwnersOf(
  declarations: readonly DerivedSessionDeclaration[],
): DerivedSessionOwners {
  const owners = new Map<string, DerivedSessionDeclaration>();
  const contested = new Set<string>();
  for (const declaration of declarations) {
    if (!DERIVED_SESSION_MARK_PATTERN.test(declaration.mark)) {
      continue;
    }
    const known = owners.get(declaration.mark);
    if (known !== undefined && known.ownerId !== declaration.ownerId) {
      contested.add(declaration.mark);
    }
    owners.set(declaration.mark, declaration);
  }
  for (const mark of contested) {
    owners.delete(mark);
  }
  return Object.freeze({
    resolve(sessionId: string): OwnedDerivedSession | undefined {
      const identity = parseDerivedSessionId(sessionId);
      const owner = identity === undefined ? undefined : owners.get(identity.mark);
      return identity === undefined || owner === undefined
        ? undefined
        : { ...identity, ownerId: owner.ownerId, attested: owner.attested };
    },
  });
}
