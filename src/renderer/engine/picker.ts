// 素材の抽選（R3, R6）：重み付き、直近の素材の除外、静止画と動画の比率
import type { MediaItem, Params } from '../../shared/types'
import { weightedPick, type Rng } from './random'

export class MediaPicker {
  private recent: string[] = []

  /** 次に出す素材を選ぶ。候補が無ければ null */
  pick(
    items: readonly MediaItem[],
    params: Pick<Params, 'videoRatio' | 'recentExclusion'>,
    rng: Rng,
    currentId?: string,
    /** 重みの補正（長い動画ほど出やすくする、R15） */
    weightOf: (m: MediaItem) => number = (m) => m.weight
  ): MediaItem | null {
    const usable = items.filter((m) => !m.excluded && m.weight > 0)
    if (usable.length === 0) return null

    // 静止画と動画の比率で種類を先に決める（片方しか無ければそちら）
    const videos = usable.filter((m) => m.kind === 'video')
    const images = usable.filter((m) => m.kind === 'image')
    let pool: MediaItem[]
    if (videos.length === 0) pool = images
    else if (images.length === 0) pool = videos
    else pool = rng() * 100 < params.videoRatio ? videos : images

    // 直近に出した素材を除外する。除外しすぎて空になる場合は除外数を減らす
    const limit = Math.min(params.recentExclusion, Math.max(0, pool.length - 1))
    const blocked = new Set(this.recent.slice(-limit))
    if (currentId) blocked.add(currentId)
    let candidates = pool.filter((m) => !blocked.has(m.id))
    if (candidates.length === 0) candidates = pool.filter((m) => m.id !== currentId)
    if (candidates.length === 0) candidates = pool

    return weightedPick(candidates, weightOf, rng)
  }

  /** 実際に表示したら記録する */
  markShown(id: string): void {
    this.recent.push(id)
    if (this.recent.length > 100) this.recent.splice(0, this.recent.length - 100)
  }

  reset(): void {
    this.recent = []
  }
}
