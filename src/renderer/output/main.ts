// 出力ウィンドウ：描画だけを担当する。操作ウィンドウからの命令で素材を切り替える（R2, R4, R5, R7, R13, R17）
import { screenToSource } from '../../shared/homography'
import { overlayRect } from '../../shared/overlayLayout'
import { DEFAULT_CORRECTION, EFFECT_IDS, type FitMode, type MediaItem, type OutputCommand, type OutputCorrection, type OverlayContent, type OverlayLayout, type TransitionKind } from '../../shared/types'
import { MediaSlot } from './mediaSlot'
import { loadOverlay, type OverlayTexture } from './overlayLayer'
import { EFFECT_SHADER, FINAL_SHADER, SCENE_SHADER, TRANSITION_MODE, VERTEX_SHADER } from './shaders'

const canvas = document.getElementById('out') as HTMLCanvasElement
// preserveDrawingBuffer: プレビュー用に写し取るとき、描いた中身が消えて黒いコマになり点滅するのを防ぐ（R8）
const glOrNull = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: true })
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

interface Program {
  program: WebGLProgram
  u: (name: string) => WebGLUniformLocation | null
}

const quad = gl.createBuffer()
gl.bindBuffer(gl.ARRAY_BUFFER, quad)
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)

function makeProgram(fragment: string): Program {
  const program = gl.createProgram()
  if (!program) throw new Error('プログラムを作れませんでした')
  gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX_SHADER))
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragment))
  gl.bindAttribLocation(program, 0, 'aPos')
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'link error')
  const cache = new Map<string, WebGLUniformLocation | null>()
  return {
    program,
    u: (name) => {
      if (!cache.has(name)) cache.set(name, gl.getUniformLocation(program, name))
      return cache.get(name) ?? null
    }
  }
}

const scene = makeProgram(SCENE_SHADER)
const effect = makeProgram(EFFECT_SHADER)
const final = makeProgram(FINAL_SHADER)
gl.enableVertexAttribArray(0)
gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)

// ---- 描画先（フレームバッファ） ----
interface Target {
  fb: WebGLFramebuffer
  tex: WebGLTexture
}
function makeTarget(w: number, h: number): Target {
  const tex = gl.createTexture()
  const fb = gl.createFramebuffer()
  if (!tex || !fb) throw new Error('描画先を作れませんでした')
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  return { fb, tex }
}
function freeTarget(t: Target | null): void {
  if (!t) return
  gl.deleteFramebuffer(t.fb)
  gl.deleteTexture(t.tex)
}
let sceneTarget: Target | null = null
let fxTargets: [Target, Target] | null = null
let fxIndex = 0

// ---- 状態 ----
let current: MediaSlot | null = null
let next: MediaSlot | null = null
let preloaded: MediaSlot | null = null
let standbySlot: MediaSlot | null = null
let transition: { kind: TransitionKind; start: number; duration: number; dir: [number, number] } | null = null
let frozen = false
let blackout = false
let brightnessTarget = 1
let brightness = 1
let fitMode: FitMode = 'cover'
let testPattern = false
let loadingId: string | null = null
/** フリーズ中に出し続ける最後のコマ（エフェクト込み）。フリーズ中は 1・2 の描画を止める（R7） */
let frozenFrame: Target | null = null
let effectValues = new Array<number>(EFFECT_IDS.length).fill(0)
let standbyTarget = 0
let standbyLevel = 0
let standbyFadeMs = 2000
let correction: OutputCorrection = DEFAULT_CORRECTION
let screenMatrix = toColumnMajor(screenToSource(correction.corners))
// ロゴ・文字の重ね表示（R22）
let overlayTex: OverlayTexture | null = null
let overlayLayout: OverlayLayout = { position: 'center', size: 30, opacity: 90 }
let overlayLevel = 0
let overlayScale = 1
let overlayRequest = 0

const DIRECTIONS: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]]

function toColumnMajor(m: number[]): Float32Array {
  return new Float32Array([m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]])
}

function resize(): void {
  const dpr = window.devicePixelRatio || 1
  const w = Math.max(1, Math.round(window.innerWidth * dpr))
  const h = Math.max(1, Math.round(window.innerHeight * dpr))
  if (canvas.width !== w || canvas.height !== h || !sceneTarget) {
    canvas.width = w
    canvas.height = h
    freeTarget(sceneTarget)
    fxTargets?.forEach(freeTarget)
    sceneTarget = makeTarget(w, h)
    fxTargets = [makeTarget(w, h), makeTarget(w, h)]
    frozenFrame = null
  }
}

function fitScale(slot: MediaSlot | null, mode: FitMode = fitMode): [number, number] {
  if (!slot) return [1, 1]
  const ca = canvas.width / canvas.height
  const ma = slot.width / slot.height
  if (mode === 'cover') return ma > ca ? [ma / ca, 1] : [1, ca / ma]
  return ma > ca ? [1, ca / ma] : [ma / ca, 1]
}

async function loadSlot(item: MediaItem, startSeconds: number | null, startRatio: number): Promise<MediaSlot | null> {
  const slot = new MediaSlot(gl, item)
  try {
    await slot.load(startSeconds, startRatio)
    if (slot.duration > 0) window.vj.emitOutputEvent({ type: 'mediaInfo', itemId: item.id, duration: slot.duration })
    return slot
  } catch (e) {
    slot.dispose()
    window.vj.emitOutputEvent({ type: 'loadError', itemId: item.id, message: e instanceof Error ? e.message : String(e) })
    return null
  }
}

async function show(item: MediaItem, kind: TransitionKind, durationMs: number, startSeconds: number | null, startRatio: number): Promise<void> {
  if (frozen || loadingId === item.id) return
  loadingId = item.id
  let slot: MediaSlot | null
  if (preloaded && preloaded.item.id === item.id) {
    slot = preloaded
    preloaded = null
  } else {
    slot = await loadSlot(item, startSeconds, startRatio)
  }
  loadingId = null
  // 読み込みに失敗したら今の映像を出し続ける（映像を止めない）
  if (!slot) return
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

async function preload(item: MediaItem, startSeconds: number | null, startRatio: number): Promise<void> {
  if (preloaded?.item.id === item.id) return
  preloaded?.dispose()
  preloaded = null
  const slot = await loadSlot(item, startSeconds, startRatio)
  if (!slot) return
  slot.pause()
  // 読み込み中に別の先読みが終わっていた場合は古い方を捨てる
  const previous = preloaded as MediaSlot | null
  previous?.dispose()
  preloaded = slot
}

async function setStandby(on: boolean, item: MediaItem | null, fadeMs: number): Promise<void> {
  standbyFadeMs = Math.max(1, fadeMs)
  if (on && item && standbySlot?.item.id !== item.id) {
    const slot = await loadSlot(item, null, 0)
    standbySlot?.dispose()
    standbySlot = slot
    slot?.upload()
  } else if (on && !item) {
    standbySlot?.dispose()
    standbySlot = null
  }
  standbyTarget = on ? 1 : 0
}

/** 重ねる中身を差し替える。読み込み中に次の差し替えが来たら、古い方は捨てる */
async function setOverlay(content: OverlayContent | null): Promise<void> {
  const request = ++overlayRequest
  const tex = content ? await loadOverlay(gl, content) : null
  if (request !== overlayRequest) {
    tex?.dispose()
    return
  }
  if (content && !tex && content.kind === 'image') {
    window.vj.emitOutputEvent({ type: 'loadError', itemId: content.item.id, message: 'ロゴを読み込めませんでした' })
  }
  overlayTex?.dispose()
  overlayTex = tex
}

function handle(command: OutputCommand): void {
  switch (command.type) {
    case 'show':
      void show(command.item, command.transition, command.durationMs, command.startSeconds, command.startRatio)
      break
    case 'preload':
      void preload(command.item, command.startSeconds, command.startRatio)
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
    case 'effects':
      effectValues = command.values
      break
    case 'standby':
      void setStandby(command.on, command.item, command.fadeMs)
      break
    case 'overlay':
      void setOverlay(command.content)
      break
    case 'overlayLayout':
      overlayLayout = command.layout
      break
    case 'overlayLevel':
      overlayLevel = command.level
      overlayScale = command.scale
      break
    case 'correction':
      correction = command.value
      screenMatrix = toColumnMajor(screenToSource(correction.corners))
      break
  }
}

window.vj.onOutputCommand(handle)

// ---- 描画ループ ----
let frames = 0
let lastFpsAt = performance.now()
let lastPreviewAt = 0
let lastFrameAt = performance.now()
const previewCanvas = document.createElement('canvas')
previewCanvas.width = 320
previewCanvas.height = 180
const previewCtx = previewCanvas.getContext('2d')

function bindTex(unit: number, tex: WebGLTexture | null): void {
  gl.activeTexture(gl.TEXTURE0 + unit)
  gl.bindTexture(gl.TEXTURE_2D, tex)
}

function render(now: number): void {
  resize()
  if (!sceneTarget || !fxTargets) return
  const dt = Math.min(100, now - lastFrameAt)
  lastFrameAt = now
  // ブラックアウトは映像の明るさを 0 にする（プロジェクターで確実に黒を出すため）
  const target = blackout ? 0 : brightnessTarget
  brightness += (target - brightness) * 0.35
  if (Math.abs(target - brightness) < 0.002) brightness = target
  const step = dt / standbyFadeMs
  standbyLevel = standbyTarget > standbyLevel ? Math.min(standbyTarget, standbyLevel + step) : Math.max(standbyTarget, standbyLevel - step)

  let progress = 1
  if (transition) {
    progress = transition.duration === 0 ? 1 : (now - transition.start) / transition.duration
    if (progress >= 1) finishTransition()
  }
  if (!frozen) {
    current?.upload()
    next?.upload()
  }

  // フリーズ中は素材・トランジション・エフェクトの描画を止め、止めた時点のコマを出し続ける。
  // 明るさ・ブラックアウト・待機画像・出力補正は 3. で効かせる
  if (!frozen || !frozenFrame) {
    // 1. シーン
    gl.bindFramebuffer(gl.FRAMEBUFFER, sceneTarget.fb)
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.useProgram(scene.program)
    bindTex(0, current?.texture ?? null)
    bindTex(1, next?.texture ?? null)
    gl.uniform1i(scene.u('uTexA'), 0)
    gl.uniform1i(scene.u('uTexB'), 1)
    const [ax, ay] = fitScale(current)
    const [bx, by] = fitScale(next)
    gl.uniform2f(scene.u('uScaleA'), ax, ay)
    gl.uniform2f(scene.u('uScaleB'), bx, by)
    gl.uniform1i(scene.u('uHasA'), current ? 1 : 0)
    gl.uniform1i(scene.u('uHasB'), next ? 1 : 0)
    gl.uniform1f(scene.u('uProgress'), transition ? Math.min(1, progress) : 0)
    gl.uniform1i(scene.u('uMode'), transition ? TRANSITION_MODE[transition.kind] : 0)
    gl.uniform2f(scene.u('uDir'), transition?.dir[0] ?? 1, transition?.dir[1] ?? 0)
    gl.uniform1f(scene.u('uTime'), now / 1000)
    gl.uniform2f(scene.u('uResolution'), canvas.width, canvas.height)
    gl.uniform1i(scene.u('uTestPattern'), testPattern ? 1 : 0)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)

    // 2. エフェクト（テストパターン中はかけない）
    const out = fxTargets[fxIndex]
    const prev = fxTargets[1 - fxIndex]
    gl.bindFramebuffer(gl.FRAMEBUFFER, out.fb)
    gl.useProgram(effect.program)
    bindTex(0, sceneTarget.tex)
    bindTex(1, prev.tex)
    gl.uniform1i(effect.u('uScene'), 0)
    gl.uniform1i(effect.u('uPrev'), 1)
    gl.uniform1fv(effect.u('uFx'), testPattern ? new Float32Array(EFFECT_IDS.length) : new Float32Array(effectValues))
    gl.uniform1f(effect.u('uTime'), now / 1000)
    gl.uniform2f(effect.u('uResolution'), canvas.width, canvas.height)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    fxIndex = 1 - fxIndex
    frozenFrame = out
  }

  // 3. 仕上げ（画面へ）
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  gl.useProgram(final.program)
  bindTex(0, frozenFrame.tex)
  bindTex(2, standbySlot?.texture ?? null)
  gl.uniform1i(final.u('uImage'), 0)
  gl.uniform1i(final.u('uStandbyTex'), 2)
  gl.uniformMatrix3fv(final.u('uScreenToSource'), false, screenMatrix)
  const c = correction.crop
  gl.uniform4f(final.u('uCrop'), c.top, c.right, c.bottom, c.left)
  gl.uniform1f(final.u('uBrightness'), brightness)
  gl.uniform1f(final.u('uStandby'), testPattern ? 0 : standbyLevel)
  gl.uniform1i(final.u('uHasStandby'), standbySlot ? 1 : 0)
  // 待機画像（ロゴ・告知）は端が切れないよう、設定にかかわらず全体を表示する（R13）
  const [sx, sy] = fitScale(standbySlot, 'contain')
  gl.uniform2f(final.u('uStandbyScale'), sx, sy)
  // ロゴ・文字（R22）。テストパターン中は出さない
  bindTex(3, overlayTex?.texture ?? null)
  gl.uniform1i(final.u('uOverlayTex'), 3)
  gl.uniform1i(final.u('uHasOverlay'), overlayTex ? 1 : 0)
  if (overlayTex) {
    const [l, t, r, b] = overlayRect(overlayLayout, overlayTex.width / overlayTex.height, canvas.width / canvas.height, overlayScale)
    gl.uniform4f(final.u('uOverlayRect'), l, t, r, b)
  }
  gl.uniform1f(final.u('uOverlayAlpha'), testPattern ? 0 : overlayLevel * (overlayLayout.opacity / 100))
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)

  // 操作画面・iPad のプレビュー用に縮小画像を送る（毎秒 5 コマ程度、R8）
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
