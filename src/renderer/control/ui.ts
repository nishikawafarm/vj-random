// 操作画面の小さな部品
import { formatParam, specOf, type ParamSpec } from '../../shared/paramSpecs'
import type { Params } from '../../shared/types'

export const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id)
  if (!el) throw new Error(`#${id} がありません`)
  return el as T
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  Object.assign(e, props)
  if (text !== undefined) e.textContent = text
  return e
}

/** style を文字列で指定して要素を作る */
export function styled<K extends keyof HTMLElementTagNameMap>(tag: K, css: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  e.style.cssText = css
  return e
}

/** スライダーを作る。data-target を付けて MIDI ラーンの対象にする */
export function paramSlider(key: keyof Params, get: () => number, set: (v: number) => void): HTMLLabelElement {
  const spec = specOf(key) as ParamSpec
  const label = el('label')
  label.dataset.target = `param:${key}`
  const row = el('span', { className: 'r' })
  const value = el('span')
  const input = el('input', { type: 'range', min: String(spec.min), max: String(spec.max), step: String(spec.step) })
  input.dataset.param = key
  const refresh = (): void => {
    input.value = String(get())
    value.textContent = formatParam(spec, get())
  }
  input.oninput = () => {
    set(Number(input.value))
    value.textContent = formatParam(spec, Number(input.value))
  }
  row.append(el('span', {}, spec.label), value)
  label.append(row, input)
  refresh()
  ;(label as HTMLLabelElement & { refresh?: () => void }).refresh = refresh
  return label
}

/** 画面のスライダーを今の値に合わせ直す（MIDI・iPad・プリセットで値が変わったとき） */
export function refreshSliders(): void {
  for (const label of document.querySelectorAll<HTMLLabelElement & { refresh?: () => void }>('label[data-target^="param:"]')) {
    const input = label.querySelector('input')
    if (input && document.activeElement === input) continue
    label.refresh?.()
  }
}

export function logLine(box: HTMLElement, message: string, warn = false): void {
  const line = el('div', { className: warn ? 'warn' : '' }, `${new Date().toLocaleTimeString('ja-JP')} ${message}`)
  box.prepend(line)
  while (box.childElementCount > 100) box.lastElementChild?.remove()
}
