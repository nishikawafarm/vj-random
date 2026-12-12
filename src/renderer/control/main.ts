// 操作ウィンドウ：判断はすべてここで行う（音声解析・テンポ・抽選・エフェクト・MIDI・iPad）。出力ウィンドウへは命令だけを送る
import { fromUnit, specOf, toUnit } from '../../shared/paramSpecs'
import {
  DEFAULT_CORRECTION,
  EFFECTS,
  EFFECT_IDS,
  LOGO_GROUP,
  OVERLAY_FONTS,
  STANDBY_GROUP,
  TRANSITION_IDS,
  TRANSITION_NAMES,
  defaultPresets,
  mergeParams,
  type ControlState,
  type EffectId,
  type MediaItem,
  type MidiBinding,
  type OutputCommand,
  type OutputCorrection,
  type OverlayContent,
  type OverlayText,
  type Params,
  type Preset,
  type RemoteCommand,
  type Settings,
  type TransitionKind
} from '../../shared/types'
import { AudioInput, listAudioInputs, type AudioFrame } from '../audio/audioInput'
import { EffectEngine } from '../engine/effects'
import { FlashLimiter } from '../engine/flashLimiter'
import { MediaPicker } from '../engine/picker'
import { OverlayScheduler, pickOverlay } from '../engine/overlay'
import { SwitchScheduler, pickTransition } from '../engine/scheduler'
import { SegmentTracker } from '../engine/segments'
import { BeatClock, BpmEstimator, TapTempo, foldBpm } from '../engine/tempo'
import { APC_SHIFT_NOTE, Pickup, apcMiniDefaultBindings, apcMiniLeds, findBinding, isApcMini, learn, ledMessage, type Led, type MidiMessage } from '../midi/midiMap'
import { MidiManager, type MidiDevice } from '../midi/midiManager'
import { $, el, logLine, paramSlider, refreshSliders, styled } from './ui'

const rng = Math.random
const log = (message: string, warn = false): void => logLine($('log'), message, warn)

// ================= 状態 =================
let params: Params = mergeParams(null)
let mediaFolder: string | null = null
let audioDeviceId: string | null = null
let disabledGroups = new Set<string>()
let presets: Preset[] = defaultPresets()
let activePreset = 0
let midiBindings: Record<string, MidiBinding[]> = {}
let corrections: Record<string, OutputCorrection> = { 標準: structuredClone(DEFAULT_CORRECTION) }
let activeCorrection = '標準'
let overlayTexts: OverlayText[] = []

let items: MediaItem[] = []
const failedIds = new Set<string>()
const durations = new Map<string, number>()
let currentItem: MediaItem | null = null
let nextItem: MediaItem | null = null
let nextStart: { seconds: number | null; ratio: number } = { seconds: null, ratio: 0 }
let blackout = false
let frozen = false
let testPattern = false
let manualStandby = false
let autoStandby = false
let resumeOnNextBeat = false
let soundSince: number | null = null
let standbyIndex = 0
let forcedTransition: TransitionKind | null = null
let overlayContent: OverlayContent | null = null

const picker = new MediaPicker()
const scheduler = new SwitchScheduler()
const tap = new TapTempo()
const estimator = new BpmEstimator()
const flashLimiter = new FlashLimiter()
const effects = new EffectEngine()
const segments = new SegmentTracker()
const overlay = new OverlayScheduler()
let clock = new BeatClock(120, performance.now())
let currentBeat = 0
let lastTapAt = -Infinity
let lastStrongKickAt = -Infinity
let latestFrame: AudioFrame | null = null
const fxHistory: string[] = []

const send = (command: OutputCommand): void => window.vj.sendToOutput(command)

// ================= 保存 =================
let saveTimer: number | null = null
function saveSoon(): void {
  if (saveTimer !== null) window.clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => {
    const settings: Settings = {
      mediaFolder,
      audioDeviceId,
      params,
      disabledGroups: [...disabledGroups],
      presets,
      activePreset,
      midi: midiBindings,
      corrections,
      activeCorrection,
      segmentCounts: segments.counts,
      overlayTexts
    }
    void window.vj.saveSettings(settings)
  }, 500)
}

// ================= 素材 =================
const standbyItems = (): MediaItem[] => items.filter((m) => m.group === STANDBY_GROUP && m.kind === 'image' && !failedIds.has(m.id))
const logoItems = (): MediaItem[] => items.filter((m) => m.group === LOGO_GROUP && m.kind === 'image' && !failedIds.has(m.id))
/** 「待機画像」「ロゴ」フォルダはランダム切り替えに使わない */
const isRandomGroup = (group: string): boolean => group !== STANDBY_GROUP && group !== LOGO_GROUP
const groupNames = (): string[] => [...new Set(items.filter((m) => isRandomGroup(m.group)).map((m) => m.group))]
const usableItems = (): MediaItem[] =>
  items.filter((m) => isRandomGroup(m.group)).map((m) => (disabledGroups.has(m.group) || failedIds.has(m.id) ? { ...m, excluded: true } : m))

async function loadFolder(folder: string): Promise<void> {
  mediaFolder = folder
  $('folderPath').textContent = folder
  items = await window.vj.scanMediaFolder(folder)
  failedIds.clear()
  picker.reset()
  $('mediaCount').textContent = String(items.length)
  $('videoCount').textContent = String(items.filter((m) => m.kind === 'video').length)
  $('standbyCount').textContent = String(standbyItems().length)
  $('logoCount').textContent = String(logoItems().length)
  renderGroups()
  renderMediaList()
  log(`素材を ${items.length} 件読み込みました`)
  prepareNext()
  if (!currentItem) switchNow(false)
}

/** 動画の開始位置：長さが分かっていれば区間管理で選ぶ（R15）、まだなら割合で */
function chooseStart(item: MediaItem): { seconds: number | null; ratio: number } {
  if (item.kind !== 'video') return { seconds: null, ratio: 0 }
  const duration = durations.get(item.id)
  if (!duration) return { seconds: null, ratio: rng() * 0.9 }
  const choice = segments.choose(item.id, duration, params.segmentSeconds, rng)
  saveSoon()
  return { seconds: choice.startSeconds, ratio: 0 }
}

const weightOf = (m: MediaItem): number => {
  if (!params.longVideoBoost || m.kind !== 'video') return m.weight
  const d = durations.get(m.id)
  return d ? m.weight * SegmentTracker.segmentCount(d, params.segmentSeconds) : m.weight
}

function prepareNext(): void {
  nextItem = picker.pick(usableItems(), params, rng, currentItem?.id, weightOf)
  $('nextName').textContent = nextItem?.name ?? '-'
  if (!nextItem) return
  nextStart = chooseStart(nextItem)
  send({ type: 'preload', item: nextItem, startSeconds: nextStart.seconds, startRatio: nextStart.ratio })
}

function switchNow(strongKick: boolean): void {
  const pool = usableItems()
  const stillUsable = nextItem && pool.some((m) => m.id === nextItem?.id && !m.excluded)
  const item = stillUsable ? nextItem : picker.pick(pool, params, rng, currentItem?.id, weightOf)
  if (!item) return
  const start = stillUsable ? nextStart : chooseStart(item)
  let t = pickTransition(params, rng, strongKick)
  if (forcedTransition) {
    t = { kind: forcedTransition, beats: forcedTransition === 'cut' ? 0 : Math.max(0.5, params.transitionMaxBeats) }
    forcedTransition = null
  }
  send({ type: 'show', item, transition: t.kind, durationMs: t.beats * clock.beatMs, startSeconds: start.seconds, startRatio: start.ratio })
  picker.markShown(item.id)
  scheduler.notifySwitched()
  currentItem = item
  $('nowName').textContent = item.name
  prepareNext()
  renderMediaList()
}

// ================= 操作（画面・MIDI・iPad から共通で呼ぶ） =================
function setParam(key: keyof Params, value: number): void {
  const spec = specOf(key)
  const v = spec ? Math.min(spec.max, Math.max(spec.min, value)) : value
  ;(params as unknown as Record<string, number>)[key] = v
  if (key === 'transitionMaxBeats') params.transitionMinBeats = Math.min(params.transitionMinBeats, v)
  if (key === 'effectMaxBeats') params.effectMinBeats = Math.min(params.effectMinBeats, v)
  if (key === 'brightness') send({ type: 'brightness', value: v })
  if (key === 'gainDb') audio.setGainDb(v)
  if (key === 'noiseGateDb') audio.noiseGateDb = v
  if (key === 'overlaySize' || key === 'overlayOpacity') sendOverlayLayout()
  refreshSliders()
  changed()
}

function setBlackout(on: boolean): void {
  if (params.flashLimitEnabled && !flashLimiter.tryFlash(performance.now())) return
  blackout = on
  send({ type: 'blackout', on })
  changed()
}

function setFreeze(on: boolean): void {
  frozen = on
  send({ type: 'freeze', on })
  changed()
}

function setTestPattern(on: boolean): void {
  testPattern = on
  send({ type: 'testPattern', on })
  changed()
}

function updateStandby(): void {
  const on = manualStandby || autoStandby
  const useImage = manualStandby || params.silenceMode === 'standby'
  const list = standbyItems()
  const item = on && useImage && list.length > 0 ? list[standbyIndex % list.length] : null
  send({ type: 'standby', on, item, fadeMs: manualStandby ? 500 : params.silenceFadeSeconds * 1000 })
  changed()
}

// ---- ロゴ・文字の重ね表示（R22） ----
const overlayChoices = (): OverlayContent[] => [
  ...logoItems().map((item): OverlayContent => ({ kind: 'image', item })),
  ...overlayTexts.filter((t) => t.text.trim()).map((text): OverlayContent => ({ kind: 'text', text }))
]
const sameOverlay = (a: OverlayContent, b: OverlayContent): boolean =>
  a.kind === 'image' && b.kind === 'image' ? a.item.id === b.item.id : a.kind === 'text' && b.kind === 'text' ? a.text === b.text : false

/** 出す中身を選んで出力へ送る（表示の始まりに呼ぶ） */
function startOverlay(): void {
  overlayContent = pickOverlay(overlayChoices(), overlayContent, rng, sameOverlay)
  send({ type: 'overlay', content: overlayContent })
  changed()
}

function sendOverlayLayout(): void {
  send({ type: 'overlayLayout', layout: { position: params.overlayPosition, size: params.overlaySize, opacity: params.overlayOpacity } })
}

function toggleOverlay(): void {
  if (overlayChoices().length === 0) {
    log('重ねるロゴ・文字がありません。「設定」タブで文字を追加するか、素材フォルダの「ロゴ」フォルダに画像を入れてください', true)
    return
  }
  if (overlay.toggle(clock.position(performance.now()))) startOverlay()
  else changed()
}

function renderOverlayTexts(): void {
  const box = $('overlayTexts')
  box.innerHTML = ''
  if (overlayTexts.length === 0) box.append(el('span', { className: 'hint' }, 'まだありません'))
  overlayTexts.forEach((t, i) => {
    const row = el('div', { className: 'row' })
    const sample = el('b', {}, t.text)
    sample.style.color = t.color
    const del = el('button', {}, '削除')
    del.onclick = () => {
      overlayTexts.splice(i, 1)
      renderOverlayTexts()
      changed()
    }
    row.append(sample, el('span', { className: 'hint' }, OVERLAY_FONTS[t.font]?.name ?? ''), del)
    box.append(row)
  })
}

function tapAlign(): void {
  const now = performance.now()
  lastTapAt = now
  clock.alignBeatAt(now)
}

function onTap(): void {
  const now = performance.now()
  const bpm = tap.tap(now)
  if (bpm) clock.setBpm(bpm, now)
  tapAlign()
  changed()
}

function applyPreset(index: number): void {
  const preset = presets[index]
  if (!preset) return
  params = mergeParams(preset.params)
  disabledGroups = new Set(preset.disabledGroups)
  activePreset = index
  pickup.release()
  syncInputs()
  send({ type: 'brightness', value: params.brightness })
  sendOverlayLayout()
  renderGroups()
  prepareNext()
  log(`プリセット「${preset.name}」を呼び出しました`)
  changed()
}

function triggerEffect(id: EffectId | null): void {
  const fired = effects.trigger(id, clock.position(performance.now()), params, rng)
  if (fired) noteFx(fired)
  changed()
}

function noteFx(id: EffectId): void {
  fxHistory.unshift(`${new Date().toLocaleTimeString('ja-JP')} ${EFFECTS[id].name}`)
  fxHistory.length = Math.min(fxHistory.length, 30)
  $('fxHistory').innerHTML = fxHistory.map((h) => `<div>${h}</div>`).join('')
}

/** 割り当て先（MIDI・iPad・画面で共通の文字列）を実行する */
function runTarget(target: string, opts: { shift?: boolean; unit?: number } = {}): void {
  const [type, arg = ''] = target.split(':')
  switch (type) {
    case 'action':
      switch (arg) {
        case 'blackout': setBlackout(!blackout); break
        case 'freeze': setFreeze(!frozen); break
        case 'next': switchNow(false); break
        case 'standby': manualStandby = !manualStandby; updateStandby(); break
        case 'tap': onTap(); break
        case 'tapAlign': tapAlign(); break
        case 'fxNow': triggerEffect(null); break
        case 'testPattern': setTestPattern(!testPattern); break
        case 'silenceMode': {
          const order: Params['silenceMode'][] = ['standby', 'blackout', 'continue']
          params.silenceMode = order[(order.indexOf(params.silenceMode) + 1) % order.length]
          syncInputs()
          changed()
          break
        }
        case 'check': selectTab('check'); break
        case 'overlay': toggleOverlay(); break
      }
      break
    case 'fx':
      if (opts.shift) toggleEffect(arg as EffectId)
      else triggerEffect(arg as EffectId)
      break
    case 'fxToggle': toggleEffect(arg as EffectId); break
    case 'tr':
      if (opts.shift) toggleTransition(arg as TransitionKind)
      else {
        forcedTransition = arg as TransitionKind
        log(`次の切り替えは「${TRANSITION_NAMES[forcedTransition]}」`)
      }
      break
    case 'trToggle': toggleTransition(arg as TransitionKind); break
    case 'group': toggleGroup(groupNames()[Number(arg)]); break
    case 'preset': applyPreset(Number(arg)); break
    case 'interval': params.intervalBeats = Number(arg) as Params['intervalBeats']; syncInputs(); changed(); break
    case 'tempo': params.tempoMode = arg as Params['tempoMode']; syncInputs(); changed(); break
    case 'param': {
      const spec = specOf(arg)
      if (spec && opts.unit !== undefined) setParam(spec.key, fromUnit(spec, opts.unit))
      break
    }
  }
}

function toggleEffect(id: EffectId): void {
  const s = params.effects[id]
  if (!s) return
  s.enabled = !s.enabled
  changed()
}

function toggleTransition(id: TransitionKind): void {
  const s = params.transitions[id]
  if (!s) return
  s.enabled = !s.enabled
  changed()
}

function toggleGroup(group: string | undefined): void {
  if (!group) return
  if (disabledGroups.has(group)) disabledGroups.delete(group)
  else disabledGroups.add(group)
  renderGroups()
  prepareNext()
  changed()
}

// ================= 変更の反映（画面・iPad・ランプ） =================
let publishTimer: number | null = null
function changed(): void {
  saveSoon()
  renderStatus()
  if (publishTimer === null) {
    publishTimer = window.setTimeout(() => {
      publishTimer = null
      publish()
    }, 50)
  }
}

function controlState(): ControlState {
  return {
    bpm: clock.bpm,
    beat: currentBeat,
    blackout,
    frozen,
    standby: manualStandby || autoStandby,
    silent: autoStandby,
    testPattern,
    params,
    presets: presets.map((p) => p.name),
    activePreset,
    groups: groupNames().map((name) => ({ name, count: items.filter((m) => m.group === name).length, enabled: !disabledGroups.has(name) })),
    activeEffects: effects.active.map((a) => a.id),
    overlay: overlay.isShowing(clock.position(performance.now())),
    nowName: currentItem?.name ?? '',
    nextName: nextItem?.name ?? ''
  }
}

function publish(): void {
  const state = controlState()
  window.vj.publishState(state)
  updateLeds(state)
  if (currentTab === 'fx') {
    // カードは中身が変わったときだけ作り直す（拍ごとに作り直すと操作を取りこぼすため）
    const key = JSON.stringify([params.effects, params.transitions, state.activeEffects, fxView, trySelected])
    if (key !== lastCardsKey) renderCards()
  }
}
let lastCardsKey = ''

function renderStatus(): void {
  $('btnBlackout').classList.toggle('on', blackout)
  $('btnFreeze').classList.toggle('on', frozen)
  $('btnStandby').classList.toggle('on', manualStandby || autoStandby)
  $('btnOverlay').classList.toggle('on', overlay.isShowing(clock.position(performance.now())))
  $('btnTest').classList.toggle('on', testPattern)
  $('btnCorrTest').classList.toggle('on', testPattern)
  $('bpm').textContent = clock.bpm.toFixed(1)
  $('flashWarning').style.display = params.flashLimitEnabled ? 'none' : 'inline-block'
  $('activeFx').textContent = effects.active.map((a) => EFFECTS[a.id].name).join('、') || '-'
  const sel = $<HTMLSelectElement>('presetSelect')
  if (sel.value !== String(activePreset)) sel.value = String(activePreset)
  for (const b of $('presets').children) b.classList.toggle('on', (b as HTMLElement).dataset.index === String(activePreset))
}

/** プリセット・iPad などで値が変わったとき、選択欄を合わせる */
function syncInputs(): void {
  $<HTMLSelectElement>('tempoMode').value = params.tempoMode
  $<HTMLSelectElement>('interval').value = String(params.intervalBeats)
  $<HTMLSelectElement>('silenceMode').value = params.silenceMode
  $<HTMLSelectElement>('silenceFade').value = String(params.silenceFadeSeconds)
  $<HTMLSelectElement>('fitMode').value = params.fitMode
  $<HTMLInputElement>('longBoost').checked = params.longVideoBoost
  $<HTMLInputElement>('flashLimit').checked = params.flashLimitEnabled
  $<HTMLInputElement>('overlayAuto').checked = params.overlayAuto
  $<HTMLSelectElement>('overlayInterval').value = String(params.overlayIntervalBeats)
  $<HTMLSelectElement>('overlayPosition').value = params.overlayPosition
  $<HTMLInputElement>('overlayPulse').checked = params.overlayPulse
  refreshSliders()
  renderPresets()
}

// ================= 音声（R3）・無音（R13） =================
const audio = new AudioInput((frame) => {
  latestFrame = frame
  const now = performance.now()

  // 無音の判定
  if (frame.silentMs > 0) {
    soundSince = null
    if (!autoStandby && params.silenceMode !== 'continue' && frame.silentMs > params.silenceSeconds * 1000) {
      autoStandby = true
      standbyIndex++
      log('無音のため待機表示に切り替えました')
      updateStandby()
    }
  } else {
    soundSince ??= now
    // 音が 1 秒以上続いて戻ったら、次の拍で通常の表示に戻す
    if (autoStandby && now - soundSince >= 1000) resumeOnNextBeat = true
  }

  if (!frame.onset) return
  if (frame.onsetStrength > 2) lastStrongKickAt = now
  const fired = effects.onOnset(clock.position(now), params, rng, now)
  if (fired) noteFx(fired)
  if (params.tempoMode === 'tap') return
  estimator.addOnset(now)
  if (frame.onsetStrength > 1.5) {
    const pos = clock.position(now)
    if (Math.abs(pos - Math.round(pos)) < 0.25) clock.nudgeTowardBeatAt(now, 0.3)
  }
})

function updateTempoFromAudio(): void {
  if (params.tempoMode === 'tap') return
  if (params.tempoMode === 'autoWithTap' && performance.now() - lastTapAt < 15000) return
  const estimate = estimator.estimate()
  if (!estimate) return
  const target = foldBpm(estimate)
  const diff = target - clock.bpm
  if (Math.abs(diff) < 0.3) return
  clock.setBpm(Math.abs(diff) > 8 ? target : clock.bpm + diff * 0.3, performance.now())
  renderStatus()
}

async function setupAudio(): Promise<void> {
  const select = $<HTMLSelectElement>('audioDevice')
  const devices = await listAudioInputs()
  select.innerHTML = ''
  for (const d of devices) select.append(el('option', { value: d.deviceId }, d.label))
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
    $('checkAudio').textContent = ''
  } catch (e) {
    $('dotAudio').className = 'dot ng'
    const msg = `音声入力を開けませんでした：${e instanceof Error ? e.message : String(e)}`
    $('checkAudio').textContent = msg
    log(msg, true)
  }
}

// ================= 拍ごと・フレームごとの処理 =================
function onBeat(beat: number): void {
  currentBeat = beat
  const dots = $('beats').children
  for (let i = 0; i < dots.length; i++) dots[i].classList.toggle('lit', i === ((beat % 4) + 4) % 4)
  if (resumeOnNextBeat) {
    resumeOnNextBeat = false
    autoStandby = false
    log('音が戻ったので通常の表示に戻しました')
    updateStandby()
  }
  // 待機画像が複数あるときは 16 拍ごとに入れ替える
  if ((manualStandby || autoStandby) && beat % 16 === 0 && standbyItems().length > 1) {
    standbyIndex++
    updateStandby()
  }
  // ロゴ・文字をたまに出す（R22）
  if (overlay.onBeat(beat, params, rng, overlayChoices().length > 0)) startOverlay()
  publish()
  if (frozen || items.length === 0) return
  const decision = scheduler.onBeat(beat, params, rng)
  if (decision.switch) switchNow(performance.now() - lastStrongKickAt < 80)
}

window.setInterval(() => {
  for (const beat of clock.poll(performance.now())) onBeat(beat)
}, 5)
window.setInterval(updateTempoFromAudio, 1000)

// エフェクトの強さを毎フレーム出力へ送る
let lastFxAt = performance.now()
let lastFxSent = ''
let lastOverlaySent = ''
window.setInterval(() => {
  const now = performance.now()
  const f = latestFrame
  const values = effects.values(clock.position(now), { low: f?.low ?? 0, mid: f?.mid ?? 0, high: f?.high ?? 0 }, params, now, now - lastFxAt)
  lastFxAt = now
  const key = values.map((v) => v.toFixed(3)).join(',')
  if (key !== lastFxSent) {
    lastFxSent = key
    send({ type: 'effects', values })
  }
  // ロゴ・文字のフェードと脈動（R22）
  const ov = overlay.level(clock.position(now), params)
  const ovKey = `${ov.level.toFixed(3)},${ov.scale.toFixed(3)}`
  if (ovKey !== lastOverlaySent) {
    // 消え終わったら、表示中のボタンやランプを消すために知らせる
    if (ov.level === 0 && lastOverlaySent !== '' && !lastOverlaySent.startsWith('0.000')) changed()
    lastOverlaySent = ovKey
    send({ type: 'overlayLevel', level: ov.level, scale: ov.scale })
  }
}, 16)

function drawMeters(): void {
  const f = latestFrame
  if (f) {
    const pct = (v: number): string => `${Math.round(Math.min(1, Math.max(0, v)) * 100)}%`
    const level = pct((f.levelDb + 60) / 60)
    $('mLevel').style.width = level
    $('cLevel').style.width = level
    $('mLow').style.width = pct(f.low)
    $('cLow').style.width = pct(f.low)
    $('mMid').style.width = pct(f.mid)
    $('mHigh').style.width = pct(f.high)
    if (f.onset) $('onsetLamp').classList.add('on')
    else if (f.onsetStrength < 0.5) $('onsetLamp').classList.remove('on')
    const silentSec = Math.floor(f.silentMs / 1000)
    $('silence').textContent = autoStandby ? `無音 ${silentSec}秒（待機表示中）` : f.silentMs > 2000 ? `無音 ${silentSec}秒` : ''
  }
  requestAnimationFrame(drawMeters)
}
requestAnimationFrame(drawMeters)

// ================= MIDI（R12） =================
const midi = new MidiManager()
const pickup = new Pickup()
const ledCache = new Map<string, Map<number, Led>>()
let shiftHeld = false
let learnMode = false
let learnTarget: string | null = null

const bindingsFor = (name: string): MidiBinding[] => midiBindings[name] ?? (isApcMini(name) ? apcMiniDefaultBindings() : [])

midi.onDevicesChanged = (devices: MidiDevice[]) => {
  $('dotMidi').className = devices.length ? 'dot ok' : 'dot'
  $('midiDevices').textContent = devices.length ? devices.map((d) => d.name).join('、') : '接続されている機器はありません'
  const select = $<HTMLSelectElement>('midiDevice')
  const before = select.value
  select.innerHTML = ''
  for (const d of devices) select.append(el('option', { value: d.name }, d.name))
  if (devices.some((d) => d.name === before)) select.value = before
  ledCache.clear()
  renderMidiTable()
  publish()
}

midi.onMessage = (device: MidiDevice, msg: MidiMessage) => {
  $('midiLast').textContent = `${device.name}：${msg.kind === 'cc' ? 'CC' : 'ノート'} ${msg.number}（ch${msg.channel + 1}）値 ${msg.value}`
  if (isApcMini(device.name) && msg.number === APC_SHIFT_NOTE && msg.kind !== 'cc') {
    shiftHeld = msg.kind === 'note'
    return
  }
  if (learnMode && learnTarget && msg.kind !== 'noteOff') {
    midiBindings[device.name] = learn(bindingsFor(device.name), msg, learnTarget)
    log(`「${device.name}」の ${msg.kind === 'cc' ? 'CC' : 'ノート'} ${msg.number} を ${learnTarget} に割り当てました`)
    document.querySelector('.learning')?.classList.remove('learning')
    learnTarget = null
    ledCache.delete(device.name)
    renderMidiTable()
    changed()
    return
  }
  const binding = findBinding(bindingsFor(device.name), msg)
  if (!binding) return
  if (msg.kind === 'cc') {
    const spec = binding.target.startsWith('param:') ? specOf(binding.target.slice(6)) : undefined
    const unit = msg.value / 127
    if (spec && !pickup.accept(binding.target, unit, toUnit(spec, params[spec.key] as number))) return
    runTarget(binding.target, { unit })
  } else if (msg.kind === 'note') {
    runTarget(binding.target, { shift: shiftHeld })
  }
}

/** APC mini mk2 のランプを、変わったところだけ送る */
function updateLeds(state: ControlState): void {
  for (const device of midi.devices) {
    if (!isApcMini(device.name)) continue
    const leds = apcMiniLeds(state, bindingsFor(device.name))
    const cache = ledCache.get(device.name) ?? new Map<number, Led>()
    const messages: number[][] = []
    for (const [note, led] of leds) {
      const prev = cache.get(note)
      if (!prev || prev.channel !== led.channel || prev.velocity !== led.velocity) messages.push(ledMessage(note, led))
    }
    midi.send(device.name, messages)
    ledCache.set(device.name, leds)
  }
}

function renderMidiTable(): void {
  const name = $<HTMLSelectElement>('midiDevice').value
  const table = $('midiTable')
  table.innerHTML = '<tr><th>操作部</th><th>割り当て先</th><th></th></tr>'
  if (!name) return
  for (const b of bindingsFor(name)) {
    const tr = el('tr')
    tr.append(el('td', {}, `${b.kind === 'cc' ? 'CC' : 'ノート'} ${b.number}`), el('td', {}, b.target))
    const del = el('button', {}, '外す')
    del.onclick = () => {
      midiBindings[name] = bindingsFor(name).filter((x) => x !== b)
      renderMidiTable()
      changed()
    }
    const td = el('td')
    td.append(del)
    tr.append(td)
    table.append(tr)
  }
}

// MIDI ラーン：data-target の付いた部品をクリックして選ぶ
document.addEventListener(
  'click',
  (e) => {
    if (!learnMode) return
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-target]')
    if (!target || target.id === 'btnLearn') return
    e.preventDefault()
    e.stopPropagation()
    document.querySelector('.learning')?.classList.remove('learning')
    target.classList.add('learning')
    learnTarget = target.dataset.target ?? null
    $('learnHint').textContent = `「${learnTarget}」に割り当てます。コントローラーを動かしてください`
  },
  true
)

// ================= iPad（R16） =================
window.vj.onRemoteCommand((command: RemoteCommand) => {
  if (command.type === 'param') setParam(command.key, command.value)
  else if (command.type === 'setBpm') {
    clock.setBpm(command.bpm, performance.now())
    lastTapAt = performance.now()
    changed()
  } else if (command.type === 'action') runTarget(command.action.includes(':') ? command.action : `action:${command.action}`)
})

async function refreshRemote(): Promise<void> {
  const info = await window.vj.remoteInfo()
  renderRemote(info)
}
function renderRemote(info: Awaited<ReturnType<typeof window.vj.remoteInfo>>): void {
  $('remoteUrl').textContent = info.url
  $('remoteCode').textContent = info.code
  $<HTMLImageElement>('remoteQr').src = info.qrDataUrl
  $('remoteCount').textContent = String(info.clients.length)
  $('dotRemote').className = info.clients.length ? 'dot ok' : 'dot'
  const table = $('remoteClients')
  table.innerHTML = info.clients.length ? '<tr><th>接続中の端末</th><th></th></tr>' : ''
  for (const c of info.clients) {
    const tr = el('tr')
    const btn = el('button', {}, '切断')
    btn.onclick = () => void window.vj.disconnectRemote(c.id)
    const td = el('td')
    td.append(btn)
    tr.append(el('td', {}, c.address), td)
    table.append(tr)
  }
  if (info.clients.length) publish()
}
window.vj.onRemoteClients(renderRemote)

// ================= 出力ウィンドウからの通知 =================
let outputSize = ''
window.vj.onOutputEvent((event) => {
  switch (event.type) {
    case 'ready':
      $('dotOutput').className = 'dot ok'
      outputSize = `${event.width}×${event.height}`
      $('outputInfo').textContent = outputSize
      // 出力ウィンドウが開き直されたら、今の状態を送り直す
      send({ type: 'brightness', value: params.brightness })
      send({ type: 'fit', mode: params.fitMode })
      send({ type: 'blackout', on: blackout })
      send({ type: 'freeze', on: frozen })
      send({ type: 'testPattern', on: testPattern })
      send({ type: 'correction', value: corrections[activeCorrection] ?? DEFAULT_CORRECTION })
      sendOverlayLayout()
      lastOverlaySent = ''
      if (overlayContent) send({ type: 'overlay', content: overlayContent })
      if (manualStandby || autoStandby) updateStandby()
      if (currentItem) send({ type: 'show', item: currentItem, transition: 'cut', durationMs: 0, startSeconds: null, startRatio: rng() * 0.9 })
      if (nextItem) send({ type: 'preload', item: nextItem, startSeconds: nextStart.seconds, startRatio: nextStart.ratio })
      break
    case 'loadError':
      failedIds.add(event.itemId)
      log(`読み込めない素材を飛ばしました：${event.itemId}（${event.message}）`, true)
      renderFailed()
      if (currentItem?.id === event.itemId) switchNow(false)
      else if (nextItem?.id === event.itemId) prepareNext()
      break
    case 'fps':
      $('outputInfo').textContent = `${outputSize} ${event.value}fps`
      $('checkOutput').textContent = `出力 ${outputSize}・${event.value}fps`
      break
    case 'preview':
      showPreview(event.dataUrl)
      window.vj.publishPreview(event.dataUrl)
      break
    case 'mediaInfo':
      if (!durations.has(event.itemId)) {
        durations.set(event.itemId, event.duration)
        renderMediaList()
      }
      break
  }
})

// ================= 画面の部品 =================
function renderGroups(): void {
  const box = $('groups')
  box.innerHTML = ''
  groupNames().forEach((group, i) => {
    const b = el('button', { className: disabledGroups.has(group) ? '' : 'on' }, `${group} ${items.filter((m) => m.group === group).length}`)
    b.dataset.target = `group:${i}`
    b.onclick = () => toggleGroup(group)
    box.append(b)
  })
}

function renderMediaList(): void {
  const box = $('mediaList')
  box.innerHTML = ''
  for (const m of items.filter((x) => x.kind === 'video')) {
    const d = durations.get(m.id)
    const row = el('div', {}, `${m.name}${d ? `（${Math.round(d)}秒）` : ''}`)
    const cov = el('div', { className: 'cov' })
    const values = segments.coverage(m.id)
    const n = d ? SegmentTracker.segmentCount(d, params.segmentSeconds) : 0
    for (let i = 0; i < n; i++) cov.append(styled('i', `opacity:${0.12 + 0.88 * (values[i] ?? 0)}`))
    row.append(cov)
    box.append(row)
  }
}

function renderFailed(): void {
  const box = $('failedList')
  box.innerHTML = failedIds.size ? [...failedIds].map((id) => `<div class="warn">${id}</div>`).join('') : '<span class="hint">ありません</span>'
}

function renderPresets(): void {
  const box = $('presets')
  box.innerHTML = ''
  const sel = $<HTMLSelectElement>('presetSelect')
  sel.innerHTML = ''
  presets.forEach((p, i) => {
    const b = el('button', { className: i === activePreset ? 'on' : '' }, `${i + 1}. ${p.name}`)
    b.dataset.index = String(i)
    b.dataset.target = `preset:${i}`
    b.onclick = () => applyPreset(i)
    box.append(b)
    sel.append(el('option', { value: String(i) }, p.name))
  })
  sel.value = String(activePreset)
}

function buildParamPanels(): void {
  const add = (box: string, keys: (keyof Params)[]): void => {
    const container = $(box)
    container.innerHTML = ''
    for (const key of keys) container.append(paramSlider(key, () => params[key] as number, (v) => setParam(key, v)))
  }
  add('params', ['chaos', 'switchProbability', 'effectProbability', 'effectReactivity', 'transitionMaxBeats', 'brightness'])
  add('fxParams', ['effectProbability', 'effectReactivity', 'effectMaxBeats', 'maxSimultaneousEffects', 'transitionMaxBeats'])
  add('moreParams', ['videoRatio', 'maxHoldBeats', 'gainDb', 'noiseGateDb', 'silenceSeconds', 'segmentSeconds'])
  add('overlayParams', ['overlayProbability', 'overlayDurationBeats', 'overlaySize', 'overlayOpacity'])
}

// ---- 効果の選択画面（R14） ----
let fxView: 'effects' | 'transitions' = 'effects'
let trySelected: string = 'rgb'
const CATEGORY_NAMES = { color: '色系', shape: '形系', move: '動き系', light: '光系' } as const

function renderCards(): void {
  lastCardsKey = JSON.stringify([params.effects, params.transitions, effects.active.map((a) => a.id), fxView, trySelected])
  const box = $('cards')
  box.innerHTML = ''
  const isFx = fxView === 'effects'
  const ids: string[] = isFx ? [...EFFECT_IDS] : [...TRANSITION_IDS]
  const setting = (id: string): { enabled: boolean; weight: number } => (isFx ? params.effects[id as EffectId] : params.transitions[id as TransitionKind])
  const total = ids.reduce((a, id) => a + (setting(id).enabled ? setting(id).weight : 0), 0) || 1
  const colorOf = (id: string): string => (isFx ? `var(--c-${EFFECTS[id as EffectId].category})` : 'var(--accent)')
  $('fxOnCount').textContent = `オン ${ids.filter((id) => setting(id).enabled).length} / ${ids.length}`

  const dist = $('dist')
  dist.innerHTML = ''
  for (const id of ids) {
    const s = setting(id)
    if (s.enabled && s.weight > 0) dist.append(styled('i', `width:${(s.weight / total) * 100}%; background:${colorOf(id)}`))
  }

  const chips = $('catChips')
  chips.innerHTML = ''
  if (isFx) {
    for (const cat of Object.keys(CATEGORY_NAMES) as (keyof typeof CATEGORY_NAMES)[]) {
      const members = EFFECT_IDS.filter((id) => EFFECTS[id].category === cat)
      const anyOn = members.some((id) => params.effects[id].enabled)
      const share = members.reduce((a, id) => a + (params.effects[id].enabled ? params.effects[id].weight : 0), 0) / total
      const b = el('button', {}, `${CATEGORY_NAMES[cat]} ${anyOn ? Math.round(share * 100) + '%' : 'オフ'}（まとめて${anyOn ? 'オフ' : 'オン'}）`)
      b.onclick = () => {
        for (const id of members) params.effects[id].enabled = !anyOn
        changed()
      }
      chips.append(b)
    }
  }

  for (const id of ids) {
    const s = setting(id)
    const info = isFx ? EFFECTS[id as EffectId] : null
    const card = el('div', { className: `card${trySelected === id ? ' sel' : ''}${s.enabled ? '' : ' off'}` })
    card.dataset.target = isFx ? `fx:${id}` : `tr:${id}`
    card.style.setProperty('--cat', colorOf(id))
    const thumb = el('div', { className: 'thumb' })
    thumb.append(el('div', { className: `sample fx-${id}` }))
    if (info?.flashing) thumb.append(el('span', { className: 'badge warn' }, '点滅制限'))
    const active = effects.active.find((a) => a.id === id)
    if (active) thumb.append(el('span', { className: 'badge act' }, `動作中（${Math.round(active.endBeat - active.startBeat)}拍）`))
    const body = el('div', { className: 'body' })
    const name = el('div', { className: 'name' }, isFx ? info?.name : TRANSITION_NAMES[id as TransitionKind])
    const sw = el('button', { className: `sw${s.enabled ? ' on' : ''}`, title: 'オン・オフ' })
    sw.append(el('span'))
    sw.onclick = (e) => {
      e.stopPropagation()
      if (isFx) toggleEffect(id as EffectId)
      else toggleTransition(id as TransitionKind)
    }
    name.append(sw)
    const weight = el('input', { type: 'range', min: '0', max: '100', value: String(s.weight) })
    weight.onclick = (e) => e.stopPropagation()
    weight.onchange = () => {
      s.weight = Number(weight.value)
      changed()
    }
    const rate = el('div', { className: 'rate' })
    const bar = el('div')
    bar.append(styled('i', `width:${s.enabled ? (s.weight / total) * 100 : 0}%; background:${colorOf(id)}`))
    rate.append(bar, el('b', {}, `約${s.enabled ? Math.round((s.weight / total) * 100) : 0}%`))
    body.append(name, el('div', { className: 'desc' }, info?.description ?? ''), el('div', { className: 'hint' }, `出やすさ ${s.weight}`), weight, rate)
    card.append(thumb, body)
    card.onclick = () => {
      trySelected = id
      $('tryThumb').innerHTML = `<div class="sample fx-${id}"></div>`
      $('tryName').textContent = isFx ? (info?.name ?? '') : TRANSITION_NAMES[id as TransitionKind]
      $('tryDesc').textContent = info?.description ?? '次の切り替えでこのトランジションを使います'
      renderCards()
    }
    box.append(card)
  }
}

// ---- 出力補正（R17） ----
function correction(): OutputCorrection {
  corrections[activeCorrection] ??= structuredClone(DEFAULT_CORRECTION)
  return corrections[activeCorrection]
}

function renderCorrection(): void {
  const c = correction()
  const box = $('corrBox')
  box.querySelectorAll('.handle').forEach((h) => h.remove())
  $('corrPoly').setAttribute('points', c.corners.map((p) => `${p.x * 100},${p.y * 100}`).join(' '))
  c.corners.forEach((p, i) => {
    const h = el('div', { className: 'handle', title: ['左上', '右上', '右下', '左下'][i] })
    h.style.left = `${p.x * 100}%`
    h.style.top = `${p.y * 100}%`
    h.onpointerdown = (e) => {
      h.setPointerCapture(e.pointerId)
      h.onpointermove = (ev) => {
        const r = box.getBoundingClientRect()
        p.x = Math.min(1.2, Math.max(-0.2, (ev.clientX - r.left) / r.width))
        p.y = Math.min(1.2, Math.max(-0.2, (ev.clientY - r.top) / r.height))
        h.style.left = `${p.x * 100}%`
        h.style.top = `${p.y * 100}%`
        $('corrPoly').setAttribute('points', c.corners.map((q) => `${q.x * 100},${q.y * 100}`).join(' '))
        send({ type: 'correction', value: c })
      }
      h.onpointerup = () => {
        h.onpointermove = null
        changed()
      }
    }
    box.append(h)
  })
  const crop = $('cropParams')
  crop.innerHTML = ''
  for (const [side, label] of [['top', '上'], ['bottom', '下'], ['left', '左'], ['right', '右']] as const) {
    const l = el('label')
    const row = el('span', { className: 'r' })
    const v = el('span', {}, `${Math.round(c.crop[side] * 100)}%`)
    row.append(el('span', {}, `${label}を切り詰め`), v)
    const input = el('input', { type: 'range', min: '0', max: '0.45', step: '0.005', value: String(c.crop[side]) })
    input.oninput = () => {
      c.crop[side] = Number(input.value)
      v.textContent = `${Math.round(c.crop[side] * 100)}%`
      send({ type: 'correction', value: c })
      changed()
    }
    l.append(row, input)
    crop.append(l)
  }
  const sel = $<HTMLSelectElement>('corrProfile')
  sel.innerHTML = ''
  for (const name of Object.keys(corrections)) sel.append(el('option', { value: name }, name))
  sel.value = activeCorrection
}

// ---- タブ ----
let currentTab = 'live'
function selectTab(name: string): void {
  currentTab = name
  for (const b of $('tabs').children) b.classList.toggle('sel', (b as HTMLElement).dataset.tab === name)
  for (const t of document.querySelectorAll('.tab')) t.classList.toggle('sel', t.id === `tab-${name}`)
  if (name === 'fx') renderCards()
  if (name === 'corr') renderCorrection()
  if (name === 'settings') {
    renderMidiTable()
    void refreshRemote()
  }
}

// プレビュー（R8）：次の画像を読み終えてから差し替え、読み込み中に空白が見えないようにする
let previewDecoding = false
function showPreview(dataUrl: string): void {
  if (previewDecoding) return
  previewDecoding = true
  const img = new Image()
  img.src = dataUrl
  img
    .decode()
    .then(() => {
      $<HTMLImageElement>('preview').src = dataUrl
      if (currentTab === 'corr') $<HTMLImageElement>('corrPreview').src = dataUrl
    })
    .catch(() => undefined)
    .finally(() => {
      previewDecoding = false
    })
}

// ================= ボタンとキーボード =================
function wire(): void {
  for (const b of $('tabs').children) (b as HTMLElement).onclick = () => selectTab((b as HTMLElement).dataset.tab ?? 'live')
  $('btnFolder').onclick = async () => {
    const folder = await window.vj.pickMediaFolder()
    if (!folder) return
    try {
      await loadFolder(folder)
      saveSoon()
    } catch (e) {
      log(`素材フォルダを読み込めませんでした：${e instanceof Error ? e.message : String(e)}`, true)
    }
  }
  $('btnBlackout').onclick = () => runTarget('action:blackout')
  $('btnFreeze').onclick = () => runTarget('action:freeze')
  $('btnNext').onclick = () => runTarget('action:next')
  $('btnStandby').onclick = () => runTarget('action:standby')
  $('btnTap').onclick = () => runTarget('action:tap')
  $('btnFxNow').onclick = () => runTarget('action:fxNow')
  $('btnTest').onclick = () => runTarget('action:testPattern')
  $('btnCorrTest').onclick = () => runTarget('action:testPattern')
  $<HTMLSelectElement>('tempoMode').onchange = (e) => runTarget(`tempo:${(e.target as HTMLSelectElement).value}`)
  $<HTMLSelectElement>('interval').onchange = (e) => runTarget(`interval:${(e.target as HTMLSelectElement).value}`)
  $<HTMLSelectElement>('presetSelect').onchange = (e) => applyPreset(Number((e.target as HTMLSelectElement).value))
  $('btnPresetSave').onclick = () => {
    const name = $<HTMLInputElement>('presetName').value.trim() || presets[activePreset]?.name || `プリセット${presets.length + 1}`
    const preset: Preset = { name, params: structuredClone(params), disabledGroups: [...disabledGroups] }
    const i = presets.findIndex((p) => p.name === name)
    if (i >= 0) presets[i] = preset
    else presets.push(preset)
    activePreset = i >= 0 ? i : presets.length - 1
    $<HTMLInputElement>('presetName').value = ''
    renderPresets()
    log(`プリセット「${name}」を保存しました`)
    changed()
  }
  $('btnPresetDelete').onclick = () => {
    if (presets.length <= 1) return
    const [removed] = presets.splice(activePreset, 1)
    activePreset = 0
    renderPresets()
    log(`プリセット「${removed.name}」を削除しました`)
    changed()
  }
  $('fxTabEffects').onclick = () => {
    fxView = 'effects'
    trySelected = 'rgb'
    $('fxTabEffects').classList.add('on')
    $('fxTabTransitions').classList.remove('on')
    renderCards()
  }
  $('fxTabTransitions').onclick = () => {
    fxView = 'transitions'
    trySelected = 'crossfade'
    $('fxTabTransitions').classList.add('on')
    $('fxTabEffects').classList.remove('on')
    renderCards()
  }
  $('btnTryOut').onclick = () => {
    if (fxView === 'effects') {
      const pos = clock.position(performance.now())
      // 次の拍で発動する
      window.setTimeout(() => triggerEffect(trySelected as EffectId), Math.max(0, (Math.ceil(pos) - pos) * clock.beatMs))
    } else runTarget(`tr:${trySelected}`)
  }
  $<HTMLSelectElement>('corrProfile').onchange = (e) => {
    activeCorrection = (e.target as HTMLSelectElement).value
    send({ type: 'correction', value: correction() })
    renderCorrection()
    changed()
  }
  $('btnCorrSaveAs').onclick = () => {
    const name = $<HTMLInputElement>('corrName').value.trim()
    if (!name) return
    corrections[name] = structuredClone(correction())
    activeCorrection = name
    $<HTMLInputElement>('corrName').value = ''
    renderCorrection()
    changed()
  }
  $('btnCorrDelete').onclick = () => {
    if (Object.keys(corrections).length <= 1) return
    delete corrections[activeCorrection]
    activeCorrection = Object.keys(corrections)[0]
    send({ type: 'correction', value: correction() })
    renderCorrection()
    changed()
  }
  $('btnCorrReset').onclick = () => {
    corrections[activeCorrection] = structuredClone(DEFAULT_CORRECTION)
    send({ type: 'correction', value: correction() })
    renderCorrection()
    changed()
  }
  $<HTMLSelectElement>('fitMode').onchange = (e) => {
    params.fitMode = (e.target as HTMLSelectElement).value as Params['fitMode']
    send({ type: 'fit', mode: params.fitMode })
    changed()
  }
  $<HTMLSelectElement>('silenceMode').onchange = (e) => {
    params.silenceMode = (e.target as HTMLSelectElement).value as Params['silenceMode']
    if (params.silenceMode === 'continue' && autoStandby) {
      autoStandby = false
      updateStandby()
    }
    changed()
  }
  $<HTMLSelectElement>('silenceFade').onchange = (e) => {
    params.silenceFadeSeconds = Number((e.target as HTMLSelectElement).value)
    changed()
  }
  $<HTMLInputElement>('longBoost').onchange = (e) => {
    params.longVideoBoost = (e.target as HTMLInputElement).checked
    changed()
  }
  $('btnResetCounts').onclick = () => {
    segments.reset()
    renderMediaList()
    log('動画の再生回数の記録を消しました')
    changed()
  }
  $<HTMLInputElement>('flashLimit').onchange = (e) => {
    params.flashLimitEnabled = (e.target as HTMLInputElement).checked
    if (!params.flashLimitEnabled) log('点滅の制限を解除しました', true)
    changed()
  }
  // ロゴ・文字の重ね表示（R22）
  $('btnOverlay').onclick = () => runTarget('action:overlay')
  $<HTMLInputElement>('overlayAuto').onchange = (e) => {
    params.overlayAuto = (e.target as HTMLInputElement).checked
    changed()
  }
  $<HTMLSelectElement>('overlayInterval').onchange = (e) => {
    params.overlayIntervalBeats = Number((e.target as HTMLSelectElement).value) as Params['overlayIntervalBeats']
    changed()
  }
  $<HTMLSelectElement>('overlayPosition').onchange = (e) => {
    params.overlayPosition = (e.target as HTMLSelectElement).value as Params['overlayPosition']
    sendOverlayLayout()
    changed()
  }
  $<HTMLInputElement>('overlayPulse').onchange = (e) => {
    params.overlayPulse = (e.target as HTMLInputElement).checked
    changed()
  }
  const fontSelect = $<HTMLSelectElement>('ovFont')
  for (const [key, f] of Object.entries(OVERLAY_FONTS)) fontSelect.append(el('option', { value: key }, f.name))
  $('btnOvAdd').onclick = () => {
    const input = $<HTMLInputElement>('ovText')
    const text = input.value.trim()
    if (!text) return
    const entry = { text, font: fontSelect.value, color: $<HTMLInputElement>('ovColor').value }
    // 同じ文字・フォント・色はひとつだけにする
    if (overlayTexts.some((t) => t.text === entry.text && t.font === entry.font && t.color === entry.color)) {
      input.value = ''
      return
    }
    overlayTexts.push(entry)
    input.value = ''
    renderOverlayTexts()
    changed()
  }
  $<HTMLSelectElement>('midiDevice').onchange = renderMidiTable
  $('btnLearn').onclick = () => {
    learnMode = !learnMode
    learnTarget = null
    document.body.classList.toggle('learn', learnMode)
    document.querySelector('.learning')?.classList.remove('learning')
    $('btnLearn').classList.toggle('on', learnMode)
    $('learnHint').textContent = learnMode
      ? '割り当てたいボタンやスライダーをクリックしてください（点線の付いた部品）'
      : '「MIDIラーン」を押し、割り当てたいボタンやスライダーをクリックしてから、コントローラーを動かしてください。'
  }
  $('btnMidiDefault').onclick = () => {
    const name = $<HTMLSelectElement>('midiDevice').value
    if (!name) return
    delete midiBindings[name]
    ledCache.delete(name)
    renderMidiTable()
    changed()
  }

  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.repeat) return
    const key = e.key.toLowerCase()
    if (/^[1-9]$/.test(key)) return applyPreset(Number(key) - 1)
    const map: Record<string, string> = { b: 'action:blackout', f: 'action:freeze', t: 'action:testPattern', w: 'action:standby', e: 'action:fxNow', l: 'action:overlay', arrowright: 'action:next', ' ': 'action:tap' }
    const target = map[key]
    if (!target) return
    e.preventDefault()
    runTarget(target)
  })
}

// ================= 起動 =================
async function init(): Promise<void> {
  const saved = await window.vj.loadSettings()
  if (saved) {
    params = mergeParams(saved.params)
    audioDeviceId = saved.audioDeviceId ?? null
    disabledGroups = new Set(saved.disabledGroups ?? [])
    if (saved.presets?.length) presets = saved.presets.map((p) => ({ ...p, params: mergeParams(p.params) }))
    activePreset = Math.min(saved.activePreset ?? 0, presets.length - 1)
    midiBindings = saved.midi ?? {}
    if (saved.corrections && Object.keys(saved.corrections).length) corrections = saved.corrections
    activeCorrection = saved.activeCorrection && corrections[saved.activeCorrection] ? saved.activeCorrection : Object.keys(corrections)[0]
    segments.counts = saved.segmentCounts ?? {}
    overlayTexts = saved.overlayTexts ?? []
  }
  clock = new BeatClock(120, performance.now())
  wire()
  buildParamPanels()
  syncInputs()
  renderStatus()
  send({ type: 'correction', value: correction() })
  sendOverlayLayout()
  renderOverlayTexts()
  await setupAudio()
  try {
    await midi.start()
  } catch (e) {
    log(`MIDI を使えません：${e instanceof Error ? e.message : String(e)}`, true)
  }
  void refreshRemote()
  if (saved?.mediaFolder) {
    try {
      await loadFolder(saved.mediaFolder)
    } catch {
      log('前回の素材フォルダを開けませんでした。選び直してください', true)
    }
  }
}

void init()
