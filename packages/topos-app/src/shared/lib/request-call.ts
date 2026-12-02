/** 通用异步请求端口；能力与授权仍由实际调用方提供。 */
export type RequestCall = (method: string, params?: Record<string, unknown>) => Promise<unknown>;
