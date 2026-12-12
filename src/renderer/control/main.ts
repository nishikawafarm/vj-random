// 操作ウィンドウ：判断はすべてここで行う（音声解析・テンポ・抽選）。出力ウィンドウへは命令だけを送る
import { DEFAULT_PARAMS, type MediaItem, type OutputCommand, type Params, type Settings } from '../../shared/types'
import { AudioInput, listAudioInputs, type AudioFrame } from '../audio/audioInput'
import { FlashLimiter } from '../engine/flashLimiter'
import { MediaPicker } from '../engine/picker'
import { SwitchScheduler, pickTransition } from '../engine/scheduler'
import { BeatClock, BpmEstimator, TapTempo, foldBpm } from '../engine/tempo'

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id)
  if (!el) throw new Error(`#${id} がありません`)
  return el as T
}
const rng = Math.random

// ---- 状態 ----
let params: Params = structuredClone(DEFAULT_PARAMS)
let mediaFolder: string | null = null
let audioDeviceId: string | null = null
let disabledGroups = new Set<string>()
let items: MediaItem[] = []
const failedIds = new Set<string>()
let currentItem: MediaItem | null = null
let nextItem: MediaItem | null = null
let blackout = false
let frozen = false
let testPattern = false

const picker = new MediaPicker()
const scheduler = new SwitchScheduler()
const tap = new TapTempo()
const estimator = new BpmEstimator()
const flashLimiter = new FlashLimiter()
let clock = new BeatClock(120, performance.now())
let lastTapAt = -Infinity
let lastStrongKickAt = -Infinity
let latestFrame: AudioFrame | null = null

const send = (command: OutputCommand): void => window.vj.sendToOutput(command)

function log(message: string, warn = false): void {
  const line = document.createElement('div')
  if (warn) line.className = 'warn'
  line.textContent = `${new Date().toLocaleTimeString('ja-JP')} ${message}`
  const box = $('log')
  box.prepend(line)
  while (box.childElementCount > 100) box.lastElementChild?.remove()
}

// ---- 設定の保存（変更のたびに少し待ってから保存） ----
let saveTimer: number | null = null
function saveSoon(): void {
  if (saveTimer !== null) window.clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => {
    const settings: Settings = { mediaFolder, audioDeviceId, params, disabledGroups: [...disabledGroups] }
    void window.vj.saveSettings(settings)
  }, 500)
}

// ---- 素材 ----
const usableItems = (): MediaItem[] =>
  items.map((m) => (disabledGroups.has(m.group) || failedIds.has(m.id) ? { ...m, excluded: true } : m))

async function loadFolder(folder: string): Promise<void> {
  mediaFolder = folder
  $('folderPath').textContent = folder
  items = await window.vj.scanMediaFolder(folder)
  failedIds.clear()
  picker.reset()
  $('mediaCount').textContent = String(items.length)
  $('videoCount').textContent = String(items.filter((m) => m.kind === 'video').length)
  renderGroups()
  log(`素材を ${items.length} 件読み込みました`)
  prepareNext()
  if (!currentItem) switchNow(false)
}

function renderGroups(): void {
  const box = $('groups')
  box.innerHTML = ''
  const counts = new Map<string, number>()
  for (const m of items) counts.set(m.group, (counts.get(m.group) ?? 0) + 1)
  for (const [group, count] of counts) {
    const b = document.createElement('button')
    b.textContent = `${group} ${count}`
    b.className = disabledGroups.has(group) ? '' : 'on'
    b.onclick = () => {
      if (disabledGroups.has(group)) disabledGroups.delete(group)
      else disabledGroups.add(group)
      renderGroups()
      prepareNext()
      saveSoon()
    }
    box.append(b)
  }
}

const startRatioFor = (item: MediaItem): number => (item.kind === 'video' ? rng() * 0.9 : 0)

function prepareNext(): void {
  nextItem = picker.pick(usableItems(), params, rng, currentItem?.id)
  $('nextName').textContent = nextItem?.name ?? '-'
  if (nextItem) send({ type: 'preload', item: nextItem, startRatio: startRatioFor(nextItem) })
}

function switchNow(strongKick: boolean): void {
  const pool = usableItems()
  const item = nextItem && !pool.find((m) => m.id === nextItem?.id)?.excluded ? nextItem : picker.pick(pool, params, rng, currentItem?.id)
  if (!item) return
  const t = pickTransition(params, rng, strongKick)
  send({ type: 'show', item, transition: t.kind, durationMs: t.beats * clock.beatMs, startRatio: startRatioFor(item) })
  picker.markShown(item.id)
  scheduler.notifySwitched()
  currentItem = item
  $('nowName').textContent = item.name
  prepareNext()
}

// ---- 緊急操作（R7） ----
function setBlackout(on: boolean): void {
  if (!flashLimiter.tryFlash(performance.now())) return
  blackout = on
  $('btnBlackout').classList.toggle('on', on)
  send({ type: 'blackout', on })
}
function setFreeze(on: boolean): void {
  frozen = on
  $('btnFreeze').classList.toggle('on', on)
  send({ type: 'freeze', on })
}
function setTestPattern(on: boolean): void {
  testPattern = on
  $('btnTest').classList.toggle('on', on)
  send({ type: 'testPattern', on })
}

function onTap(): void {
  const now = performance.now()
  lastTapAt = now
  const bpm = tap.tap(now)
  if (bpm) clock.setBpm(bpm, now)
  clock.alignBeatAt(now)
  updateBpmLabel()
}

// ---- パラメーター（R6） ----
interface Slider {
  key: keyof Params
  label: string
  min: number
  max: number
  step: number
  format: (v: number) => string
  get?: () => number
  set?: (v: number) => void
}
const intervals = [4, 8, 16] as const
const sliders: Slider[] = [
  { key: 'chaos', label: 'カオス度', min: 0, max: 100, step: 1, format: (v) => `${v}%` },
  { key: 'switchProbability', label: '切り替え確率', min: 0, max: 100, step: 1, format: (v) => `${v}%` },
  {
    key: 'intervalBeats', label: '抽選の間隔', min: 0, max: 2, step: 1, format: (v) => `${intervals[v]}拍`,
    get: () => intervals.indexOf(params.intervalBeats), set: (v) => (params.intervalBeats = intervals[v])
  },
  { key: 'videoRatio', label: '動画の割合', min: 0, max: 100, step: 1, format: (v) => `${v}%` },
  { key: 'transitionMaxBeats', label: 'トランジションの長さ（最大）', min: 0.5, max: 4, step: 0.5, format: (v) => `${v}拍` },
  { key: 'maxHoldBeats', label: '最長表示時間', min: 8, max: 64, step: 8, format: (v) => `${v}拍` },
  { key: 'brightness', label: '出力の明るさ', min: 0, max: 100, step: 1, format: (v) => `${v}%` },
  { key: 'gainDb', label: '入力ゲイン', min: -20, max: 20, step: 1, format: (v) => `${v}dB` },
  { key: 'noiseGateDb', label: 'ノイズゲート', min: -80, max: -20, step: 1, format: (v) => `${v}dB` }
]

function renderParams(): void {
  const box = $('params')
  box.innerHTML = ''
  for (const s of sliders) {
    const label = document.createElement('label')
    const row = document.createElement('span')
    row.className = 'row'
    const name = document.createElement('span')
    name.textContent = s.label
    const value = document.createElement('span')
    const input = document.createElement('input')
    input.type = 'range'
    input.min = String(s.min)
    input.max = String(s.max)
    input.step = String(s.step)
    const current = s.get ? s.get() : (params[s.key] as number)
    input.value = String(current)
    value.textContent = s.format(current)
    input.oninput = () => {
      const v = Number(input.value)
      if (s.set) s.set(v)
      else (params as unknown as Record<string, number>)[s.key] = v
      if (s.key === 'transitionMaxBeats') params.transitionMinBeats = Math.min(params.transitionMinBeats, v)
      value.textContent = s.format(v)
      applyParam(s.key)
      saveSoon()
    }
    row.append(name, value)
    label.append(row, input)
    box.append(label)
  }
}

function applyParam(key: keyof Params): void {
  if (key === 'brightness') send({ type: 'brightness', value: params.brightness })
  if (key === 'gainDb') audio.setGainDb(params.gainDb)
  if (key === 'noiseGateDb') audio.noiseGateDb = params.noiseGateDb
}

// ---- 音声（R3） ----
const audio = new AudioInput((frame) => {
  latestFrame = frame
  const now = performance.now()
  if (!frame.onset) return
  if (frame.onsetStrength > 2) lastStrongKickAt = now
  if (params.tempoMode === 'tap') return
  estimator.addOnset(now)
  // 強いキックが拍の近くに来たら、拍の位置を少しだけ寄せる
  if (frame.onsetStrength > 1.5) {
    const pos = clock.position(now)
    if (Math.abs(pos - Math.round(pos)) < 0.25) clock.nudgeTowardBeatAt(now, 0.3)
  }
})

function updateTempoFromAudio(): void {
  if (params.tempoMode === 'tap') return
  // 自動＋タップ補正では、タップ直後の 15 秒はタップの BPM を優先する
  if (params.tempoMode === 'autoWithTap' && performance.now() - lastTapAt < 15000) return
  const estimate = estimator.estimate()
  if (!estimate) return
  const target = foldBpm(estimate)
  const currentBpm = clock.bpm
  if (Math.abs(target - currentBpm) < 0.3) return
  // 急に変わらないよう少しずつ近づける。大きく違う（曲が変わった）ときはすぐ合わせる
  const next = Math.abs(target - currentBpm) > 8 ? target : currentBpm + (target - currentBpm) * 0.3
  clock.setBpm(next, performance.now())
  updateBpmLabel()
}

function updateBpmLabel(): void {
  $('bpm').textContent = clock.bpm.toFixed(1)
}

async function setupAudio(): Promise<void> {
  const select = $<HTMLSelectElement>('audioDevice')
  const devices = await listAudioInputs()
  select.innerHTML = ''
  for (const d of devices) {
    const option = document.createElement('option')
    option.value = d.deviceId
    option.textContent = d.label
    select.append(option)
  }
  if (audioDeviceId && devices.some((d) => d.deviceId === audioDeviceId)) select.value = audioDeviceId
  else audioDeviceId = select.value || null
  select.onchange = () => {
    audioDeviceId = select.value
    void startAudio()
    saveSoon()
  }
  await startAudio()
}

async function startAudio(): Promise<void> {
  try {
    await audio.start(audioDeviceId)
    audio.setGainDb(params.gainDb)
    audio.noiseGateDb = params.noiseGateDb
    $('dotAudio').className = 'dot ok'
  } catch (e) {
    $('dotAudio').className = 'dot ng'
    log(`音声入力を開けませんでした：${e instanceof Error ? e.message : String(e)}`, true)
  }
}

// ---- 拍ごとの処理 ----
function onBeat(beat: number): void {
  const dots = $('beats').children
  for (let i = 0; i < dots.length; i++) dots[i].classList.toggle('lit', i === ((beat % 4) + 4) % 4)
  if (frozen || items.length === 0) return
  const decision = scheduler.onBeat(beat, params, rng)
  if (decision.switch) switchNow(performance.now() - lastStrongKickAt < 80)
}

window.setInterval(() => {
  for (const beat of clock.poll(performance.now())) onBeat(beat)
}, 5)
window.setInterval(updateTempoFromAudio, 1000)

// メーター表示は画面の更新に合わせる
function drawMeters(): void {
  const f = latestFrame
  if (f) {
    const pct = (v: number): string => `${Math.round(Math.min(1, Math.max(0, v)) * 100)}%`
    $('mLevel').style.width = pct((f.levelDb + 60) / 60)
    $('mLow').style.width = pct(f.low)
    $('mMid').style.width = pct(f.mid)
    $('mHigh').style.width = pct(f.high)
    $('silence').textContent = f.silentMs > 5000 ? `無音 ${Math.floor(f.silentMs / 1000)}秒（最後のBPMで切り替えを継続中）` : ''
  }
  requestAnimationFrame(drawMeters)
}
requestAnimationFrame(drawMeters)

// ---- 出力ウィンドウからの通知 ----
window.vj.onOutputEvent((event) => {
  switch (event.type) {
    case 'ready':
      $('dotOutput').className = 'dot ok'
      $('outputInfo').textContent = `${event.width}×${event.height}`
      // 出力ウィンドウが開き直されたら、今の状態を送り直す
      send({ type: 'brightness', value: params.brightness })
      send({ type: 'fit', mode: params.fitMode })
      send({ type: 'blackout', on: blackout })
      send({ type: 'freeze', on: frozen })
      send({ type: 'testPattern', on: testPattern })
      if (currentItem) send({ type: 'show', item: currentItem, transition: 'cut', durationMs: 0, startRatio: startRatioFor(currentItem) })
      if (nextItem) send({ type: 'preload', item: nextItem, startRatio: startRatioFor(nextItem) })
      break
    case 'loadError':
      failedIds.add(event.itemId)
      log(`読み込めない素材を飛ばしました：${event.itemId}（${event.message}）`, true)
      if (currentItem?.id === event.itemId) switchNow(false)
      else if (nextItem?.id === event.itemId) prepareNext()
      break
    case 'fps':
      $('outputInfo').textContent = `${$('outputInfo').textContent?.split(' ')[0] ?? ''} ${event.value}fps`
      break
    case 'preview':
      $<HTMLImageElement>('preview').src = event.dataUrl
      break
  }
})

// ---- ボタンとキーボード ----
$('btnFolder').onclick = async () => {
  const folder = await window.vj.pickMediaFolder()
  if (folder) {
    await loadFolder(folder)
    saveSoon()
  }
}
$('btnBlackout').onclick = () => setBlackout(!blackout)
$('btnFreeze').onclick = () => setFreeze(!frozen)
$('btnNext').onclick = () => switchNow(false)
$('btnTest').onclick = () => setTestPattern(!testPattern)
$('btnTap').onclick = onTap
const tempoSelect = $<HTMLSelectElement>('tempoMode')
tempoSelect.onchange = () => {
  params.tempoMode = tempoSelect.value as Params['tempoMode']
  saveSoon()
}

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLSelectElement || e.repeat) return
  switch (e.key.toLowerCase()) {
    case 'b': setBlackout(!blackout); break
    case 'f': setFreeze(!frozen); break
    case 't': setTestPattern(!testPattern); break
    case 'arrowright': switchNow(false); break
    case ' ': e.preventDefault(); onTap(); break
    default: return
  }
})

// ---- 起動 ----
async function init(): Promise<void> {
  const saved = await window.vj.loadSettings()
  if (saved) {
    params = { ...structuredClone(DEFAULT_PARAMS), ...saved.params }
    params.transitionWeights = { ...DEFAULT_PARAMS.transitionWeights, ...saved.params?.transitionWeights }
    audioDeviceId = saved.audioDeviceId
    disabledGroups = new Set(saved.disabledGroups ?? [])
  }
  tempoSelect.value = params.tempoMode
  clock = new BeatClock(120, performance.now())
  updateBpmLabel()
  renderParams()
  await setupAudio()
  if (saved?.mediaFolder) {
    try {
      await loadFolder(saved.mediaFolder)
    } catch {
      log('前回の素材フォルダを開けませんでした。選び直してください', true)
    }
  }
}

void init()
