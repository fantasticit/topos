/** pet.json 的动作池里引用到的全部片段 id（去重、排序）。 */
export function referencedClips(animations) {
  const ids = new Set();
  const add = (list) => (Array.isArray(list) ? list.forEach((id) => ids.add(id)) : undefined);
  add(animations.idle);
  add(animations.turn);
  add(animations.drag);
  add(animations.clicks);
  Object.values(animations.touch ?? {}).forEach(add);
  (animations.moves ?? []).forEach((move) => ids.add(move.clip));
  (animations.categories ?? []).forEach((category) => add(category.actions));
  Object.values(animations.workStatus ?? {}).forEach(add);
  return [...ids].sort();
}
