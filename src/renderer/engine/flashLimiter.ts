// 点滅の制限（R11）：明暗の大きな切り替えを 1 秒に 3 回までに抑える
export class FlashLimiter {
  private history: number[] = []

  constructor(
    private readonly maxPerWindow = 3,
    private readonly windowMs = 1000
  ) {}

  /** 今この瞬間に明暗の切り替えをしてよいか。よければ記録して true */
  tryFlash(nowMs: number): boolean {
    this.history = this.history.filter((t) => nowMs - t < this.windowMs)
    if (this.history.length >= this.maxPerWindow) return false
    this.history.push(nowMs)
    return true
  }
}
