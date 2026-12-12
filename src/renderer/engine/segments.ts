// 長い動画の区間管理（R15）：区間ごとの再生回数を記録し、まだ出していない区間から選ぶ
import type { Rng } from './random'

export interface SegmentChoice {
  segment: number
  startSeconds: number
}

export class SegmentTracker {
  private last = new Map<string, number>()

  constructor(public counts: Record<string, number[]> = {}) {}

  static segmentCount(duration: number, segmentSeconds: number): number {
    return Math.max(1, Math.ceil(duration / segmentSeconds))
  }

  /** 開始位置を選んで記録する */
  choose(itemId: string, duration: number, segmentSeconds: number, rng: Rng): SegmentChoice {
    const n = SegmentTracker.segmentCount(duration, segmentSeconds)
    let counts = this.counts[itemId]
    if (!counts || counts.length !== n) counts = new Array<number>(n).fill(0)
    // すべての区間を一通り出したら数え直す
    const min = Math.min(...counts)
    if (min > 0) counts = counts.map((c) => c - min)

    // 再生回数がいちばん少ない区間の中から選ぶ（一通り出すまで同じ区間を出さない）。
    // 直前に出した区間とその両隣はできるだけ避ける
    const last = this.last.get(itemId)
    const fewest = Math.min(...counts)
    const least = counts.map((_, i) => i).filter((i) => counts[i] === fewest)
    const apart = least.filter((i) => last === undefined || n <= 3 || Math.abs(i - last) > 1)
    const candidates = apart.length > 0 ? apart : least
    const segment = candidates[Math.floor(rng() * candidates.length)] ?? 0

    counts[segment] += 1
    this.counts[itemId] = counts
    this.last.set(itemId, segment)

    const segStart = segment * segmentSeconds
    const segLength = Math.min(segmentSeconds, duration - segStart)
    // 区間の終わりぎりぎりは避ける
    const startSeconds = segStart + Math.max(0, segLength - 1) * rng()
    return { segment, startSeconds: Math.max(0, Math.min(startSeconds, Math.max(0, duration - 1))) }
  }

  /** 出した回数（帯の表示用）を 0〜1 に直したもの */
  coverage(itemId: string): number[] {
    const counts = this.counts[itemId]
    if (!counts) return []
    const max = Math.max(1, ...counts)
    return counts.map((c) => c / max)
  }

  reset(): void {
    this.counts = {}
    this.last.clear()
  }
}
