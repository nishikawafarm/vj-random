// ロゴ・文字の重ね表示（R22）：重ねる画像（透過 PNG のロゴ、または文字を描いた画像）をテクスチャにして持つ
import { OVERLAY_FONTS, type OverlayContent, type OverlayText } from '../../shared/types'
import { MediaSlot } from './mediaSlot'

export interface OverlayTexture {
  texture: WebGLTexture
  width: number
  height: number
  dispose(): void
}

/** 中身をテクスチャにする。読み込めなかったら null（映像は止めない） */
export async function loadOverlay(gl: WebGL2RenderingContext, content: OverlayContent): Promise<OverlayTexture | null> {
  if (content.kind === 'text') return textTexture(gl, content.text)
  const slot = new MediaSlot(gl, content.item)
  try {
    await slot.load(null, 0)
    slot.upload()
    return { texture: slot.texture, width: slot.width, height: slot.height, dispose: () => slot.dispose() }
  } catch {
    slot.dispose()
    return null
  }
}

/** 文字を透明な背景に描いて、テクスチャにする */
function textTexture(gl: WebGL2RenderingContext, text: OverlayText): OverlayTexture | null {
  const label = text.text.trim()
  if (!label) return null
  const font = (OVERLAY_FONTS[text.font] ?? OVERLAY_FONTS.gothic).css
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.font = font
  const metrics = ctx.measureText(label)
  // 影の分だけ周りに余白を取る
  const pad = 40
  const ascent = metrics.actualBoundingBoxAscent || 160
  const descent = metrics.actualBoundingBoxDescent || 40
  canvas.width = Math.ceil(metrics.width + pad * 2)
  canvas.height = Math.ceil(ascent + descent + pad * 2)
  ctx.font = font
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = text.color || '#ffffff'
  // 明るい映像の上でも読めるように、うっすら影を付ける
  ctx.shadowColor = 'rgba(0, 0, 0, 0.6)'
  ctx.shadowBlur = 24
  ctx.fillText(label, pad, pad + ascent)

  const texture = gl.createTexture()
  if (!texture) return null
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas)
  return { texture, width: canvas.width, height: canvas.height, dispose: () => gl.deleteTexture(texture) }
}
