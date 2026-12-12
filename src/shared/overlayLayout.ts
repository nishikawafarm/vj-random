// ロゴ・文字を置く範囲の計算（R22）。出力ウィンドウとテストで使う
import type { OverlayLayout } from './types'

/** 画面の端からの余白（画面の高さに対する割合） */
const MARGIN = 0.05

/**
 * 重ねる範囲を、画面に対する割合（0〜1、左上が原点）で返す：[左, 上, 右, 下]。
 * contentAspect：ロゴ・文字の横÷縦、screenAspect：画面の横÷縦、scale：脈動の倍率
 */
export function overlayRect(layout: OverlayLayout, contentAspect: number, screenAspect: number, scale = 1): [number, number, number, number] {
  // 高さは画面の高さの size%。横に長すぎて画面からはみ出すときは、横幅に合わせて縮める
  let h = (layout.size / 100) * scale
  let w = (h * contentAspect) / screenAspect
  const maxW = 1 - 2 * (MARGIN / screenAspect)
  if (w > maxW) {
    h *= maxW / w
    w = maxW
  }
  const mx = MARGIN / screenAspect
  const my = MARGIN
  const p = layout.position
  const cx = p === 'topLeft' || p === 'bottomLeft' ? mx + w / 2 : p === 'topRight' || p === 'bottomRight' ? 1 - mx - w / 2 : 0.5
  const cy = p === 'top' || p === 'topLeft' || p === 'topRight' ? my + h / 2 : p === 'bottom' || p === 'bottomLeft' || p === 'bottomRight' ? 1 - my - h / 2 : 0.5
  return [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2]
}
