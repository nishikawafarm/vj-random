// テンポ管理：タップテンポ、オンセットからのBPM推定、拍の時計

const MIN_BPM = 85
const MAX_BPM = 170

/** BPM を 85〜170 の範囲に折りたたむ（倍・半分のテンポを同じ扱いにする） */
export function foldBpm(bpm: number): number {
  if (!Number.isFinite(bpm) || bpm <= 0) return 0
  let b = bpm
  while (b < MIN_BPM) b *= 2
  while (b >= MAX_BPM) b /= 2
  return b
}

/** タップテンポ：直近のタップ間隔の中央値から BPM を出す */
export class TapTempo {
  private taps: number[] = []

  /** タップを記録する。2秒以上空いたら数え直す。BPM が出せれば返す */
  tap(nowMs: number): number | null {
    const last = this.taps[this.taps.length - 1]
    if (last !== undefined && nowMs - last > 2000) this.taps = []
    this.taps.push(nowMs)
    if (this.taps.length > 8) this.taps.shift()
    if (this.taps.length < 4) return null
    const intervals: number[] = []
    for (let i = 1; i < this.taps.length; i++) intervals.push(this.taps[i] - this.taps[i - 1])
    intervals.sort((a, b) => a - b)
    const median = intervals[Math.floor(intervals.length / 2)]
    return Math.round((60000 / median) * 10) / 10
  }

  get lastTap(): number | undefined {
    return this.taps[this.taps.length - 1]
  }
}

/** オンセット（音の立ち上がり）の時刻列から BPM を推定する */
export class BpmEstimator {
  private onsets: number[] = []

  constructor(private readonly windowMs = 8000) {}

  addOnset(timeMs: number): void {
    this.onsets.push(timeMs)
    const cutoff = timeMs - this.windowMs
    while (this.onsets.length > 0 && this.onsets[0] < cutoff) this.onsets.shift()
  }

  /** 推定した BPM。材料が足りなければ null */
  estimate(): number | null {
    if (this.onsets.length < 8) return null
    // 近いオンセット同士の間隔をすべて BPM に直し、1 BPM 刻みのヒストグラムで多数決を取る
    const bins = new Float64Array(MAX_BPM - MIN_BPM + 1)
    for (let i = 0; i < this.onsets.length; i++) {
      for (let j = i + 1; j < this.onsets.length; j++) {
        const interval = this.onsets[j] - this.onsets[i]
        if (interval > 2000) break
        if (interval < 150) continue
        const bpm = foldBpm(60000 / interval)
        const idx = bpm - MIN_BPM
        // 近い BPM にも少し票を入れて揺れに強くする
        for (let d = -2; d <= 2; d++) {
          const k = Math.round(idx) + d
          if (k >= 0 && k < bins.length) bins[k] += Math.exp(-(d * d) / 2)
        }
      }
    }
    let best = -1
    let bestScore = 0
    for (let k = 0; k < bins.length; k++) {
      if (bins[k] > bestScore) {
        bestScore = bins[k]
        best = k
      }
    }
    if (best < 0) return null
    // 両隣との重心で小数点以下を出す
    const l = bins[best - 1] ?? 0
    const r = bins[best + 1] ?? 0
    const offset = (r - l) / (2 * Math.max(1e-9, bins[best]))
    return Math.round((MIN_BPM + best + offset) * 10) / 10
  }

  clear(): void {
    this.onsets = []
  }
}

/** 拍の時計：BPM と基準時刻から拍番号を出す。音が途切れても最後の BPM で進み続ける */
export class BeatClock {
  private anchorMs: number
  private anchorBeat = 0
  private lastBeat = -1

  constructor(private bpmValue: number, nowMs: number) {
    this.anchorMs = nowMs
  }

  get bpm(): number {
    return this.bpmValue
  }

  get beatMs(): number {
    return 60000 / this.bpmValue
  }

  /** 現在の拍位置（小数） */
  position(nowMs: number): number {
    return this.anchorBeat + (nowMs - this.anchorMs) / this.beatMs
  }

  /** 拍の位置を保ったまま BPM を変える */
  setBpm(bpm: number, nowMs: number): void {
    if (!(bpm > 0)) return
    this.anchorBeat = this.position(nowMs)
    this.anchorMs = nowMs
    this.bpmValue = bpm
  }

  /** 今この瞬間を拍の頭にそろえる（タップや強いキックで位相を合わせる） */
  alignBeatAt(nowMs: number): void {
    const pos = this.position(nowMs)
    this.anchorBeat = Math.round(pos)
    this.anchorMs = nowMs
  }

  /** 位相を少しだけ寄せる（amount 0〜1） */
  nudgeTowardBeatAt(nowMs: number, amount: number): void {
    const pos = this.position(nowMs)
    const error = pos - Math.round(pos)
    this.anchorBeat -= error * amount
  }

  /** 前回呼んでから新しく迎えた拍番号を返す（無ければ空） */
  poll(nowMs: number): number[] {
    const current = Math.floor(this.position(nowMs))
    if (this.lastBeat < 0) {
      this.lastBeat = current
      return [current]
    }
    const beats: number[] = []
    // スリープ復帰などで大きく飛んだ場合は最新の1拍だけ返す
    if (current - this.lastBeat > 8) {
      this.lastBeat = current
      return [current]
    }
    for (let b = this.lastBeat + 1; b <= current; b++) beats.push(b)
    this.lastBeat = Math.max(this.lastBeat, current)
    return beats
  }
}
