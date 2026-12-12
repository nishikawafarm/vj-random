// iPad からの操作（R16）：HTTP で操作画面を配り、WebSocket で操作と状態をやりとりする
import { createServer, type Server } from 'node:http'
import { networkInterfaces } from 'node:os'
import { randomInt, randomUUID } from 'node:crypto'
import QRCode from 'qrcode'
import { WebSocketServer, type WebSocket } from 'ws'
import type { ControlState, RemoteCommand, RemoteInfo } from '../shared/types'
import remoteHtml from './remote.html?raw'

const PREFERRED_PORT = 8730

interface Client {
  id: string
  address: string
  socket: WebSocket
  authed: boolean
}

export class RemoteServer {
  private server: Server | null = null
  private wss: WebSocketServer | null = null
  private clients = new Map<string, Client>()
  private port = 0
  private lastState: ControlState | null = null
  readonly code = String(randomInt(0, 10000)).padStart(4, '0')

  constructor(
    private readonly onCommand: (command: RemoteCommand) => void,
    private readonly onClientsChanged: () => void
  ) {}

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      if (req.url === '/' || req.url?.startsWith('/?')) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end(remoteHtml)
        return
      }
      res.writeHead(404)
      res.end()
    })
    this.wss = new WebSocketServer({ server: this.server, path: '/ws' })
    this.wss.on('connection', (socket, req) => this.accept(socket, req.socket.remoteAddress ?? '不明'))
    this.port = await new Promise<number>((resolve, reject) => {
      const server = this.server
      if (!server) return reject(new Error('サーバーがありません'))
      server.once('error', () => {
        // 決まったポートが使えなければ空いているポートで開く
        server.listen(0, '0.0.0.0', () => resolve((server.address() as { port: number }).port))
      })
      server.listen(PREFERRED_PORT, '0.0.0.0', () => resolve(PREFERRED_PORT))
    })
  }

  private accept(socket: WebSocket, address: string): void {
    const client: Client = { id: randomUUID(), address: address.replace(/^::ffff:/, ''), socket, authed: false }
    this.clients.set(client.id, client)
    socket.on('message', (raw) => {
      let msg: unknown
      try {
        msg = JSON.parse(String(raw))
      } catch {
        return
      }
      if (!msg || typeof msg !== 'object') return
      const m = msg as Record<string, unknown>
      if (!client.authed) {
        if (m.type === 'auth' && m.code === this.code) {
          client.authed = true
          socket.send(JSON.stringify({ type: 'authed' }))
          if (this.lastState) socket.send(JSON.stringify({ type: 'state', state: this.lastState }))
          this.onClientsChanged()
        } else {
          socket.send(JSON.stringify({ type: 'authFailed' }))
        }
        return
      }
      if (m.type === 'command' && m.command && typeof m.command === 'object') this.onCommand(m.command as RemoteCommand)
    })
    socket.on('close', () => {
      this.clients.delete(client.id)
      this.onClientsChanged()
    })
    socket.on('error', () => socket.close())
  }

  private broadcast(payload: string): void {
    for (const c of this.clients.values()) if (c.authed && c.socket.readyState === c.socket.OPEN) c.socket.send(payload)
  }

  publishState(state: ControlState): void {
    this.lastState = state
    this.broadcast(JSON.stringify({ type: 'state', state }))
  }

  publishPreview(dataUrl: string): void {
    this.broadcast(JSON.stringify({ type: 'preview', dataUrl }))
  }

  disconnect(id: string): void {
    this.clients.get(id)?.socket.close()
  }

  async info(): Promise<RemoteInfo> {
    const url = `http://${localAddress()}:${this.port}/`
    return {
      url,
      code: this.code,
      qrDataUrl: await QRCode.toDataURL(url, { margin: 1, width: 200 }),
      clients: [...this.clients.values()].filter((c) => c.authed).map((c) => ({ id: c.id, address: c.address }))
    }
  }

  stop(): void {
    this.wss?.close()
    this.server?.close()
  }
}

/** Wi-Fi などの IPv4 アドレス（見つからなければ localhost） */
function localAddress(): string {
  for (const list of Object.values(networkInterfaces())) {
    for (const net of list ?? []) {
      if (net.family === 'IPv4' && !net.internal) return net.address
    }
  }
  return 'localhost'
}
