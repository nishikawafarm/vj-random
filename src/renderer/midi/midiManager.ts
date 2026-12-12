// Web MIDI の入出力（R12）。抜き差しに自動で対応する
import { parseMidi, type MidiMessage } from './midiMap'

export interface MidiDevice {
  id: string
  name: string
}

export class MidiManager {
  private access: MIDIAccess | null = null
  onMessage: (device: MidiDevice, msg: MidiMessage) => void = () => undefined
  onDevicesChanged: (devices: MidiDevice[]) => void = () => undefined

  async start(): Promise<void> {
    if (!navigator.requestMIDIAccess) throw new Error('この環境では MIDI が使えません')
    this.access = await navigator.requestMIDIAccess({ sysex: false })
    this.access.onstatechange = () => this.bind()
    this.bind()
  }

  get devices(): MidiDevice[] {
    if (!this.access) return []
    return [...this.access.inputs.values()].filter((i) => i.state === 'connected').map((i) => ({ id: i.id, name: i.name ?? '不明な機器' }))
  }

  private bind(): void {
    if (!this.access) return
    for (const input of this.access.inputs.values()) {
      input.onmidimessage = (e: MIDIMessageEvent) => {
        if (!e.data) return
        const msg = parseMidi(e.data)
        if (msg) this.onMessage({ id: input.id, name: input.name ?? '不明な機器' }, msg)
      }
    }
    this.onDevicesChanged(this.devices)
  }

  /** 機器名で出力先を探して送る（ランプの点灯用） */
  send(deviceName: string, bytes: number[][]): void {
    if (!this.access || bytes.length === 0) return
    for (const output of this.access.outputs.values()) {
      if (output.state !== 'connected' || output.name !== deviceName) continue
      for (const b of bytes) output.send(b)
    }
  }
}
