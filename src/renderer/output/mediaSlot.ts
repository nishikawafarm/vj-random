// 素材1つ分の読み込みとテクスチャ（静止画・動画）
import type { MediaItem } from '../../shared/types'

const LOAD_TIMEOUT_MS = 4000

export class MediaSlot {
  readonly texture: WebGLTexture
  width = 1
  height = 1
  private element: HTMLImageElement | HTMLVideoElement | null = null
  private uploadedImage = false

  constructor(
    private readonly gl: WebGL2RenderingContext,
    readonly item: MediaItem
  ) {
    const tex = gl.createTexture()
    if (!tex) throw new Error('テクスチャを作れませんでした')
    this.texture = tex
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  }

  get isVideo(): boolean {
    return this.element instanceof HTMLVideoElement
  }

  /** 動画の長さ（秒）。静止画は 0 */
  duration = 0

  /** 読み込んで表示できる状態にする。開始位置は秒（分かっていれば）か、長さに対する割合（0〜1） */
  load(startSeconds: number | null, startRatio: number): Promise<void> {
    return withTimeout(this.item.kind === 'video' ? this.loadVideo(startSeconds, startRatio) : this.loadImage(), LOAD_TIMEOUT_MS)
  }

  private loadImage(): Promise<void> {
    return new Promise((resolve, reject) => {
      const img = new Image()
      img.decoding = 'async'
      img.crossOrigin = 'anonymous'
      img.onload = () => {
        this.element = img
        this.width = img.naturalWidth
        this.height = img.naturalHeight
        resolve()
      }
      img.onerror = () => reject(new Error('画像を読み込めませんでした'))
      img.src = this.item.url
    })
  }

  private loadVideo(startSeconds: number | null, startRatio: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const video = document.createElement('video')
      video.crossOrigin = 'anonymous'
      video.muted = true
      video.loop = true
      video.playsInline = true
      video.preload = 'auto'
      video.onerror = () => reject(new Error('動画を読み込めませんでした'))
      video.onloadedmetadata = () => {
        this.width = video.videoWidth || 1
        this.height = video.videoHeight || 1
        const duration = Number.isFinite(video.duration) ? video.duration : 0
        this.duration = duration
        const start = startSeconds ?? duration * startRatio
        video.currentTime = Math.max(0, Math.min(duration - 0.5, start))
      }
      video.oncanplay = () => {
        video.oncanplay = null
        this.element = video
        resolve()
      }
      video.src = this.item.url
    })
  }

  play(): void {
    if (this.element instanceof HTMLVideoElement) void this.element.play().catch(() => undefined)
  }

  pause(): void {
    if (this.element instanceof HTMLVideoElement) this.element.pause()
  }

  /** 毎フレーム呼ぶ。動画は最新のコマをテクスチャに送る */
  upload(): void {
    const gl = this.gl
    if (!this.element) return
    if (this.element instanceof HTMLImageElement) {
      if (this.uploadedImage) return
      this.uploadedImage = true
    } else if (this.element.readyState < 2) {
      return
    }
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.element)
  }

  /** 使い終わったら必ず呼ぶ（6時間運転でメモリを増やさないため） */
  dispose(): void {
    if (this.element instanceof HTMLVideoElement) {
      this.element.pause()
      this.element.removeAttribute('src')
      this.element.load()
    }
    this.element = null
    this.gl.deleteTexture(this.texture)
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = window.setTimeout(() => reject(new Error('読み込みが時間内に終わりませんでした')), ms)
    promise.then(
      (v) => {
        window.clearTimeout(t)
        resolve(v)
      },
      (e: unknown) => {
        window.clearTimeout(t)
        reject(e instanceof Error ? e : new Error(String(e)))
      }
    )
  })
}
