/**
 * 模型请求装配器：产出 `ModelRequest` 的**唯一**入口。
 *
 * 为什么不把不变量做成"调用方记得调一下"的辅助函数：那样它必然会被漏掉，
 * 而漏掉之后一切照常运行、日志与现实悄悄分家。这里的做法是把关卡放在必经之路上——
 * 想拿到一个 `ModelRequest`，只能经过 `assemble()`；而 `assemble()` 内部一定跑校验。
 * 类型上 `ModelRequest` 带一个包外拿不到的封印符号，手搓对象过不了编译；
 * 强转过来的对象过不了运行时的封印校验。
 *
 * 校验用的投影是**重新读一遍日志**得到的，不是复用刚才那份。区别很关键：
 * 拿投影跟自己比永远成立，什么也证明不了；重新读盘才能抓到"投影完成后日志少了内容"
 * ——写盘失败、外部截断、流被别的写者抢号，都会在这里现形。
 */
import { deriveMessages, type DeriveOptions, type ModelHistory } from './derive.js';
import { assertModelVisibleLogged, type InvariantOptions } from './invariant.js';
import type { SessionLog } from './log.js';
import { REQUEST_SEAL, sealRequest } from './provenance.js';
import type { ModelRequest } from './types.js';

export interface ModelRequestAssemblerOptions {
  readonly log: SessionLog;
  /** 不变量的模式与出口。缺省 `strict`。 */
  readonly invariant?: InvariantOptions;
  /** 每次装配都应用的请求受众，单次选项可继续补充或覆盖。 */
  readonly audience?: Readonly<Record<string, string>>;
}

/** 装配选项当前与投影选项一致（只有截止位置）；分开命名是为了将来加模型侧参数不改签名。 */
export type AssembleOptions = DeriveOptions;

export interface ModelRequestAssembler {
  /** 从日志投影出模型请求，并在返回前校验「模型可见即已记录」。 */
  assemble(options?: AssembleOptions): Promise<ModelRequest>;
  /** 单独取一份历史投影（不封印，不能直接当请求用）。 */
  history(options?: AssembleOptions): Promise<ModelHistory>;
}

export function createModelRequestAssembler(
  options: ModelRequestAssemblerOptions,
): ModelRequestAssembler {
  const { log } = options;

  const project = async (deriveOptions: AssembleOptions): Promise<ModelHistory> => {
    const audience =
      options.audience === undefined && deriveOptions.audience === undefined
        ? undefined
        : { ...options.audience, ...deriveOptions.audience };
    const effective = audience === undefined ? deriveOptions : { ...deriveOptions, audience };
    return deriveMessages(log.sessionId, await log.records(effective), effective);
  };

  return {
    history: async (assembleOptions: AssembleOptions = {}) => project(assembleOptions),

    async assemble(assembleOptions: AssembleOptions = {}): Promise<ModelRequest> {
      const history = await project(assembleOptions);
      const request = sealRequest<ModelRequest>({
        sessionId: history.sessionId,
        messages: history.messages,
        throughSeq: history.throughSeq,
        [REQUEST_SEAL]: true,
      });

      // 关卡：拿重新读盘得到的投影复核，不是拿刚才那份自己跟自己比。
      assertModelVisibleLogged(request, await project(assembleOptions), options.invariant ?? {});
      return request;
    },
  };
}
