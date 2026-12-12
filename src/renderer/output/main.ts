// 出力ウィンドウ：描画だけを担当する。操作ウィンドウからの命令で素材を切り替える（R2, R5, R7）
import type { FitMode, MediaItem, OutputCommand, TransitionKind } from '../../shared/types'
import { MediaSlot } from './mediaSlot'
import { FRAGMENT_SHADER, TRANSITION_MODE, VERTEX_SHADER } from './shaders'

const canvas = document.getElementById('out') as HTMLCanvasElement
const glOrNull = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: false })
if (!glOrNull) throw new Error('WebGL2 が使えません')
const gl: WebGL2RenderingContext = glOrNull

// ---- シェーダーの準備 ----
function compile(type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)
  if (!shader) throw new Error('シェーダーを作れませんでした')
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'compile error')
  return shader
}
const program = gl.createProgram()
if (!program) throw new Error('プログラムを作れませんでした')
gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX_SHADER))
gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER))
gl.linkProgram(program)
if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'link error')
gl.useProgram(program)

const buffer = gl.createBuffer()
gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
const aPos = gl.getAttribLocation(program, 'aPos')
gl.enableVertexAttribArray(aPos)
gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0)

const u = (name: string): WebGLUniformLocation | null => gl.getUniformLocation(program, name)
const uni = {
  texA: u('uTexA'), texB: u('uTexB'), scaleA: u('uScaleA'), scaleB: u('uScaleB'),
  hasA: u('uHasA'), hasB: u('uHasB'), progress: u('uProgress'), mode: u('uMode'),
  dir: u('uDir'), time: u('uTime'), resolution: u('uResolution'), brightness: u('uBrightness'),
  testPattern: u('uTestPattern')
}
gl.uniform1i(uni.texA, 0)
gl.uniform1i(uni.texB, 1)

// ---- 状態 ----
let current: MediaSlot | null = null
let next: MediaSlot | null = null
let preloaded: MediaSlot | null = null
let transition: { kind: TransitionKind; start: number; duration: number; dir: [number, number] } | null = null
let frozen = false
let blackout = false
let brightnessTarget = 1
let brightness = 1
let fitMode: FitMode = 'cover'
let testPattern = false
let loadingId: string | null = null

const DIRECTIONS: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]]

function resize(): void {
  const dpr = window.devicePixelRatio || 1
  const w = Math.round(window.innerWidth * dpr)
  const h = Math.round(window.innerHeight * dpr)
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
    gl.viewport(0, 0, w, h)
  }
}

function fitScale(slot: MediaSlot | null): [number, number] {
  if (!slot) return [1, 1]
  const ca = canvas.width / canvas.height
  const ma = slot.width / slot.height
  if (fitMode === 'cover') return ma > ca ? [ma / ca, 1] : [1, ca / ma]
  return ma > ca ? [1, ca / ma] : [ma / ca, 1]
}

async function loadSlot(item: MediaItem, startRatio: number): Promise<MediaSlot | null> {
  const slot = new MediaSlot(gl, item)
  try {
    await slot.load(startRatio)
    return slot
  } catch (e) {
    slot.dispose()
    window.vj.emitOutputEvent({ type: 'loadError', itemId: item.id, message: e instanceof Error ? e.message : String(e) })
    return null
  }
}

async function show(item: MediaItem, kind: TransitionKind, durationMs: number, startRatio: number): Promise<void> {
  if (frozen || loadingId === item.id) return
  loadingId = item.id
  let slot: MediaSlot | null
  if (preloaded && preloaded.item.id === item.id) {
    slot = preloaded
    preloaded = null
  } else {
    slot = await loadSlot(item, startRatio)
  }
  loadingId = null
  // 読み込みに失敗したら今の映像を出し続ける（映像を止めない）
  if (!slot) return
  // 前のトランジションが途中なら、すぐに終わらせる
  finishTransition()
  slot.play()
  slot.upload()
  next = slot
  transition = {
    kind,
    start: performance.now(),
    duration: kind === 'cut' ? 0 : Math.max(1, durationMs),
    dir: DIRECTIONS[Math.floor(Math.random() * DIRECTIONS.length)]
  }
}

function finishTransition(): void {
  if (!next) return
  current?.dispose()
  current = next
  next = null
  transition = null
}

async function preload(item: MediaItem, startRatio: number): Promise<void> {
  if (preloaded?.item.id === item.id) return
  preloaded?.dispose()
  preloaded = null
  const slot = await loadSlot(item, startRatio)
  if (!slot) return
  slot.pause()
  // 読み込み中に別の先読みが終わっていた場合は古い方を捨てる
  const previous = preloaded as MediaSlot | null
  previous?.dispose()
  preloaded = slot
}

function handle(command: OutputCommand): void {
  switch (command.type) {
    case 'show':
      void show(command.item, command.transition, command.durationMs, command.startRatio)
      break
    case 'preload':
      void preload(command.item, command.startRatio)
      break
    case 'blackout':
      blackout = command.on
      break
    case 'freeze':
      frozen = command.on
      if (frozen) {
        current?.pause()
        next?.pause()
      } else {
        current?.play()
        next?.play()
      }
      break
    case 'brightness':
      brightnessTarget = Math.min(1, Math.max(0, command.value / 100))
      break
    case 'fit':
      fitMode = command.mode
      break
    case 'testPattern':
      testPattern = command.on
      break
  }
}

window.vj.onOutputCommand(handle)

// ---- 描画ループ ----
let frames = 0
let lastFpsAt = performance.now()
let lastPreviewAt = 0
const previewCanvas = document.createElement('canvas')
previewCanvas.width = 320
previewCanvas.height = 180
const previewCtx = previewCanvas.getContext('2d')

function render(now: number): void {
  resize()
  // ブラックアウトは映像の明るさを 0 にする（プロジェクターで確実に黒を出すため）
  const target = blackout ? 0 : brightnessTarget
  brightness += (target - brightness) * 0.35
  if (Math.abs(target - brightness) < 0.002) brightness = target

  let progress = 1
  if (transition) {
    progress = transition.duration === 0 ? 1 : (now - transition.start) / transition.duration
    if (progress >= 1) finishTransition()
  }

  if (!frozen) {
    current?.upload()
    next?.upload()
  }

  gl.activeTexture(gl.TEXTURE0)
  gl.bindTexture(gl.TEXTURE_2D, current?.texture ?? null)
  gl.activeTexture(gl.TEXTURE1)
  gl.bindTexture(gl.TEXTURE_2D, next?.texture ?? null)
  const [ax, ay] = fitScale(current)
  const [bx, by] = fitScale(next)
  gl.uniform2f(uni.scaleA, ax, ay)
  gl.uniform2f(uni.scaleB, bx, by)
  gl.uniform1i(uni.hasA, current ? 1 : 0)
  gl.uniform1i(uni.hasB, next ? 1 : 0)
  gl.uniform1f(uni.progress, transition ? Math.min(1, progress) : 0)
  gl.uniform1i(uni.mode, transition ? TRANSITION_MODE[transition.kind] : 0)
  gl.uniform2f(uni.dir, transition?.dir[0] ?? 1, transition?.dir[1] ?? 0)
  gl.uniform1f(uni.time, now / 1000)
  gl.uniform2f(uni.resolution, canvas.width, canvas.height)
  gl.uniform1f(uni.brightness, brightness)
  gl.uniform1i(uni.testPattern, testPattern ? 1 : 0)
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)

  // 操作画面のプレビュー用に縮小画像を送る（毎秒 5 コマ程度、R8）
  if (previewCtx && now - lastPreviewAt > 200) {
    lastPreviewAt = now
    previewCtx.drawImage(canvas, 0, 0, previewCanvas.width, previewCanvas.height)
    window.vj.emitOutputEvent({ type: 'preview', dataUrl: previewCanvas.toDataURL('image/jpeg', 0.6) })
  }

  frames++
  if (now - lastFpsAt >= 1000) {
    window.vj.emitOutputEvent({ type: 'fps', value: Math.round((frames * 1000) / (now - lastFpsAt)) })
    frames = 0
    lastFpsAt = now
  }
  requestAnimationFrame(render)
}

resize()
window.vj.emitOutputEvent({ type: 'ready', width: canvas.width, height: canvas.height })
requestAnimationFrame(render)

// 出力側ではマウスカーソルを出さない（R10）
document.body.style.cursor = 'none'
