// 切り替えの判定とトランジションの抽選（R3, R5, R6）
import { TRANSITION_IDS, type Params } from '../../shared/types'
import type { TransitionKind } from '../../shared/types'
import { clamp, randomBetween, weightedPick, type Rng } from './random'

/** カオス度 0〜100 を確率の倍率 0〜2 に変換する（50 で等倍） */
export function chaosFactor(chaos: number): number {
  return clamp(chaos, 0, 100) / 50
}

export interface SwitchDecision {
  switch: boolean
  reason: 'interval' | 'maxHold' | 'none'
}

export class SwitchScheduler {
  private heldBeats = 0

  /** 1拍ごとに呼ぶ。切り替えるかどうかを返す */
  onBeat(beatIndex: number, params: Pick<Params, 'chaos' | 'intervalBeats' | 'switchProbability' | 'maxHoldBeats'>, rng: Rng): SwitchDecision {
    this.heldBeats++
    if (this.heldBeats >= params.maxHoldBeats) return this.switched('maxHold')
    if (beatIndex % params.intervalBeats !== 0) return { switch: false, reason: 'none' }
    const probability = clamp((params.switchProbability / 100) * chaosFactor(params.chaos), 0, 1)
    if (rng() < probability) return this.switched('interval')
    return { switch: false, reason: 'none' }
  }

  /** 手動で「次へ」を押したときなど、外から切り替えたことを伝える */
  notifySwitched(): void {
    this.heldBeats = 0
  }

  private switched(reason: SwitchDecision['reason']): SwitchDecision {
    this.heldBeats = 0
    return { switch: true, reason }
  }
}

export interface TransitionChoice {
  kind: TransitionKind
  beats: number
}

/** トランジションの種類と長さ（拍）を選ぶ。強いキックで切り替わった場合はカットを優先する */
export function pickTransition(
  params: Pick<Params, 'transitions' | 'transitionMinBeats' | 'transitionMaxBeats' | 'cutOnStrongKick'>,
  rng: Rng,
  strongKick = false
): TransitionChoice {
  if (strongKick && params.cutOnStrongKick && params.transitions.cut.enabled) return { kind: 'cut', beats: 0 }
  const kinds = TRANSITION_IDS.filter((k) => params.transitions[k].enabled)
  // すべてオフにされていたらカットで切り替える（映像を止めない）
  const kind = weightedPick(kinds, (k) => params.transitions[k].weight, rng) ?? 'cut'
  if (kind === 'cut') return { kind, beats: 0 }
  const min = Math.min(params.transitionMinBeats, params.transitionMaxBeats)
  const max = Math.max(params.transitionMinBeats, params.transitionMaxBeats)
  // 0.5 拍刻みにそろえて音楽に合わせる
  const beats = Math.max(0.5, Math.round(randomBetween(min, max, rng) * 2) / 2)
  return { kind, beats }
}
