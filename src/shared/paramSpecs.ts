// パラメーターの範囲と表示（操作画面・iPad・MIDI で共通に使う）
import type { Params } from './types'

export interface ParamSpec {
  key: keyof Params
  label: string
  min: number
  max: number
  step: number
  unit: string
}

export const PARAM_SPECS: ParamSpec[] = [
  { key: 'chaos', label: 'カオス度', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'switchProbability', label: '切り替え確率', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'effectProbability', label: 'エフェクト発動確率', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'effectReactivity', label: 'エフェクトの強さ（音への反応）', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'transitionMaxBeats', label: 'トランジションの長さ（最大）', min: 0.5, max: 4, step: 0.5, unit: '拍' },
  { key: 'brightness', label: '出力の明るさ', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'videoRatio', label: '動画の割合', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'maxHoldBeats', label: '最長表示時間', min: 8, max: 64, step: 8, unit: '拍' },
  { key: 'effectMaxBeats', label: 'エフェクトの持続（最大）', min: 1, max: 8, step: 1, unit: '拍' },
  { key: 'maxSimultaneousEffects', label: '同時にかけるエフェクトの最大数', min: 1, max: 3, step: 1, unit: '個' },
  { key: 'gainDb', label: '入力ゲイン', min: -20, max: 20, step: 1, unit: 'dB' },
  { key: 'noiseGateDb', label: 'ノイズゲート', min: -80, max: -20, step: 1, unit: 'dB' },
  { key: 'silenceSeconds', label: '無音と判定する時間', min: 2, max: 30, step: 1, unit: '秒' },
  { key: 'segmentSeconds', label: '動画の区間の長さ', min: 10, max: 120, step: 10, unit: '秒' },
  { key: 'overlayProbability', label: 'ロゴ・文字を出す確率', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'overlayDurationBeats', label: 'ロゴ・文字を出す長さ', min: 2, max: 32, step: 2, unit: '拍' },
  { key: 'overlaySize', label: 'ロゴ・文字の大きさ', min: 5, max: 80, step: 1, unit: '%' },
  { key: 'overlayOpacity', label: 'ロゴ・文字の不透明度', min: 0, max: 100, step: 1, unit: '%' }
]

export const specOf = (key: string): ParamSpec | undefined => PARAM_SPECS.find((s) => s.key === key)

/** 0〜1 の値をパラメーターの範囲に直す（MIDI のつまみ・フェーダー用） */
export function fromUnit(spec: ParamSpec, unit: number): number {
  const raw = spec.min + (spec.max - spec.min) * Math.min(1, Math.max(0, unit))
  return Math.round(raw / spec.step) * spec.step
}

export function toUnit(spec: ParamSpec, value: number): number {
  return (value - spec.min) / (spec.max - spec.min)
}

export const formatParam = (spec: ParamSpec, value: number): string => `${value}${spec.unit}`
