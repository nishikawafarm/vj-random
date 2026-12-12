/** 乱数関数（テストで差し替えられるよう引数で受け取る） */
export type Rng = () => number

/** 重み付きで1つ選ぶ。重みがすべて0以下なら null */
export function weightedPick<T>(items: readonly T[], weightOf: (item: T) => number, rng: Rng): T | null {
  let total = 0
  for (const item of items) total += Math.max(0, weightOf(item))
  if (total <= 0) return null
  let r = rng() * total
  for (const item of items) {
    const w = Math.max(0, weightOf(item))
    if (w <= 0) continue
    if (r < w) return item
    r -= w
  }
  // 浮動小数の誤差で抜けた場合は最後の有効な要素
  for (let i = items.length - 1; i >= 0; i--) if (weightOf(items[i]) > 0) return items[i]
  return null
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** min〜max の一様乱数 */
export function randomBetween(min: number, max: number, rng: Rng): number {
  return min + (max - min) * rng()
}
