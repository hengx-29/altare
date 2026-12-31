// 陪练策略是本项目的数字化辅助，不属于视频规则。
// 输入只包含公开视图和该电脑自己的角色，不接收完整秘密状态。
export function chooseRoles(enabled, slots, rng = Math.random) {
  const available = [...enabled],
    result = [];
  while (result.length < slots)
    result.push(available.splice(Math.floor(rng() * available.length), 1)[0]);
  return result;
}
export function chooseClaim(view, ownRole, rng = Math.random) {
  if (rng() < 0.73) return ownRole;
  const alternatives = view.enabledRoles.filter((r) => r !== ownRole);
  return alternatives[Math.floor(rng() * alternatives.length)];
}
export function acceptsBribe(view, ownTokens, amount, rng = Math.random) {
  const standing =
    view.players.reduce((n, p) => n + Math.max(0, 1 - p.withdrawn), 0) || 1;
  const expected = view.pool / standing;
  const collision = ownTokens.some((t) =>
    view.players.some(
      (p) =>
        p.id !== t.owner &&
        p.claims.some((c) => !c.withdrawn && c.claim === t.role),
    ),
  );
  const threshold = Math.max(
    1,
    Math.ceil(expected * 0.7) - 2 - (collision ? 1 : 0),
  );
  return amount >= threshold && rng() < 0.92;
}
export function choosesYes(view, ownTokens, rng = Math.random) {
  return ownTokens.every((t) => t.withdrawn) || rng() < 0.82;
}
export function chooseAbility(prompt, view, rng = Math.random) {
  if (prompt.type === "role") {
    const ranked = prompt.choices.filter((r) => r !== "technician");
    return {
      targetRole: ranked.includes("brute")
        ? "brute"
        : ranked.includes("thief")
          ? "thief"
          : ranked[0] || prompt.choices[0],
    };
  }
  return {
    targetToken: prompt.choices[Math.floor(rng() * prompt.choices.length)],
  };
}
