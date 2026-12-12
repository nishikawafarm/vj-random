// オンセット検出（音の立ち上がり）：低音帯域のエネルギーの増え方を、直近の平均と比べて判定する
// ブラウザに依存しない純粋なロジック（テスト可能）

export interface OnsetResult {
  onset: boolean
  /** 強さ（しきい値に対する倍率。1 以上でオンセット） */
  strength: number
}

export class OnsetDetector {
  private prev = 0
  private fluxHistory: number[] = []
  private lastOnsetMs = -Infinity

  constructor(
    private readonly historySize = 90,
    private readonly sensitivity = 1.6,
    private readonly minIntervalMs = 110
  ) {}

  /** 低音帯域のエネルギー（0〜1 程度）を1フレームごとに渡す */
  process(energy: number, nowMs: number): OnsetResult {
    const flux = Math.max(0, energy - this.prev)
    this.prev = energy
    this.fluxHistory.push(flux)
    if (this.fluxHistory.length > this.historySize) this.fluxHistory.shift()

    const n = this.fluxHistory.length
    if (n < 10) return { onset: false, strength: 0 }
    let mean = 0
    for (const f of this.fluxHistory) mean += f
    mean /= n
    let variance = 0
    for (const f of this.fluxHistory) variance += (f - mean) ** 2
    const std = Math.sqrt(variance / n)
    const threshold = mean + this.sensitivity * std + 1e-4
    const strength = flux / threshold

    if (strength >= 1 && nowMs - this.lastOnsetMs >= this.minIntervalMs) {
      this.lastOnsetMs = nowMs
      return { onset: true, strength }
    }
    return { onset: false, strength }
  }
}
