// Electron メインプロセス：ウィンドウ管理、素材フォルダ、設定保存、スリープ防止（R1, R2, R10）
import { app, BrowserWindow, dialog, ipcMain, net, powerSaveBlocker, protocol, screen, systemPreferences } from 'electron'
import { promises as fs } from 'node:fs'
import { join, relative, sep, basename, extname } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ControlState, MediaItem, OutputCommand, OutputEvent, Settings } from '../shared/types'
import { RemoteServer } from './remote'

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif'])
const VIDEO_EXT = new Set(['.mp4', '.mov', '.m4v', '.webm'])

let controlWindow: BrowserWindow | null = null
let outputWindow: BrowserWindow | null = null
let mediaRoot: string | null = null

// iPad からの操作（R16）。操作は操作ウィンドウに渡し、判断はそちらで行う
const remote = new RemoteServer(
  (command) => controlWindow?.webContents.send('remote:command', command),
  () => {
    void remote.info().then((info) => controlWindow?.webContents.send('remote:clients', info))
  }
)

// 素材を出力ウィンドウから読むための専用スキーム（動画のシークに対応させる）
protocol.registerSchemesAsPrivileged([
  { scheme: 'vjmedia', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } }
])

const settingsPath = (): string => join(app.getPath('userData'), 'settings.json')

function rendererUrl(page: 'control' | 'output'): { url?: string; file?: string } {
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) return { url: `${devUrl}/${page}.html` }
  return { file: join(__dirname, `../renderer/${page}.html`) }
}

function load(win: BrowserWindow, page: 'control' | 'output'): void {
  const target = rendererUrl(page)
  if (target.url) void win.loadURL(target.url)
  else if (target.file) void win.loadFile(target.file)
}

function createControlWindow(): void {
  controlWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    title: 'vj-random 操作画面',
    backgroundColor: '#0E1014',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      // 拍の時計と抽選はこのウィンドウで動くため、ほかのウィンドウに隠れても処理を間引かせない（映像を止めない）
      backgroundThrottling: false
    }
  })
  load(controlWindow, 'control')
  controlWindow.on('closed', () => {
    controlWindow = null
    app.quit()
  })
}

/** 外部ディスプレイ（HDMI）を探して全画面で出力ウィンドウを開く。無ければ本体画面内の別ウィンドウ */
function createOutputWindow(): void {
  const primary = screen.getPrimaryDisplay()
  const external = screen.getAllDisplays().find((d) => d.id !== primary.id)
  const bounds = external?.bounds ?? { x: primary.bounds.x + 80, y: primary.bounds.y + 80, width: 960, height: 540 }

  const win = new BrowserWindow({
    ...bounds,
    title: 'vj-random 出力',
    backgroundColor: '#000000',
    show: false,
    frame: !external,
    hasShadow: !external,
    // macOS の「フルスクリーン」（専用の操作スペースを作る方式）は使わない。
    // 起動時に外部ディスプレイへ切り替わらないことがあったため、その画面いっぱいに枠なしで置く（下の setSimpleFullScreen）
    fullscreenable: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      backgroundThrottling: false
    }
  })
  outputWindow = win
  if (external) {
    if (process.platform === 'darwin') win.setSimpleFullScreen(true)
    else win.setFullScreen(true)
    // 外部ディスプレイではほかのウィンドウや通知を上に出さない（R10）
    win.setAlwaysOnTop(true, 'screen-saver')
  }
  // 操作ウィンドウからキーボードの入力先を奪わないように、選択しないまま表示する
  win.showInactive()
  load(win, 'output')
  win.on('closed', () => {
    // 開き直したあとに古いウィンドウが閉じた場合、新しいウィンドウの参照を消さない
    if (outputWindow === win) outputWindow = null
  })
}

/** ディスプレイの抜き挿しで出力ウィンドウを開き直す。抜き挿しの直後は通知が続けて来るため、落ち着いてから1回だけ行う */
let displayTimer: ReturnType<typeof setTimeout> | null = null
function onDisplaysChanged(): void {
  if (displayTimer) clearTimeout(displayTimer)
  displayTimer = setTimeout(() => {
    displayTimer = null
    const old = outputWindow
    outputWindow = null
    // close() は閉じ終わるまで時間がかかり、その間に古いウィンドウがプレビューを送り続けるため、すぐに破棄する
    old?.destroy()
    createOutputWindow()
  }, 500)
}

async function scanFolder(root: string): Promise<MediaItem[]> {
  mediaRoot = root
  const items: MediaItem[] = []
  async function walk(dir: string): Promise<void> {
    let entries: import('node:fs').Dirent[]
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch (e) {
      // 選んだフォルダ自体が読めないときだけ失敗にする。中の読めないフォルダ（macOS の保護された場所など）は飛ばす
      if (dir === root) throw e
      console.warn(`読めないフォルダを飛ばしました：${dir}`)
      return
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(full)
        continue
      }
      const ext = extname(entry.name).toLowerCase()
      const kind = IMAGE_EXT.has(ext) ? 'image' : VIDEO_EXT.has(ext) ? 'video' : null
      if (!kind) continue
      const rel = relative(root, full)
      const parts = rel.split(sep)
      items.push({
        id: rel,
        url: `vjmedia://media/${parts.map(encodeURIComponent).join('/')}`,
        name: basename(full),
        kind,
        group: parts.length > 1 ? parts[0] : '未分類',
        weight: 50,
        excluded: false
      })
    }
  }
  await walk(root)
  return items
}

function registerIpc(): void {
  ipcMain.handle('media:pick', async () => {
    const result = await dialog.showOpenDialog({ properties: ['openDirectory'], title: '素材フォルダを選ぶ' })
    return result.canceled ? null : result.filePaths[0]
  })
  ipcMain.handle('media:scan', (_e, folder: string) => scanFolder(folder))
  ipcMain.handle('settings:load', async () => {
    try {
      return JSON.parse(await fs.readFile(settingsPath(), 'utf8')) as Settings
    } catch {
      return null
    }
  })
  ipcMain.handle('settings:save', async (_e, settings: Settings) => {
    // 書きかけで落ちても壊れないよう、一時ファイルに書いてから置き換える
    const tmp = `${settingsPath()}.tmp`
    await fs.writeFile(tmp, JSON.stringify(settings, null, 2), 'utf8')
    await fs.rename(tmp, settingsPath())
  })
  ipcMain.on('output:command', (_e, command: OutputCommand) => {
    outputWindow?.webContents.send('output:command', command)
  })
  ipcMain.on('output:event', (_e, event: OutputEvent) => {
    controlWindow?.webContents.send('output:event', event)
  })
  ipcMain.handle('remote:info', () => remote.info())
  ipcMain.handle('remote:disconnect', (_e, id: string) => remote.disconnect(id))
  ipcMain.on('remote:state', (_e, state: ControlState) => remote.publishState(state))
  ipcMain.on('remote:preview', (_e, dataUrl: string) => remote.publishPreview(dataUrl))
}

app.whenReady().then(async () => {
  // macOS ではマイク（音声入力）の使用許可を最初に求める
  if (process.platform === 'darwin') await systemPreferences.askForMediaAccess('microphone')

  protocol.handle('vjmedia', async (request) => {
    if (!mediaRoot) return new Response('素材フォルダが未設定です', { status: 404 })
    const pathname = decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, '')
    const full = join(mediaRoot, pathname)
    // 素材フォルダの外は読ませない
    if (relative(mediaRoot, full).startsWith('..')) return new Response('forbidden', { status: 403 })
    const response = await net.fetch(pathToFileURL(full).toString(), { headers: request.headers })
    // WebGL で使うため、出力ウィンドウからの読み込みを許可する（CORS）
    const headers = new Headers(response.headers)
    headers.set('Access-Control-Allow-Origin', '*')
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
  })

  powerSaveBlocker.start('prevent-display-sleep')
  registerIpc()
  try {
    await remote.start()
  } catch (e) {
    console.error('iPad 用のサーバーを開けませんでした', e)
  }
  createControlWindow()
  createOutputWindow()

  // 本番中に HDMI を挿し直したときは出力ウィンドウを開き直す
  screen.on('display-added', onDisplaysChanged)
  screen.on('display-removed', onDisplaysChanged)
})

app.on('window-all-closed', () => app.quit())
app.on('before-quit', () => remote.stop())
