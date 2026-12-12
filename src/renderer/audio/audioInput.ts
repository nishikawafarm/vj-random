// 音声入力と解析（R3）：入力デバイスを開き、レベル・帯域ごとの音量・オンセットを出す
import { OnsetDetector } from './onsetDetector'

export interface AudioFrame {
  /** 入力レベル（dBFS） */
  levelDb: number
  /** 帯域ごとの音量 0〜1 */
  low: number
  mid: number
  high: number
  onset: boolean
  onsetStrength: number
  /** ノイズゲートを下回って無音とみなしている時間（ミリ秒） */
  silentMs: number
}

export interface AudioDeviceInfo {
  deviceId: string
  label: string
}

export async function listAudioInputs(): Promise<AudioDeviceInfo[]> {
  // ラベルを得るには一度許可が必要
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true })
    s.getTracks().forEach((t) => t.stop())
  } catch {
    // 許可されなかった場合はラベル無しで一覧だけ返す
  }
  const devices = await navigator.mediaDevices.enumerateDevices()
  return devices
    .filter((d) => d.kind === 'audioinput')
    .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `入力 ${i + 1}` }))
}

export class AudioInput {
  private ctx: AudioContext | null = null
  private stream: MediaStream | null = null
  private analyser: AnalyserNode | null = null
  private gainNode: GainNode | null = null
  private timer: number | null = null
  private freq = new Float32Array(0)
  private time = new Float32Array(0)
  private detector = new OnsetDetector()
  private silentSince: number | null = null
  noiseGateDb = -60

  constructor(private readonly onFrame: (frame: AudioFrame) => void) {}

  async start(deviceId: string | null): Promise<void> {
    await this.stop()
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        // リズム解析のため、OS の音声加工はすべて切る
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false
      }
    })
    this.ctx = new AudioContext({ latencyHint: 'interactive' })
    const source = this.ctx.createMediaStreamSource(this.stream)
    this.gainNode = this.ctx.createGain()
    this.analyser = this.ctx.createAnalyser()
    this.analyser.fftSize = 1024
    this.analyser.smoothingTimeConstant = 0
    source.connect(this.gainNode).connect(this.analyser)
    this.freq = new Float32Array(this.analyser.frequencyBinCount)
    this.time = new Float32Array(this.analyser.fftSize)
    this.detector = new OnsetDetector()
    // 約 10 ミリ秒ごとに解析する（画面が隠れていても止まらないよう setInterval を使う）
    this.timer = window.setInterval(() => this.tick(), 10)
  }

  setGainDb(db: number): void {
    if (this.gainNode) this.gainNode.gain.value = Math.pow(10, db / 20)
  }

  async stop(): Promise<void> {
    if (this.timer !== null) window.clearInterval(this.timer)
    this.timer = null
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    if (this.ctx) await this.ctx.close()
    this.ctx = null
  }

  private tick(): void {
    if (!this.analyser || !this.ctx) return
    const now = performance.now()
    this.analyser.getFloatTimeDomainData(this.time)
    let sum = 0
    for (const v of this.time) sum += v * v
    const rms = Math.sqrt(sum / this.time.length)
    const levelDb = 20 * Math.log10(rms + 1e-9)

    this.analyser.getFloatFrequencyData(this.freq)
    const binHz = this.ctx.sampleRate / this.analyser.fftSize
    const band = (fromHz: number, toHz: number): number => {
      const a = Math.max(1, Math.floor(fromHz / binHz))
      const b = Math.min(this.freq.length - 1, Math.ceil(toHz / binHz))
      let acc = 0
      for (let i = a; i <= b; i++) acc += Math.pow(10, this.freq[i] / 20)
      return acc / Math.max(1, b - a + 1)
    }
    // 見やすい 0〜1 に丸める
    const norm = (v: number): number => Math.min(1, Math.max(0, (20 * Math.log10(v + 1e-9) + 70) / 60))
    const low = norm(band(30, 150))
    const mid = norm(band(150, 2000))
    const high = norm(band(2000, 12000))

    const gated = levelDb < this.noiseGateDb
    if (gated) this.silentSince ??= now
    else this.silentSince = null
    const result = gated ? { onset: false, strength: 0 } : this.detector.process(low, now)

    this.onFrame({
      levelDb,
      low,
      mid,
      high,
      onset: result.onset,
      onsetStrength: result.strength,
      silentMs: this.silentSince === null ? 0 : now - this.silentSince
    })
  }
}
