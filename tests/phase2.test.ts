import { describe, expect, it } from 'vitest'
import { DEFAULT_PARAMS, EFFECT_IDS, mergeParams, type ControlState } from '../src/shared/types'
import { apply, screenToSource, squareToQuad } from '../src/shared/homography'
import { fromUnit, specOf, toUnit } from '../src/shared/paramSpecs'
import { EffectEngine } from '../src/renderer/engine/effects'
import { SegmentTracker } from '../src/renderer/engine/segments'
import { pickTransition } from '../src/renderer/engine/scheduler'
import { Pickup, apcMiniDefaultBindings, apcMiniLeds, findBinding, learn, parseMidi } from '../src/renderer/midi/midiMap'

function seeded(seed = 1): () => number {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296
    return s / 4294967296
  }
}

describe('EffectEngine（R4）', () => {
  const params = { ...structuredClone(DEFAULT_PARAMS), effectProbability: 100, chaos: 50 }
  it('同時にかけるエフェクトは最大数まで', () => {
    const e = new EffectEngine()
    const rng = seeded()
    for (let i = 0; i < 20; i++) e.onOnset(i * 0.1, { ...params, maxSimultaneousEffects: 2 }, rng, i * 100)
    expect(e.active.length).toBeLessThanOrEqual(2)
  })
  it('オフのエフェクトは発動しない', () => {
    const e = new EffectEngine()
    const off = structuredClone(params)
    for (const id of EFFECT_IDS) off.effects[id].enabled = id === 'hue'
    const rng = seeded(4)
    for (let i = 0; i < 50; i++) {
      e.clear()
      e.onOnset(0, off, rng, 0)
      for (const a of e.active) expect(a.id).toBe('hue')
    }
  })
  it('決めた拍数が過ぎると消える', () => {
    const e = new EffectEngine()
    e.trigger('rgb', 0, { ...params, effectMinBeats: 2, effectMaxBeats: 2 }, seeded())
    const bands = { low: 1, mid: 1, high: 1 }
    expect(e.values(1, bands, params, 0, 16)[0]).toBeGreaterThan(0)
    expect(e.values(2.1, bands, params, 0, 16)[0]).toBe(0)
    expect(e.active.length).toBe(0)
  })
  it('色反転は点滅の制限で 1 秒に 3 回までしか切り替わらない（R11）', () => {
    const e = new EffectEngine()
    const fast = { ...params, effectMinBeats: 8, effectMaxBeats: 8, flashLimitEnabled: true }
    e.trigger('invert', 0, fast, seeded())
    const bands = { low: 1, mid: 1, high: 1 }
    const inv = EFFECT_IDS.indexOf('invert')
    let flips = 0
    let prev = 0
    // 1 秒間に 8 拍（480BPM 相当）進めても、切り替えは 3 回まで
    for (let t = 0; t <= 1000; t += 10) {
      const v = e.values(0.5 + (t / 1000) * 7, bands, fast, t, 10)[inv]
      if (v !== prev) flips++
      prev = v
    }
    expect(flips).toBeLessThanOrEqual(3)
  })
})

describe('SegmentTracker（R15）', () => {
  it('まだ出していない区間を優先して、全区間を偏りなく使う', () => {
    const t = new SegmentTracker()
    const rng = seeded(9)
    const seen = new Set<number>()
    for (let i = 0; i < 10; i++) seen.add(t.choose('long', 300, 30, rng).segment)
    expect(seen.size).toBe(10)
  })
  it('開始位置は動画の長さの中に収まる', () => {
    const t = new SegmentTracker()
    const rng = seeded(2)
    for (let i = 0; i < 200; i++) {
      const c = t.choose('v', 95, 30, rng)
      expect(c.startSeconds).toBeGreaterThanOrEqual(0)
      expect(c.startSeconds).toBeLessThanOrEqual(94)
    }
  })
  it('区間の数', () => {
    expect(SegmentTracker.segmentCount(7200, 30)).toBe(240)
    expect(SegmentTracker.segmentCount(10, 30)).toBe(1)
  })
})

describe('台形補正（R17）', () => {
  const corners: [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }] = [
    { x: 0.1, y: 0.05 },
    { x: 0.95, y: 0 },
    { x: 0.85, y: 1 },
    { x: 0.05, y: 0.9 }
  ]
  it('正方形の四隅が指定した位置に写る', () => {
    const m = squareToQuad(corners)
    const src = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]
    src.forEach((p, i) => {
      const q = apply(m, p)
      expect(q.x).toBeCloseTo(corners[i].x, 6)
      expect(q.y).toBeCloseTo(corners[i].y, 6)
    })
  })
  it('逆変換で元に戻る', () => {
    const inv = screenToSource(corners)
    const p = apply(squareToQuad(corners), { x: 0.3, y: 0.7 })
    const back = apply(inv, p)
    expect(back.x).toBeCloseTo(0.3, 6)
    expect(back.y).toBeCloseTo(0.7, 6)
  })
})

describe('MIDI（R12）', () => {
  it('メッセージを解釈する', () => {
    expect(parseMidi([0xb0, 48, 64])).toEqual({ kind: 'cc', channel: 0, number: 48, value: 64 })
    expect(parseMidi([0x91, 10, 0])).toEqual({ kind: 'noteOff', channel: 1, number: 10, value: 0 })
  })
  it('APC mini mk2 の標準の割り当て', () => {
    const b = apcMiniDefaultBindings()
    expect(findBinding(b, { kind: 'note', channel: 0, number: 56, value: 127 })?.target).toBe('action:blackout')
    expect(findBinding(b, { kind: 'note', channel: 0, number: 48, value: 127 })?.target).toBe('fx:rgb')
    // 11 番目のエフェクト（無限ズーム）は 3 段目の 3 番目のパッド
    expect(findBinding(b, { kind: 'note', channel: 0, number: 42, value: 127 })?.target).toBe('fx:infzoom')
    // 17 番目のエフェクト（グロー）は 4 段目の 8 番目のパッド
    expect(findBinding(b, { kind: 'note', channel: 0, number: 39, value: 127 })?.target).toBe('fx:glow')
    expect(findBinding(b, { kind: 'cc', channel: 0, number: 56, value: 0 })?.target).toBe('param:brightness')
    expect(findBinding(b, { kind: 'note', channel: 0, number: 112, value: 127 })?.target).toBe('interval:4')
  })
  it('MIDI ラーンは同じつまみの古い割り当てを置き換える', () => {
    let b = learn([], { kind: 'cc', channel: 0, number: 1, value: 0 }, 'param:chaos')
    b = learn(b, { kind: 'cc', channel: 0, number: 1, value: 0 }, 'param:brightness')
    expect(b).toEqual([{ kind: 'cc', channel: 0, number: 1, target: 'param:brightness' }])
  })
  it('ピックアップ：つまみが今の値を通り過ぎるまで反映しない', () => {
    const p = new Pickup()
    expect(p.accept('x', 0.1, 0.6)).toBe(false)
    expect(p.accept('x', 0.3, 0.6)).toBe(false)
    expect(p.accept('x', 0.7, 0.6)).toBe(true)
    expect(p.accept('x', 0.2, 0.6)).toBe(true)
  })
  it('ランプ：ブラックアウト中は赤で点滅', () => {
    const state: ControlState = {
      bpm: 120, beat: 1, blackout: true, frozen: false, standby: false, silent: false, testPattern: false,
      params: mergeParams(null), presets: ['A'], activePreset: 0, groups: [], activeEffects: [], overlay: false, nowName: '', nextName: ''
    }
    const leds = apcMiniLeds(state, apcMiniDefaultBindings())
    expect(leds.get(56)).toEqual({ channel: 14, velocity: 5 })
    expect(leds.get(112)?.velocity).toBe(0)
    expect(leds.get(113)?.velocity).toBe(1)
  })
})

describe('パラメーター', () => {
  it('0〜1 との変換', () => {
    const spec = specOf('transitionMaxBeats')
    expect(spec).toBeDefined()
    if (!spec) return
    expect(fromUnit(spec, 1)).toBe(4)
    expect(fromUnit(spec, 0)).toBe(0.5)
    expect(toUnit(spec, fromUnit(spec, 0.5))).toBeCloseTo(0.57, 2)
  })
  it('古い設定ファイルを読んでも新しい項目が補われる', () => {
    const merged = mergeParams({ chaos: 10 } as Partial<typeof DEFAULT_PARAMS>)
    expect(merged.chaos).toBe(10)
    expect(merged.effects.rgb.enabled).toBe(true)
    expect(merged.silenceMode).toBe('standby')
  })
  it('トランジションがすべてオフならカットで切り替える', () => {
    const p = mergeParams(null)
    for (const k of Object.keys(p.transitions) as (keyof typeof p.transitions)[]) p.transitions[k].enabled = false
    expect(pickTransition(p, seeded()).kind).toBe('cut')
  })
})
