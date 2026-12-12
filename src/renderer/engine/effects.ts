// エフェクトの発動と強さ（R4）。オンセットごとに確率で発動し、決まった拍数だけかかって消える
import { EFFECTS, EFFECT_IDS, type EffectId, type Params } from '../../shared/types'
import { chaosFactor } from './scheduler'
import { FlashLimiter } from './flashLimiter'
import { clamp, randomBetween, weightedPick, type Rng } from './random'

export interface ActiveEffect {
  id: EffectId
  startBeat: number
  endBeat: number
}

export interface Bands {
  low: number
  mid: number
  high: number
}

type EffectParams = Pick<
  Params,
  'chaos' | 'effectProbability' | 'effectMinBeats' | 'effectMaxBeats' | 'effectReactivity' | 'maxSimultaneousEffects' | 'effects' | 'flashLimitEnabled'
>

export class EffectEngine {
  active: ActiveEffect[] = []
  private strobeLevel = 0
  private invertOn = false
  private lastInvertBeat = -1
  private readonly limiter = new FlashLimiter()

  /** オンセット（音の立ち上がり）ごとに呼ぶ。確率で新しいエフェクトを発動する */
  onOnset(beatPos: number, params: EffectParams, rng: Rng, nowMs: number): EffectId | null {
    // ストロボは立ち上がりに合わせて光らせる（点滅の制限つき）
    if (this.isActive('strobe') && this.allowFlash(params, nowMs)) this.strobeLevel = 1
    const probability = clamp((params.effectProbability / 100) * chaosFactor(params.chaos), 0, 1)
    if (rng() >= probability) return null
    return this.trigger(null, beatPos, params, rng)
  }

  /** エフェクトを今すぐ発動する。id を省くと重み付きで選ぶ */
  trigger(id: EffectId | null, beatPos: number, params: EffectParams, rng: Rng): EffectId | null {
    this.expire(beatPos)
    if (this.active.length >= params.maxSimultaneousEffects) {
      if (!id) return null
      // 手動の場合はいちばん古いものと入れ替える
      this.active.shift()
    }
    const candidates = EFFECT_IDS.filter((e) => params.effects[e].enabled && !this.isActive(e))
    const chosen = id ?? weightedPick(candidates, (e) => params.effects[e].weight, rng)
    if (!chosen || this.isActive(chosen)) return null
    const beats = Math.round(randomBetween(Math.min(params.effectMinBeats, params.effectMaxBeats), Math.max(params.effectMinBeats, params.effectMaxBeats), rng))
    this.active.push({ id: chosen, startBeat: beatPos, endBeat: beatPos + Math.max(1, beats) })
    return chosen
  }

  isActive(id: EffectId): boolean {
    return this.active.some((a) => a.id === id)
  }

  clear(): void {
    this.active = []
    this.strobeLevel = 0
    this.invertOn = false
  }

  private expire(beatPos: number): void {
    this.active = this.active.filter((a) => a.endBeat > beatPos)
  }

  private allowFlash(params: EffectParams, nowMs: number): boolean {
    return !params.flashLimitEnabled || this.limiter.tryFlash(nowMs)
  }

  /** 毎フレーム呼ぶ。EFFECT_IDS の順で 0〜1 の強さを返す */
  values(beatPos: number, bands: Bands, params: EffectParams, nowMs: number, dtMs: number): number[] {
    this.expire(beatPos)
    const r = params.effectReactivity / 100
    this.strobeLevel *= Math.exp(-dtMs / 60)
    return EFFECT_IDS.map((id) => {
      const a = this.active.find((x) => x.id === id)
      if (!a) {
        if (id === 'invert') this.invertOn = false
        return 0
      }
      // 入りは 0.25 拍、終わりは 0.5 拍かけてなめらかに
      const env = clamp((beatPos - a.startBeat) / 0.25, 0, 1) * clamp((a.endBeat - beatPos) / 0.5, 0, 1)
      const info = EFFECTS[id]
      const level = info.band === 'all' ? (bands.low + bands.mid + bands.high) / 3 : bands[info.band]
      const intensity = env * (1 - r + r * level)
      if (id === 'strobe') return this.strobeLevel * env
      if (id === 'invert') {
        // 拍ごとに反転を切り替える（点滅の制限つき）
        const beat = Math.floor(beatPos)
        if (beat !== this.lastInvertBeat) {
          this.lastInvertBeat = beat
          if (this.allowFlash(params, nowMs)) this.invertOn = !this.invertOn
        }
        return this.invertOn && env > 0.5 ? 1 : 0
      }
      return clamp(intensity, 0, 1)
    })
  }
}
