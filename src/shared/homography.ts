// 台形補正（R17）の計算：正方形 (0,0)-(1,1) を任意の四角形に写す射影変換
import type { Point } from './types'

/** 3×3 行列（行優先、9要素） */
export type Mat3 = [number, number, number, number, number, number, number, number, number]

/** 単位正方形の四隅（左上・右上・右下・左下）を corners に写す行列 */
export function squareToQuad(corners: readonly [Point, Point, Point, Point]): Mat3 {
  const [p0, p1, p2, p3] = corners
  const dx1 = p1.x - p2.x
  const dx2 = p3.x - p2.x
  const dx3 = p0.x - p1.x + p2.x - p3.x
  const dy1 = p1.y - p2.y
  const dy2 = p3.y - p2.y
  const dy3 = p0.y - p1.y + p2.y - p3.y
  let g = 0
  let h = 0
  if (Math.abs(dx3) > 1e-12 || Math.abs(dy3) > 1e-12) {
    const det = dx1 * dy2 - dx2 * dy1
    if (Math.abs(det) < 1e-12) throw new Error('四隅が一直線に並んでいます')
    g = (dx3 * dy2 - dx2 * dy3) / det
    h = (dx1 * dy3 - dx3 * dy1) / det
  }
  const a = p1.x - p0.x + g * p1.x
  const b = p3.x - p0.x + h * p3.x
  const d = p1.y - p0.y + g * p1.y
  const e = p3.y - p0.y + h * p3.y
  return [a, b, p0.x, d, e, p0.y, g, h, 1]
}

export function invert3(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m
  const A = e * i - f * h
  const B = -(d * i - f * g)
  const C = d * h - e * g
  const det = a * A + b * B + c * C
  if (Math.abs(det) < 1e-12) throw new Error('逆行列がありません')
  const s = 1 / det
  return [
    A * s, -(b * i - c * h) * s, (b * f - c * e) * s,
    B * s, (a * i - c * g) * s, -(a * f - c * d) * s,
    C * s, -(a * h - b * g) * s, (a * e - b * d) * s
  ]
}

export function apply(m: Mat3, p: Point): Point {
  const w = m[6] * p.x + m[7] * p.y + m[8]
  return { x: (m[0] * p.x + m[1] * p.y + m[2]) / w, y: (m[3] * p.x + m[4] * p.y + m[5]) / w }
}

/** 出力画面の点 → 素材の座標 に戻す行列（シェーダーに渡す） */
export function screenToSource(corners: readonly [Point, Point, Point, Point]): Mat3 {
  try {
    return invert3(squareToQuad(corners))
  } catch {
    return [1, 0, 0, 0, 1, 0, 0, 0, 1]
  }
}
