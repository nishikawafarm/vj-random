// ロゴ・文字の重ね表示（R22）
import { describe, expect, it } from 'vitest'
import { overlayRect } from '../src/shared/overlayLayout'
import { DEFAULT_PARAMS, mergeParams, type ControlState } from '../src/shared/types'
import { OVERLAY_FADE_BEATS, OverlayScheduler, pickOverlay } from '../src/renderer/engine/overlay'
import { apcMiniDefaultBindings, apcMiniLeds, findBinding } from '../src/renderer/midi/midiMap'

const always = (): number => 0
const never = (): number => 0.999

describe('OverlayScheduler（R22）', () => {
  const params = { ...DEFAULT_PARAMS, overlayIntervalBeats: 32 as const, overlayProbability: 50, overlayDurationBeats: 8 }

  it('抽選の区切りで当たったときだけ出し、決めた拍数で消える', () => {
    const o = new OverlayScheduler()
    expect(o.onBeat(31, params, always, true)).toBe(false)
    expect(o.onBeat(32, params, never, true)).toBe(false)
    expect(o.onBeat(64, params, always, true)).toBe(true)
    expect(o.isShowing(70)).toBe(true)
    expect(o.isShowing(72)).toBe(false)
  })

  it('自動がオフ、または中身が無いときは出さない', () => {
    const o = new OverlayScheduler()
    expect(o.onBeat(32, { ...params, overlayAuto: false }, always, true)).toBe(false)
    expect(o.onBeat(32, params, always, false)).toBe(false)
  })

  it('表示中は次の抽選をしない', () => {
    const o = new OverlayScheduler()
    const short = { ...params, overlayIntervalBeats: 8 as const, overlayDurationBeats: 16 }
    expect(o.onBeat(8, short, always, true)).toBe(true)
    expect(o.onBeat(16, short, always, true)).toBe(false)
  })

  it('フェードで出し入れする', () => {
    const o = new OverlayScheduler()
    o.onBeat(32, params, always, true)
    expect(o.level(32, params).level).toBe(0)
    expect(o.level(32 + OVERLAY_FADE_BEATS / 2, params).level).toBeCloseTo(0.5)
    expect(o.level(36, params).level).toBe(1)
    expect(o.level(40 - OVERLAY_FADE_BEATS / 2, params).level).toBeCloseTo(0.5)
    expect(o.level(40, params).level).toBe(0)
  })

  it('手動で出すと消すまで出し続け、消すとフェードアウトする', () => {
    const o = new OverlayScheduler()
    expect(o.toggle(10)).toBe(true)
    expect(o.level(100, params).level).toBe(1)
    expect(o.toggle(100)).toBe(false)
    expect(o.isShowing(100.2)).toBe(true)
    expect(o.isShowing(100 + OVERLAY_FADE_BEATS)).toBe(false)
    // 消えたあとは、もう一度出せる
    expect(o.toggle(101)).toBe(true)
  })

  it('脈動は拍の頭で大きく、オフなら大きさを変えない', () => {
    const o = new OverlayScheduler()
    o.toggle(0)
    expect(o.level(5, { overlayPulse: true }).scale).toBeGreaterThan(1.05)
    expect(o.level(5.9, { overlayPulse: true }).scale).toBeLessThan(1.01)
    expect(o.level(5, { overlayPulse: false }).scale).toBe(1)
  })
})

describe('pickOverlay（R22）', () => {
  it('2つ以上あるときは直前と同じものを避ける', () => {
    const same = (a: string, b: string): boolean => a === b
    for (let i = 0; i < 10; i++) expect(pickOverlay(['A', 'B'], 'A', () => i / 10, same)).toBe('B')
    expect(pickOverlay(['A'], 'A', always, same)).toBe('A')
    expect(pickOverlay([], null, always, same)).toBeNull()
  })
})

describe('overlayRect（R22）', () => {
  it('中央に、画面の高さに対する大きさで置く', () => {
    const [l, t, r, b] = overlayRect({ position: 'center', size: 30, opacity: 100 }, 2, 16 / 9)
    expect(b - t).toBeCloseTo(0.3)
    // 横幅は縦横比を保つ（画面の横幅に対する割合なので、画面の縦横比で割る）
    expect(r - l).toBeCloseTo((0.3 * 2) / (16 / 9))
    expect((l + r) / 2).toBeCloseTo(0.5)
    expect((t + b) / 2).toBeCloseTo(0.5)
  })

  it('右下は余白を残して端に寄せる', () => {
    const [, , r, b] = overlayRect({ position: 'bottomRight', size: 20, opacity: 100 }, 1, 16 / 9)
    expect(r).toBeLessThan(1)
    expect(r).toBeGreaterThan(0.95)
    expect(b).toBeCloseTo(0.95)
  })

  it('横に長すぎる文字は、画面からはみ出さないよう縮める', () => {
    const [l, , r] = overlayRect({ position: 'center', size: 80, opacity: 100 }, 10, 16 / 9)
    expect(l).toBeGreaterThan(0)
    expect(r).toBeLessThan(1)
  })
})

describe('APC mini mk2（R22）', () => {
  it('1段目の7番目のパッドで出す／消す。表示中はランプを点ける', () => {
    const b = apcMiniDefaultBindings()
    expect(findBinding(b, { kind: 'note', channel: 0, number: 62, value: 127 })?.target).toBe('action:overlay')
    const state: ControlState = {
      bpm: 120, beat: 1, blackout: false, frozen: false, standby: false, silent: false, testPattern: false,
      params: mergeParams(null), presets: [], activePreset: 0, groups: [], activeEffects: [], overlay: true, nowName: '', nextName: ''
    }
    expect(apcMiniLeds(state, b).get(62)?.channel).toBe(6)
    expect(apcMiniLeds({ ...state, overlay: false }, b).get(62)?.channel).toBe(1)
  })
})
