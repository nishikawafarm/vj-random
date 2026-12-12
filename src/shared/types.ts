// 操作ウィンドウ・出力ウィンドウ・メインプロセス・iPad で共有する型

export type MediaKind = 'image' | 'video'

export interface MediaItem {
  /** 素材フォルダからの相対パス（ID として使う） */
  id: string
  /** 出力ウィンドウが読み込む URL（vjmedia:// スキーム） */
  url: string
  name: string
  kind: MediaKind
  /** サブフォルダ名。直下の素材は「未分類」 */
  group: string
  /** 出やすさ（0〜100） */
  weight: number
  /** 除外フラグ */
  excluded: boolean
}

/** 待機画像を入れるサブフォルダ名（ランダム切り替えの対象から外す、R13） */
export const STANDBY_GROUP = '待機画像'
/** ロゴ・文字の重ね表示（R22）に使う画像を入れるフォルダ。ランダム切り替えには使わない */
export const LOGO_GROUP = 'ロゴ'

export const TRANSITION_IDS = ['cut', 'crossfade', 'wipe', 'zoom', 'noise', 'glitch', 'slide'] as const
export type TransitionKind = (typeof TRANSITION_IDS)[number]

/** エフェクト（R4）。順番は出力シェーダーの uFx 配列と対応する */
export const EFFECT_IDS = ['rgb', 'glitch', 'invert', 'hue', 'mosaic', 'kaleido', 'zoom', 'blur', 'feedback', 'strobe', 'infzoom', 'shake', 'rotate', 'tile', 'poster', 'neon', 'glow'] as const
export type EffectId = (typeof EFFECT_IDS)[number]

export type EffectCategory = 'color' | 'shape' | 'move' | 'light'
export type Band = 'low' | 'mid' | 'high' | 'all'

export interface EffectInfo {
  id: EffectId
  name: string
  description: string
  category: EffectCategory
  /** 強さに使う音の帯域 */
  band: Band
  /** 点滅の制限（R11）の対象か */
  flashing: boolean
}

export const EFFECTS: Record<EffectId, EffectInfo> = {
  rgb: { id: 'rgb', name: 'RGBずらし', description: '赤・緑・青をずらして輪郭をにじませる', category: 'color', band: 'low', flashing: false },
  glitch: { id: 'glitch', name: 'グリッチ', description: 'ブロック状のずれとノイズを入れる', category: 'shape', band: 'mid', flashing: false },
  invert: { id: 'invert', name: '色反転', description: '色を反転させる。点滅を伴う', category: 'color', band: 'low', flashing: true },
  hue: { id: 'hue', name: '色相回転', description: '色味をゆっくり回していく', category: 'color', band: 'all', flashing: false },
  mosaic: { id: 'mosaic', name: 'モザイク', description: '粗いドットのように崩す', category: 'shape', band: 'mid', flashing: false },
  kaleido: { id: 'kaleido', name: '万華鏡', description: '鏡像で分割して回転させる', category: 'shape', band: 'all', flashing: false },
  zoom: { id: 'zoom', name: 'ズーム脈動', description: '拍に合わせて拡大・縮小する', category: 'move', band: 'low', flashing: false },
  blur: { id: 'blur', name: 'ぼかし', description: '高音に合わせて画面をぼかす', category: 'move', band: 'high', flashing: false },
  feedback: { id: 'feedback', name: 'フィードバック', description: '前の画面を残像として重ねる', category: 'move', band: 'all', flashing: false },
  strobe: { id: 'strobe', name: 'ストロボ', description: '白く光らせる。1秒3回までに制限', category: 'light', band: 'low', flashing: true },
  infzoom: { id: 'infzoom', name: '無限ズーム', description: '入れ子になった画面の奥へズームし続ける', category: 'move', band: 'low', flashing: false },
  shake: { id: 'shake', name: '揺れ', description: '低音に合わせて画面をガクガク揺らす', category: 'move', band: 'low', flashing: false },
  rotate: { id: 'rotate', name: '回転', description: '画面全体をゆっくり回す', category: 'move', band: 'all', flashing: false },
  tile: { id: 'tile', name: 'タイル分割', description: '画面を分けて同じ映像を並べる', category: 'shape', band: 'mid', flashing: false },
  poster: { id: 'poster', name: 'ポスター調', description: '色の段階を減らしてイラストのようにする', category: 'color', band: 'mid', flashing: false },
  neon: { id: 'neon', name: '輪郭ネオン', description: '輪郭を色の変わる光る線にする', category: 'light', band: 'high', flashing: false },
  glow: { id: 'glow', name: 'グロー', description: '明るいところを光でにじませる', category: 'light', band: 'all', flashing: false }
}

export const TRANSITION_NAMES: Record<TransitionKind, string> = {
  cut: 'カット',
  crossfade: 'クロスフェード',
  wipe: 'ワイプ',
  zoom: 'ズーム',
  noise: 'ノイズディゾルブ',
  glitch: 'グリッチ',
  slide: 'スライド'
}

export type FitMode = 'cover' | 'contain'

/** ロゴ・文字を置く位置（R22） */
export type OverlayPosition = 'center' | 'top' | 'bottom' | 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight'

export const OVERLAY_POSITION_NAMES: Record<OverlayPosition, string> = {
  center: '中央',
  top: '上',
  bottom: '下',
  topLeft: '左上',
  topRight: '右上',
  bottomLeft: '左下',
  bottomRight: '右下'
}

/** 重ねる文字（DJ ネームなど、R22） */
export interface OverlayText {
  text: string
  /** フォントの種類（OVERLAY_FONTS のキー） */
  font: string
  /** 色（#rrggbb） */
  color: string
}

/** 文字に使えるフォント（Mac に最初から入っているもの） */
export const OVERLAY_FONTS: Record<string, { name: string; css: string }> = {
  gothic: { name: 'ゴシック（太）', css: '800 200px "Hiragino Sans", "ヒラギノ角ゴシック", sans-serif' },
  mincho: { name: '明朝', css: '600 200px "Hiragino Mincho ProN", "ヒラギノ明朝 ProN", serif' },
  futura: { name: 'Futura', css: 'bold 200px Futura, "Avenir Next", sans-serif' },
  avenir: { name: 'Avenir Next（太）', css: '800 200px "Avenir Next", "Helvetica Neue", sans-serif' },
  impact: { name: 'Impact', css: '200px Impact, "Arial Black", sans-serif' }
}

/** 重ねる中身（R22） */
export type OverlayContent = { kind: 'image'; item: MediaItem } | { kind: 'text'; text: OverlayText }

/** ロゴ・文字の置き方（R22） */
export interface OverlayLayout {
  position: OverlayPosition
  /** 大きさ（画面の高さに対する %） */
  size: number
  /** 不透明度（%） */
  opacity: number
}
export type SilenceMode = 'standby' | 'blackout' | 'continue'

export interface Point {
  x: number
  y: number
}

/** 出力の位置・形の補正（R17）。座標は出力画面に対する割合（0〜1、左上が原点） */
export interface OutputCorrection {
  /** 映像の四隅を置く位置（左上・右上・右下・左下の順） */
  corners: [Point, Point, Point, Point]
  /** 上下左右の切り詰め（0〜0.45） */
  crop: { top: number; right: number; bottom: number; left: number }
}

export const DEFAULT_CORRECTION: OutputCorrection = {
  corners: [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 }
  ],
  crop: { top: 0, right: 0, bottom: 0, left: 0 }
}

/** 操作ウィンドウ → 出力ウィンドウへの命令 */
export type OutputCommand =
  | { type: 'show'; item: MediaItem; transition: TransitionKind; durationMs: number; startSeconds: number | null; startRatio: number }
  | { type: 'preload'; item: MediaItem; startSeconds: number | null; startRatio: number }
  | { type: 'blackout'; on: boolean }
  | { type: 'freeze'; on: boolean }
  | { type: 'brightness'; value: number }
  | { type: 'fit'; mode: FitMode }
  | { type: 'testPattern'; on: boolean }
  /** エフェクトの強さ（EFFECT_IDS の順、0〜1） */
  | { type: 'effects'; values: number[] }
  /** 無音時・手動の待機表示（R13） */
  | { type: 'standby'; on: boolean; item: MediaItem | null; fadeMs: number }
  | { type: 'correction'; value: OutputCorrection }
  /** ロゴ・文字の重ね表示（R22）：中身を差し替える（null で外す） */
  | { type: 'overlay'; content: OverlayContent | null }
  | { type: 'overlayLayout'; layout: OverlayLayout }
  /** フェードの度合い（0〜1）と脈動の大きさの倍率。毎フレーム送る */
  | { type: 'overlayLevel'; level: number; scale: number }

/** 出力ウィンドウ → 操作ウィンドウへの通知 */
export type OutputEvent =
  | { type: 'ready'; width: number; height: number }
  | { type: 'loadError'; itemId: string; message: string }
  | { type: 'fps'; value: number }
  | { type: 'preview'; dataUrl: string }
  /** 動画の長さが分かったとき（R15） */
  | { type: 'mediaInfo'; itemId: string; duration: number }

export interface ToggleWeight {
  enabled: boolean
  weight: number
}

export interface Params {
  /** カオス度 0〜100（各確率に倍率をかける） */
  chaos: number
  /** 抽選の間隔（拍） */
  intervalBeats: 4 | 8 | 16
  /** 切り替え確率 0〜100 */
  switchProbability: number
  /** 最長表示時間（拍） */
  maxHoldBeats: number
  /** 動画の割合 0〜100 */
  videoRatio: number
  /** 再登場までの間隔（個） */
  recentExclusion: number
  /** トランジションの長さ（拍）の範囲 */
  transitionMinBeats: number
  transitionMaxBeats: number
  /** 強いキックで切り替わったときはカットを優先する */
  cutOnStrongKick: boolean
  /** トランジションごとのオン／オフと重み（R5, R14） */
  transitions: Record<TransitionKind, ToggleWeight>
  /** エフェクトの発動確率 0〜100（R4） */
  effectProbability: number
  effectMinBeats: number
  effectMaxBeats: number
  /** 音への反応の強さ 0〜100 */
  effectReactivity: number
  maxSimultaneousEffects: number
  effects: Record<EffectId, ToggleWeight>
  /** 点滅の制限（R11）。解除は詳細設定からのみ */
  flashLimitEnabled: boolean
  /** 出力の明るさ 0〜100 */
  brightness: number
  /** 入力ゲイン（dB） */
  gainDb: number
  /** ノイズゲート（dB） */
  noiseGateDb: number
  tempoMode: 'auto' | 'tap' | 'autoWithTap'
  fitMode: FitMode
  /** 無音時の表示（R13） */
  silenceMode: SilenceMode
  silenceSeconds: number
  silenceFadeSeconds: number
  /** 長い動画（R15） */
  segmentSeconds: number
  longVideoBoost: boolean
  /** ロゴ・文字の重ね表示（R22）：たまに自動で出すか */
  overlayAuto: boolean
  /** 抽選の間隔（拍） */
  overlayIntervalBeats: 8 | 16 | 32 | 64
  /** 抽選に当たる確率 0〜100 */
  overlayProbability: number
  /** 1回に出す長さ（拍） */
  overlayDurationBeats: number
  overlayPosition: OverlayPosition
  /** 大きさ（画面の高さに対する %） */
  overlaySize: number
  /** 不透明度 0〜100 */
  overlayOpacity: number
  /** 拍に合わせて少し脈動させる */
  overlayPulse: boolean
}

export const DEFAULT_PARAMS: Params = {
  chaos: 50,
  intervalBeats: 8,
  switchProbability: 60,
  maxHoldBeats: 32,
  videoRatio: 70,
  recentExclusion: 10,
  transitionMinBeats: 1,
  transitionMaxBeats: 2,
  cutOnStrongKick: true,
  transitions: {
    cut: { enabled: true, weight: 30 },
    crossfade: { enabled: true, weight: 30 },
    wipe: { enabled: true, weight: 10 },
    zoom: { enabled: true, weight: 10 },
    noise: { enabled: true, weight: 10 },
    glitch: { enabled: true, weight: 5 },
    slide: { enabled: true, weight: 5 }
  },
  effectProbability: 20,
  effectMinBeats: 2,
  effectMaxBeats: 4,
  effectReactivity: 60,
  maxSimultaneousEffects: 2,
  effects: {
    rgb: { enabled: true, weight: 60 },
    glitch: { enabled: true, weight: 50 },
    invert: { enabled: true, weight: 20 },
    hue: { enabled: true, weight: 50 },
    mosaic: { enabled: true, weight: 30 },
    kaleido: { enabled: true, weight: 40 },
    zoom: { enabled: true, weight: 70 },
    blur: { enabled: true, weight: 30 },
    feedback: { enabled: true, weight: 50 },
    strobe: { enabled: false, weight: 50 },
    infzoom: { enabled: true, weight: 40 },
    shake: { enabled: true, weight: 40 },
    rotate: { enabled: true, weight: 30 },
    tile: { enabled: true, weight: 30 },
    poster: { enabled: true, weight: 30 },
    neon: { enabled: true, weight: 30 },
    glow: { enabled: true, weight: 40 }
  },
  flashLimitEnabled: true,
  brightness: 100,
  gainDb: 0,
  noiseGateDb: -60,
  tempoMode: 'autoWithTap',
  fitMode: 'cover',
  silenceMode: 'standby',
  silenceSeconds: 5,
  silenceFadeSeconds: 2,
  segmentSeconds: 30,
  longVideoBoost: false,
  overlayAuto: true,
  overlayIntervalBeats: 32,
  overlayProbability: 50,
  overlayDurationBeats: 8,
  overlayPosition: 'center',
  overlaySize: 30,
  overlayOpacity: 90,
  overlayPulse: false
}

/** 古い設定ファイルや一部だけの値を、今の形に補う */
export function mergeParams(saved: Partial<Params> | undefined | null): Params {
  const base = structuredClone(DEFAULT_PARAMS)
  if (!saved) return base
  const merged: Params = { ...base, ...saved }
  merged.effects = { ...base.effects, ...saved.effects }
  merged.transitions = { ...base.transitions, ...saved.transitions }
  // 第1段階の設定ファイルにあった古い項目は捨てる
  delete (merged as unknown as Record<string, unknown>)['transitionWeights']
  return merged
}

export interface Preset {
  name: string
  params: Params
  disabledGroups: string[]
}

/** 最初から入れておくプリセット（R9） */
export function defaultPresets(): Preset[] {
  const p = (name: string, patch: Partial<Params>): Preset => ({ name, params: mergeParams(patch), disabledGroups: [] })
  return [
    p('DJイベント', { chaos: 60, effectProbability: 25, silenceMode: 'standby' }),
    p('ライブ', { chaos: 50, effectProbability: 20, intervalBeats: 16, silenceMode: 'blackout' }),
    p('店舗', { chaos: 25, effectProbability: 8, intervalBeats: 16, transitionMinBeats: 2, transitionMaxBeats: 4, silenceMode: 'continue' })
  ]
}

/** MIDI の割り当て（R12） */
export interface MidiBinding {
  kind: 'cc' | 'note'
  channel: number
  number: number
  target: string
}

export interface Settings {
  mediaFolder: string | null
  audioDeviceId: string | null
  params: Params
  /** オフにしている素材グループ */
  disabledGroups: string[]
  presets: Preset[]
  activePreset: number
  /** 機器名ごとの MIDI 割り当て（R12） */
  midi: Record<string, MidiBinding[]>
  /** 会場ごとの出力補正（R17） */
  corrections: Record<string, OutputCorrection>
  activeCorrection: string
  /** 動画の区間ごとの再生回数（R15）。素材 ID → 区間ごとの回数 */
  segmentCounts: Record<string, number[]>
  /** 重ねる文字（R22） */
  overlayTexts: OverlayText[]
}

/** iPad などのリモート操作（R16） */
export type RemoteCommand =
  | { type: 'action'; action: string }
  | { type: 'param'; key: keyof Params; value: number }
  | { type: 'setBpm'; bpm: number }

/** 操作の状態（Mac の画面・iPad・MIDI のランプで共有する） */
export interface ControlState {
  bpm: number
  beat: number
  blackout: boolean
  frozen: boolean
  standby: boolean
  silent: boolean
  testPattern: boolean
  params: Params
  presets: string[]
  activePreset: number
  groups: { name: string; count: number; enabled: boolean }[]
  activeEffects: EffectId[]
  /** ロゴ・文字を重ねて表示中か（R22） */
  overlay: boolean
  nowName: string
  nextName: string
}

export interface RemoteInfo {
  url: string
  code: string
  qrDataUrl: string
  clients: { id: string; address: string }[]
}

export interface VjApi {
  pickMediaFolder(): Promise<string | null>
  scanMediaFolder(folder: string): Promise<MediaItem[]>
  loadSettings(): Promise<Partial<Settings> | null>
  saveSettings(settings: Settings): Promise<void>
  sendToOutput(command: OutputCommand): void
  onOutputEvent(listener: (event: OutputEvent) => void): void
  onOutputCommand(listener: (command: OutputCommand) => void): void
  emitOutputEvent(event: OutputEvent): void
  /** iPad（R16） */
  remoteInfo(): Promise<RemoteInfo>
  disconnectRemote(id: string): Promise<void>
  publishState(state: ControlState): void
  publishPreview(dataUrl: string): void
  onRemoteCommand(listener: (command: RemoteCommand) => void): void
  onRemoteClients(listener: (info: RemoteInfo) => void): void
}
