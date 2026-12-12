// MIDI の割り当てとランプ表示（R12）。Web MIDI に依存しない純粋なロジック
import { EFFECTS, EFFECT_IDS, TRANSITION_IDS, type ControlState, type EffectCategory, type MidiBinding } from '../../shared/types'

export interface MidiMessage {
  kind: 'cc' | 'note' | 'noteOff'
  channel: number
  number: number
  value: number
}

/** 受け取ったバイト列を解釈する（それ以外のメッセージは null） */
export function parseMidi(data: Uint8Array | number[]): MidiMessage | null {
  if (data.length < 3) return null
  const status = data[0] & 0xf0
  const channel = data[0] & 0x0f
  if (status === 0xb0) return { kind: 'cc', channel, number: data[1], value: data[2] }
  if (status === 0x90) return { kind: data[2] === 0 ? 'noteOff' : 'note', channel, number: data[1], value: data[2] }
  if (status === 0x80) return { kind: 'noteOff', channel, number: data[1], value: 0 }
  return null
}

export function findBinding(bindings: readonly MidiBinding[], msg: MidiMessage): MidiBinding | undefined {
  const kind = msg.kind === 'cc' ? 'cc' : 'note'
  return bindings.find((b) => b.kind === kind && b.channel === msg.channel && b.number === msg.number)
}

/** MIDI ラーン：同じつまみ・同じ割り当て先の古い設定を外して新しく割り当てる */
export function learn(bindings: readonly MidiBinding[], msg: MidiMessage, target: string): MidiBinding[] {
  const kind = msg.kind === 'cc' ? 'cc' : 'note'
  const rest = bindings.filter((b) => !(b.kind === kind && b.channel === msg.channel && b.number === msg.number) && b.target !== target)
  return [...rest, { kind, channel: msg.channel, number: msg.number, target }]
}

/**
 * ピックアップ方式：つまみの位置と今の値がずれているときは、つまみが今の値を通り過ぎるまで反映しない。
 * 値は 0〜1 で扱う
 */
export class Pickup {
  private picked = new Map<string, boolean>()
  private lastIncoming = new Map<string, number>()

  /** プリセットの呼び出しなどで値が変わったときに呼ぶ */
  release(target?: string): void {
    if (target) this.picked.delete(target)
    else this.picked.clear()
  }

  accept(target: string, incoming: number, current: number): boolean {
    if (this.picked.get(target)) {
      this.lastIncoming.set(target, incoming)
      return true
    }
    const prev = this.lastIncoming.get(target)
    this.lastIncoming.set(target, incoming)
    const near = Math.abs(incoming - current) <= 0.03
    const crossed = prev !== undefined && (prev - current) * (incoming - current) <= 0
    if (near || crossed) {
      this.picked.set(target, true)
      return true
    }
    return false
  }
}

// ---- AKAI APC mini mk2 ----
export const isApcMini = (name: string): boolean => /APC mini mk2/i.test(name)

const APC = {
  padNote: (rowFromTop: number, col: number) => (7 - rowFromTop) * 8 + col,
  trackNote: (i: number) => 100 + i,
  sceneNote: (i: number) => 112 + i,
  shiftNote: 122,
  faderCc: (i: number) => 48 + i
}
export const APC_SHIFT_NOTE = APC.shiftNote

/** 仕様書「APC mini mk2の標準の割り当て」 */
export function apcMiniDefaultBindings(): MidiBinding[] {
  const b: MidiBinding[] = []
  const pad = (row: number, col: number, target: string): void => {
    b.push({ kind: 'note', channel: 0, number: APC.padNote(row, col), target })
  }
  ;['action:blackout', 'action:freeze', 'action:next', 'action:standby', 'action:tap', 'action:fxNow', 'action:overlay'].forEach((t, i) => pad(0, i, t))
  // エフェクトは 2〜3 段目の 16 個に入れ、17 個目は 4 段目（トランジション 7 種）の空いている 8 番目に置く
  EFFECT_IDS.forEach((id, i) => (i < 16 ? pad(1 + Math.floor(i / 8), i % 8, `fx:${id}`) : pad(3, 7, `fx:${id}`)))
  TRANSITION_IDS.forEach((id, i) => pad(3, i, `tr:${id}`))
  for (let i = 0; i < 16; i++) pad(4 + Math.floor(i / 8), i % 8, `group:${i}`)
  for (let i = 0; i < 16; i++) pad(6 + Math.floor(i / 8), i % 8, `preset:${i}`)
  ;['interval:4', 'interval:8', 'interval:16', 'tempo:auto', 'tempo:tap', 'tempo:autoWithTap', 'action:silenceMode', 'action:check'].forEach((t, i) =>
    b.push({ kind: 'note', channel: 0, number: APC.sceneNote(i), target: t })
  )
  // フェーダー6・7（盛り上がり検出の上乗せ、色調の濃さ）は第3段階で割り当てる
  const faders = ['param:chaos', 'param:switchProbability', 'param:effectProbability', 'param:effectReactivity', 'param:transitionMaxBeats', '', '', 'param:gainDb', 'param:brightness']
  faders.forEach((t, i) => {
    if (t) b.push({ kind: 'cc', channel: 0, number: APC.faderCc(i), target: t })
  })
  return b
}

/** APC mini mk2 の色番号（ベロシティ）と明るさ（チャンネル） */
export const APC_COLOR = { off: 0, white: 3, red: 5, orange: 9, yellow: 13, green: 21, cyan: 33, blue: 45, purple: 49, pink: 53 }
const CHANNEL = { dim: 1, full: 6, pulse: 9, blink: 14 }
const CATEGORY_COLOR: Record<EffectCategory, number> = { color: APC_COLOR.blue, shape: APC_COLOR.purple, move: APC_COLOR.green, light: APC_COLOR.orange }

export interface Led {
  channel: number
  velocity: number
}

/** 今の状態から、APC mini mk2 の全ランプの点灯内容を作る（ノート番号 → 点灯） */
export function apcMiniLeds(state: ControlState, bindings: readonly MidiBinding[]): Map<number, Led> {
  const leds = new Map<number, Led>()
  const pad = (on: boolean | 'blink', color: number): Led =>
    on === 'blink' ? { channel: CHANNEL.blink, velocity: color } : on ? { channel: CHANNEL.full, velocity: color } : { channel: CHANNEL.dim, velocity: color }
  const single = (on: boolean): Led => ({ channel: 0, velocity: on ? 1 : 0 })

  for (const b of bindings) {
    if (b.kind !== 'note') continue
    const [type, arg] = b.target.split(':')
    const isPad = b.number < 64
    let led: Led | null = null
    if (type === 'action') {
      if (arg === 'blackout') led = pad(state.blackout ? 'blink' : false, APC_COLOR.red)
      else if (arg === 'freeze') led = pad(state.frozen, APC_COLOR.blue)
      else if (arg === 'standby') led = pad(state.standby, APC_COLOR.yellow)
      else if (arg === 'overlay') led = pad(state.overlay, APC_COLOR.orange)
      else if (arg === 'tap') led = pad(state.beat % 4 === 0, APC_COLOR.white)
      else if (arg === 'check') led = single(false)
      else if (arg === 'silenceMode') led = single(state.params.silenceMode !== 'continue')
      else led = pad(false, APC_COLOR.white)
    } else if (type === 'fx') {
      const id = arg as (typeof EFFECT_IDS)[number]
      const setting = state.params.effects[id]
      if (!setting) continue
      const active = state.activeEffects.includes(id)
      led = setting.enabled ? pad(active ? 'blink' : true, CATEGORY_COLOR[EFFECTS[id].category]) : { channel: CHANNEL.dim, velocity: APC_COLOR.off }
    } else if (type === 'tr') {
      const setting = state.params.transitions[arg as (typeof TRANSITION_IDS)[number]]
      if (!setting) continue
      led = setting.enabled ? pad(true, APC_COLOR.cyan) : { channel: 0, velocity: APC_COLOR.off }
    } else if (type === 'group') {
      const g = state.groups[Number(arg)]
      led = g ? pad(g.enabled, APC_COLOR.green) : { channel: 0, velocity: APC_COLOR.off }
    } else if (type === 'preset') {
      const i = Number(arg)
      led = i < state.presets.length ? pad(state.activePreset === i, APC_COLOR.pink) : { channel: 0, velocity: APC_COLOR.off }
    } else if (type === 'interval') {
      led = single(state.params.intervalBeats === Number(arg))
    } else if (type === 'tempo') {
      led = single(state.params.tempoMode === arg)
    }
    if (!led) continue
    // パッド以外（右側・下側のボタン）は単色：0＝消灯、1＝点灯、2＝点滅
    const singleColor = led.channel === CHANNEL.blink ? 2 : led.channel === CHANNEL.dim || led.velocity === 0 ? 0 : 1
    leds.set(b.number, isPad ? led : { channel: 0, velocity: singleColor })
  }
  return leds
}

/** ランプの点灯を MIDI のバイト列にする */
export const ledMessage = (note: number, led: Led): number[] => [0x90 | (led.channel & 0x0f), note & 0x7f, led.velocity & 0x7f]
