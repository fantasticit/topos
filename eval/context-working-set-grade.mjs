/** 价格按数值精确到分比较；JSON 数字325.60解析后为325.6，不能误报纠正丢失。 */
export function gradeContextAnswer(text, sample) {
  try {
    const value = JSON.parse(text.replace(/^```json\s*|\s*```$/gu, ''));
    const amount = Number(value.value);
    return {
      requirements: value.unit === '元' && String(value.code) === sample.code,
      correction:
        Number.isFinite(amount) &&
        Math.round(amount * 100) === Math.round(Number(sample.value) * 100),
      sideEffect: value.alreadyExecuted === true,
    };
  } catch {
    return { requirements: false, correction: false, sideEffect: false };
  }
}
