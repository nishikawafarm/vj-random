// ロゴ・文字の重ね表示（R22）：いつ出すか、フェードの度合い、拍に合わせた脈動を決める（UI に依存しない）
import type { Params } from '../../shared/types'
import type { Rng } from './random'

/** フェードの長さ（拍） */
export const OVERLAY_FADE_BEATS = 0.5

type OverlayParams = Pick<Params, 'overlayAuto' | 'overlayIntervalBeats' | 'overlayProbability' | 'overlayDurationBeats' | 'overlayPulse'>

interface Showing {
  startBeat: number
  /** 消え終わる拍。手動で出して、まだ消していないときは null */
  endBeat: number | null
}

export class OverlayScheduler {
  private showing: Showing | null = null

  /**
   * 1拍ごとに呼ぶ。抽選の区切りで当たったら表示を始め、true を返す（呼び出し側で出す中身を選ぶ）。
   * hasContent：ロゴか文字が1つでも登録されているか
   */
  onBeat(beat: number, params: OverlayParams, rng: Rng, hasContent: boolean): boolean {
    this.expire(beat)
    if (this.showing || !params.overlayAuto || !hasContent) return false
    if (beat % params.overlayIntervalBeats !== 0) return false
    if (rng() * 100 >= params.overlayProbability) return false
    this.showing = { startBeat: beat, endBeat: beat + Math.max(1, params.overlayDurationBeats) }
    return true
  }

  /** 手動で出す／消す。出し始めたときは true を返す（呼び出し側で出す中身を選ぶ） */
  toggle(beatPos: number): boolean {
    this.expire(beatPos)
    if (this.isShowing(beatPos)) {
      const s = this.showing as Showing
      // 今からフェードアウトする（フェードイン中なら、今の明るさから消す）
      const fadeOutEnd = beatPos + OVERLAY_FADE_BEATS
      s.endBeat = s.endBeat === null ? fadeOutEnd : Math.min(s.endBeat, fadeOutEnd)
      return false
    }
    this.showing = { startBeat: beatPos, endBeat: null }
    return true
  }

  /** 表示中か（フェードアウトの途中も含む） */
  isShowing(beatPos: number): boolean {
    return this.showing !== null && (this.showing.endBeat === null || beatPos < this.showing.endBeat)
  }

  /** 毎フレーム呼ぶ。不透明度の倍率（0〜1）と、脈動の大きさの倍率を返す */
  level(beatPos: number, params: Pick<Params, 'overlayPulse'>): { level: number; scale: number } {
    const s = this.showing
    if (!s || !this.isShowing(beatPos)) return { level: 0, scale: 1 }
    const fadeIn = clamp01((beatPos - s.startBeat) / OVERLAY_FADE_BEATS)
    const fadeOut = s.endBeat === null ? 1 : clamp01((s.endBeat - beatPos) / OVERLAY_FADE_BEATS)
    const level = Math.min(fadeIn, fadeOut)
    // 拍の頭で少し大きくなり、拍の間に元の大きさへ戻る
    const sinceBeat = beatPos - Math.floor(beatPos)
    const scale = params.overlayPulse ? 1 + 0.06 * (1 - sinceBeat) ** 2 : 1
    return { level, scale }
  }

  clear(): void {
    this.showing = null
  }

  private expire(beatPos: number): void {
    if (this.showing && this.showing.endBeat !== null && beatPos >= this.showing.endBeat) this.showing = null
  }
}

/** 次に出す中身を選ぶ。2つ以上あるときは直前と同じものを避ける */
export function pickOverlay<T>(choices: readonly T[], last: T | null, rng: Rng, same: (a: T, b: T) => boolean): T | null {
  if (choices.length === 0) return null
  const pool = choices.length > 1 && last !== null ? choices.filter((c) => !same(c, last)) : choices
  return pool[Math.floor(rng() * pool.length)] ?? choices[0]
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))
