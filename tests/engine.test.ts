import { describe, expect, it } from 'vitest'
import { DEFAULT_PARAMS, type MediaItem } from '../src/shared/types'
import { MediaPicker } from '../src/renderer/engine/picker'
import { weightedPick } from '../src/renderer/engine/random'
import { SwitchScheduler, chaosFactor, pickTransition } from '../src/renderer/engine/scheduler'
import { FlashLimiter } from '../src/renderer/engine/flashLimiter'
import { BeatClock, BpmEstimator, TapTempo, foldBpm } from '../src/renderer/engine/tempo'
import { OnsetDetector } from '../src/renderer/audio/onsetDetector'

/** 再現できる乱数（線形合同法） */
function seeded(seed = 1): () => number {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296
    return s / 4294967296
  }
}

function item(id: string, kind: MediaItem['kind'] = 'image', weight = 50): MediaItem {
  return { id, url: `vjmedia://media/${id}`, name: id, kind, group: '未分類', weight, excluded: false }
}

describe('weightedPick', () => {
  it('重み0の要素は選ばない', () => {
    const rng = seeded()
    for (let i = 0; i < 200; i++) expect(weightedPick(['a', 'b'], (x) => (x === 'a' ? 0 : 1), rng)).toBe('b')
  })
  it('重みの比率どおりに選ぶ', () => {
    const rng = seeded(7)
    let a = 0
    for (let i = 0; i < 10000; i++) if (weightedPick(['a', 'b'], (x) => (x === 'a' ? 3 : 1), rng) === 'a') a++
    expect(a / 10000).toBeGreaterThan(0.72)
    expect(a / 10000).toBeLessThan(0.78)
  })
})

describe('MediaPicker（R3, R6）', () => {
  it('直近に出した素材を選ばない', () => {
    const picker = new MediaPicker()
    const items = Array.from({ length: 12 }, (_, i) => item(`m${i}`))
    const rng = seeded(3)
    const shown: string[] = []
    for (let i = 0; i < 200; i++) {
      const m = picker.pick(items, { videoRatio: 0, recentExclusion: 10 }, rng)
      expect(m).not.toBeNull()
      if (!m) return
      expect(shown.slice(-10)).not.toContain(m.id)
      picker.markShown(m.id)
      shown.push(m.id)
    }
  })
  it('素材が少なくても止まらない', () => {
    const picker = new MediaPicker()
    const items = [item('a'), item('b')]
    const rng = seeded()
    let prev = ''
    for (let i = 0; i < 20; i++) {
      const m = picker.pick(items, { videoRatio: 50, recentExclusion: 10 }, rng, prev)
      expect(m?.id).not.toBe(prev)
      prev = m?.id ?? ''
      picker.markShown(prev)
    }
  })
  it('除外・重み0の素材は選ばない', () => {
    const picker = new MediaPicker()
    const items = [{ ...item('a'), excluded: true }, item('b', 'image', 0), item('c')]
    expect(picker.pick(items, { videoRatio: 50, recentExclusion: 0 }, seeded())?.id).toBe('c')
  })
  it('動画の割合を守る', () => {
    const picker = new MediaPicker()
    const items = [...Array.from({ length: 10 }, (_, i) => item(`v${i}`, 'video')), ...Array.from({ length: 10 }, (_, i) => item(`i${i}`))]
    const rng = seeded(11)
    let videos = 0
    for (let i = 0; i < 4000; i++) if (picker.pick(items, { videoRatio: 70, recentExclusion: 0 }, rng)?.kind === 'video') videos++
    expect(videos / 4000).toBeGreaterThan(0.66)
    expect(videos / 4000).toBeLessThan(0.74)
  })
})

describe('SwitchScheduler（R3, R6）', () => {
  it('抽選は間隔の拍でだけ行う', () => {
    const s = new SwitchScheduler()
    const params = { chaos: 100, intervalBeats: 8 as const, switchProbability: 100, maxHoldBeats: 999 }
    const switched: number[] = []
    for (let b = 1; b <= 32; b++) if (s.onBeat(b, params, seeded()).switch) switched.push(b)
    expect(switched).toEqual([8, 16, 24, 32])
  })
  it('最長表示時間を超えたら必ず切り替える', () => {
    const s = new SwitchScheduler()
    const params = { chaos: 0, intervalBeats: 4 as const, switchProbability: 0, maxHoldBeats: 16 }
    const switched: number[] = []
    for (let b = 1; b <= 48; b++) if (s.onBeat(b, params, seeded()).switch) switched.push(b)
    expect(switched).toEqual([16, 32, 48])
  })
  it('カオス度0では確率による切り替えが起きない', () => {
    expect(chaosFactor(0)).toBe(0)
    expect(chaosFactor(50)).toBe(1)
    expect(chaosFactor(100)).toBe(2)
  })
})

describe('pickTransition（R5）', () => {
  it('強いキックではカットを選ぶ', () => {
    expect(pickTransition(DEFAULT_PARAMS, seeded(), true).kind).toBe('cut')
  })
  it('長さは設定の範囲内で 0.5 拍刻み', () => {
    const rng = seeded(5)
    for (let i = 0; i < 500; i++) {
      const t = pickTransition({ ...DEFAULT_PARAMS, transitionMinBeats: 1, transitionMaxBeats: 2 }, rng)
      if (t.kind === 'cut') expect(t.beats).toBe(0)
      else {
        expect(t.beats).toBeGreaterThanOrEqual(1)
        expect(t.beats).toBeLessThanOrEqual(2)
        expect((t.beats * 2) % 1).toBe(0)
      }
    }
  })
})

describe('FlashLimiter（R11）', () => {
  it('1秒に3回までしか許さない', () => {
    const f = new FlashLimiter()
    expect([0, 100, 200, 300, 400].map((t) => f.tryFlash(t))).toEqual([true, true, true, false, false])
    expect(f.tryFlash(1001)).toBe(true)
  })
})

describe('テンポ', () => {
  it('BPM を 85〜170 に折りたたむ', () => {
    expect(foldBpm(64)).toBe(128)
    expect(foldBpm(256)).toBe(128)
    expect(foldBpm(120)).toBe(120)
  })
  it('タップテンポは4回目から BPM を返す', () => {
    const t = new TapTempo()
    expect(t.tap(0)).toBeNull()
    expect(t.tap(500)).toBeNull()
    expect(t.tap(1000)).toBeNull()
    expect(t.tap(1500)).toBe(120)
  })
  it('オンセットの列から BPM を推定する', () => {
    const e = new BpmEstimator()
    const beat = 60000 / 128
    for (let i = 0; i < 16; i++) e.addOnset(1000 + i * beat + (i % 2 ? 5 : -5))
    const bpm = e.estimate()
    expect(bpm).not.toBeNull()
    expect(Math.abs((bpm ?? 0) - 128)).toBeLessThan(1.5)
  })
  it('拍の時計は拍を飛ばさずに数える', () => {
    const c = new BeatClock(120, 0)
    const beats: number[] = []
    for (let t = 0; t <= 4004; t += 7) beats.push(...c.poll(t))
    expect(beats).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8])
  })
  it('BPM を変えても拍の位置が飛ばない', () => {
    const c = new BeatClock(120, 0)
    const before = c.position(1250)
    c.setBpm(140, 1250)
    expect(c.position(1250)).toBeCloseTo(before)
  })
})

describe('OnsetDetector（R3）', () => {
  it('低音の急な増加をオンセットとして検出する', () => {
    const d = new OnsetDetector()
    const onsets: number[] = []
    // 500ms ごとにキック（エネルギーが跳ね上がる）、それ以外は小さな揺れ
    for (let t = 0; t < 5000; t += 10) {
      const kick = t % 500 < 20 ? 0.9 : 0.2 + 0.02 * Math.sin(t)
      if (d.process(kick, t).onset) onsets.push(t)
    }
    expect(onsets.length).toBeGreaterThanOrEqual(8)
    for (const t of onsets) expect(t % 500).toBeLessThan(20)
  })
})
