// 操作ウィンドウ・出力ウィンドウ・メインプロセスで共有する型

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

export type TransitionKind =
  | 'cut'
  | 'crossfade'
  | 'wipe'
  | 'zoom'
  | 'noise'
  | 'glitch'
  | 'slide'

export type FitMode = 'cover' | 'contain'

/** 操作ウィンドウ → 出力ウィンドウへの命令 */
export type OutputCommand =
  | { type: 'show'; item: MediaItem; transition: TransitionKind; durationMs: number; startRatio: number }
  | { type: 'preload'; item: MediaItem; startRatio: number }
  | { type: 'blackout'; on: boolean }
  | { type: 'freeze'; on: boolean }
  | { type: 'brightness'; value: number }
  | { type: 'fit'; mode: FitMode }
  | { type: 'testPattern'; on: boolean }

/** 出力ウィンドウ → 操作ウィンドウへの通知 */
export type OutputEvent =
  | { type: 'ready'; width: number; height: number }
  | { type: 'loadError'; itemId: string; message: string }
  | { type: 'fps'; value: number }
  | { type: 'preview'; dataUrl: string }

export interface Settings {
  mediaFolder: string | null
  audioDeviceId: string | null
  params: Params
  /** オフにしている素材グループ */
  disabledGroups: string[]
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
  /** カット（トランジションなし）を優先する強いキック時の動作 */
  cutOnStrongKick: boolean
  /** トランジションの重み */
  transitionWeights: Record<TransitionKind, number>
  /** 出力の明るさ 0〜100 */
  brightness: number
  /** 入力ゲイン（dB） */
  gainDb: number
  /** ノイズゲート（dB） */
  noiseGateDb: number
  /** テンポのモード */
  tempoMode: 'auto' | 'tap' | 'autoWithTap'
  fitMode: FitMode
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
  transitionWeights: { cut: 30, crossfade: 30, wipe: 10, zoom: 10, noise: 10, glitch: 5, slide: 5 },
  brightness: 100,
  gainDb: 0,
  noiseGateDb: -60,
  tempoMode: 'autoWithTap',
  fitMode: 'cover'
}

export interface VjApi {
  pickMediaFolder(): Promise<string | null>
  scanMediaFolder(folder: string): Promise<MediaItem[]>
  loadSettings(): Promise<Settings | null>
  saveSettings(settings: Settings): Promise<void>
  sendToOutput(command: OutputCommand): void
  onOutputEvent(listener: (event: OutputEvent) => void): void
  onOutputCommand(listener: (command: OutputCommand) => void): void
  emitOutputEvent(event: OutputEvent): void
}
