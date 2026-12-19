import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

// Waveform: el PC escribe en lyai-voz.lvl los últimos niveles RMS (dBFS) y el mod los pinta en color.
const niveles = atom({ plugin: 'taildrop-band', key: 'niveles' } as const, [] as number[])
const fase = atom({ plugin: 'taildrop-band', key: 'fase' } as const, '' as '' | 'grabando' | 'transcribiendo' | 'pegando')
const BARRAS = '▁▂▃▄▅▆▇█'
const vivo = atom({ plugin: 'taildrop-band', key: 'vivo' } as const, '')
const COLS = 64
// Onda HD: 2 filas × 8 niveles = 16 alturas por columna, degradado Gemini a lo ancho, brillo según volumen.
function ondaHD(v: number[]): { arriba: string, abajo: string, color: string }[] {
  const xs = [...Array(Math.max(0, COLS - v.length)).fill(-90), ...v.slice(-COLS)]
  return xs.map((db, i) => {
    const h = Math.round(Math.max(0, Math.min(1, (db + 65) / 50)) * 16)
    const abajo = h === 0 ? '▁' : h >= 8 ? '█' : (BARRAS[h - 1] ?? '▁')
    const arriba = h > 8 ? (BARRAS[h - 9] ?? '█') : ' '
    return { arriba, abajo, color: tonoGem(i / (COLS - 1), Math.max(0, h - 10) / 12) }
  })
}
const ROJO = '#E5484D', AMBAR = '#F5A524', CIAN = '#03B6E3'

// Efecto de texto estilo Gemini CLI: degradado #4796E4 → #847ACE → #C3677F con un brillo que lo recorre.
const brillo = atom({ plugin: 'taildrop-band', key: 'brillo' } as const, 0)
const GEM = [[0x47, 0x96, 0xE4], [0x84, 0x7A, 0xCE], [0xC3, 0x67, 0x7F]]
function hex(c: number[]) { return '#' + c.map(x => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('') }
function tonoGem(t: number, luz: number): string {
  const x = Math.max(0, Math.min(1, t)) * (GEM.length - 1), i = Math.min(GEM.length - 2, Math.floor(x)), f = x - i
  const a = GEM[i] ?? GEM[0]!, b = GEM[i + 1] ?? a
  const c = a.map((v, k) => v + ((b[k] ?? v) - v) * f)
  return hex(c.map(v => v + (255 - v) * luz))
}
function letrasGem(txt: string, tick: number): { ch: string, color: string }[] {
  const n = txt.length, pos = (tick % (n + 12)) - 6
  return [...txt].map((ch, i) => ({ ch, color: tonoGem(((i / Math.max(1, n - 1)) + tick * 0.02) % 1, Math.max(0, 1 - Math.abs(i - pos) / 3) * 0.75) }))
}
let anim: { cancel(): void } | null = null
function animar($: any) {
  if (anim) return
  anim = $.clock.every(90, async () => {
    if (!(await read($, fase))) { anim?.cancel(); anim = null; return }
    await update($, brillo, (n: number) => n + 1)
  })
}

// Idioma de la interfaz: el del último mensaje del usuario (es/en/fr). Lo lee también la barra de estado.
type Lang = 'es' | 'en' | 'fr'
let lang: Lang = 'es'
const PAL: Record<Lang, string[]> = {
  es: ['el', 'la', 'que', 'de', 'y', 'en', 'los', 'las', 'es', 'por', 'pero', 'con', 'para', 'qué', 'cómo', 'está', 'eso', 'también', 'vale', 'pon', 'haz'],
  en: ['the', 'and', 'is', 'to', 'of', 'it', 'that', 'this', 'you', 'what', 'with', 'for', 'please', 'can', 'how', 'do', 'make', 'are'],
  fr: ['le', 'les', 'et', 'est', 'des', 'une', 'pour', 'pas', 'que', 'avec', 'dans', 'je', 'tu', 'vous', 'ça', 'c\'est', 'mais', 'aussi', 'fais', 'mets', 'il', 'du'],
}
function detectar(txt: string): Lang | null {
  const w = txt.toLowerCase().split(/[^a-zà-ÿ']+/).filter(Boolean)
  const n = (l: Lang) => w.filter(x => PAL[l].includes(x)).length
  const r = (['es', 'en', 'fr'] as Lang[]).map(l => [l, n(l)] as const).sort((a, b) => b[1] - a[1])
  const [p, q] = r
  return p && q && p[1] >= 2 && p[1] > q[1] ? p[0] : null
}
const T: Record<Lang, Record<string, string>> = {
  es: { rec: '🎙 Grabando nota de voz…', trans: '✦ Transcribiendo la nota de voz…', pc: '📋 Trayendo el portapapeles del PC…', mov: '📋 Trayendo la última captura del móvil…', fin: '   Alt+R para terminar' },
  en: { rec: '🎙 Recording voice note…', trans: '✦ Transcribing voice note…', pc: '📋 Fetching the PC clipboard…', mov: '📋 Fetching the latest phone screenshot…', fin: '   Alt+R to stop' },
  fr: { rec: '🎙 Enregistrement de la note vocale…', trans: '✦ Transcription de la note vocale…', pc: '📋 Récupération du presse-papiers du PC…', mov: '📋 Récupération de la dernière capture du mobile…', fin: '   Alt+R pour terminer' },
}
// Estado compartido con la barra de estado de agy (statusline.py lo lee).
// Carpeta privada (0700), nunca /tmp compartido (CWE-377): /run/user/<uid> si es nuestro, si no ~/.cache.
let SD = ''
const SD_SH = 'S=/run/user/$(id -u); { [ -d "$S" ] && [ -O "$S" ]; } || S=$HOME/.cache; S=$S/lyai-voz; mkdir -p -m 700 "$S" && chmod 700 "$S" && [ -O "$S" ] && [ ! -L "$S" ] && printf %s "$S"'
async function estadoDir($: any): Promise<string> {
  if (SD) return SD
  const r = await $.process.run(['sh', '-c', SD_SH], { timeoutMs: 5000 })
  if (r.exitCode === 0 && r.stdout.startsWith('/')) SD = r.stdout.trim()
  return SD
}
async function escribirEstado($: any, nombre: string, datos: string) {
  const d = await estadoDir($); if (!d) return
  try { await $.fs.write(`${d}/${nombre}`, datos) } catch {}
}
async function publicar($: any, f: string, v: number[] = []) {
  await escribirEstado($, 'estado.json', JSON.stringify({ fase: f, niveles: v, t: Date.now() }))
}
// Texto venido del PC o del móvil: fuera caracteres de control (secuencias de escape de terminal), salvo \n y \t.
const limpia = (t: string) => t.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
// Lo que acaba en un comando remoto de cmd.exe o en argumentos de ssh: solo caracteres inocuos (CWE-78/CWE-88).
const SEGURO = { host: /^[A-Za-z0-9._][A-Za-z0-9._-]*$/, user: /^[A-Za-z0-9._][A-Za-z0-9._-]*$/, task: /^[A-Za-z0-9_-]+$/, win: /^[A-Za-z]:[A-Za-z0-9_\\ .-]*$/ }
function barra(db: number): string {                       // -70 dB → ▁ · -10 dB → █
  const x = Math.max(0, Math.min(1, (db + 70) / 60))
  return BARRAS[Math.min(BARRAS.length - 1, Math.floor(x * BARRAS.length))] ?? "▁"
}

// Puente entre tu PC Windows y una sesión de Claude Code que corre en un servidor por SSH:
//  · Alt+V  pega lo copiado en el PC (imagen del portapapeles o varios archivos: imágenes, vídeos, audios…)
//  · Alt+R  graba una nota de voz con el micrófono del PC y escribe la transcripción en el prompt
//  · Ruta C:\... pegada en el prompt → se trae el archivo al servidor al enviar
//  · /taildrop recoge archivos de Tailscale Taildrop · /voz transcribe los audios llegados por Taildrop
// Todo lo propio de cada instalación (host, usuario, clave, carpetas, tareas) son opciones (userConfig).

type Cfg = {
  host: string; user: string; key: string; winHome: string
  vozTask: string; dir: string; taildropDir: string; transcriber: string
  controlPath: string; bin: string; autoWin: boolean
}
let C: Cfg = { host: '', user: '', key: '', winHome: '', vozTask: 'LyAiVoz', dir: '', taildropDir: '', transcriber: '', controlPath: '', bin: '', autoWin: false }

const conBarra = (p: string) => (p.endsWith('/') ? p : p + '/')
const helper = (n: string) => (C.bin ? conBarra(C.bin) + n : n)
const dest = () => `${C.user}@${C.host}`
const ssh = () => ['-i', C.key, '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'ConnectTimeout=5',
  ...(C.controlPath ? ['-o', 'ControlMaster=auto', '-o', `ControlPath=${C.controlPath}`, '-o', 'ControlPersist=10m'] : []), '--']
const winDir = () => C.winHome.replace(/[\\/]+$/, '')                    // C:\Users\Nombre
const winSftp = () => '/' + winDir().replace(/\\/g, '/')                 // /C:/Users/Nombre
function falta(): string | null {
  const f = (['host', 'user', 'key', 'winHome'] as const).filter(k => !C[k])
  if (f.length) return `pc-bridge: falta configurar ${f.join(', ')} (/config)`
  if (!SEGURO.host.test(C.host) || !SEGURO.user.test(C.user) || !SEGURO.win.test(winDir()) || !SEGURO.task.test(C.vozTask))
    return 'pc-bridge: host, usuario, carpeta de Windows o tarea con caracteres no permitidos'
  return null
}

// --- Taildrop -------------------------------------------------------------
async function taildropNuevos($: any, filtro?: RegExp): Promise<string[]> {
  const D = C.taildropDir
  if (!D) throw new Error('Taildrop: falta configurar taildropDir (/config)')
  await $.process.run(['mkdir', '-p', '-m', '700', D])
  const before = await $.process.run(['ls', '-1', D])
  const got = await $.process.run(['sudo', '-n', 'tailscale', 'file', 'get', '--conflict=rename', D])
  if (got.exitCode !== 0) throw new Error(`Taildrop: ${got.stderr.trim() || 'error'}`)
  const after = await $.process.run(['ls', '-1', D])
  const old = new Set(before.stdout.split('\n'))
  return after.stdout.split('\n').filter((f: string) => f && !old.has(f) && (!filtro || filtro.test(f))).map((f: string) => D + f)
}

async function recoger($: any): Promise<string> {
  try {
    const nuevos = await taildropNuevos($)
    if (nuevos.length === 0) return 'Taildrop: no hay archivos pendientes'
    await $.prompt.fill({ text: nuevos.join(' ') + ' ', mode: 'insert' })
    return `Taildrop: ${nuevos.length} archivo(s) recogido(s)`
  } catch (e: any) { return e.message }
}

// --- Ruta C:\... en el prompt ---------------------------------------------
const WINPATH = /[A-Za-z]:\\[^\n"<>|*?]+?\.(png|jpe?g|gif|webp|bmp|pdf|heic|svg|tiff?|txt|csv|json|md|zip|7z|rar|xlsx?|docx?|pptx?|mp4|mov|mkv|webm|avi|m4v|mp3|wav|m4a|ogg|opus|flac|aac)\b/gi

async function traerDelPc($: any, win: string): Promise<string | null> {
  const nombre = win.split('\\').pop() as string
  if (!C.dir) return null
  await $.process.run(['mkdir', '-p', '-m', '700', C.dir])
  const r = await $.process.run(['sftp', '-b', '-', ...ssh(), dest()],
    { cwd: C.dir, stdin: `get "/${win.replace(/\\/g, '/')}"\n`, timeoutMs: 600000 })
  return r.exitCode === 0 ? C.dir + nombre : null
}

// --- Alt+V: portapapeles del PC -------------------------------------------
// La tarea del PC (lyai-clip.ps1) escribe en lyai-clip.txt TODAS las rutas copiadas (o la imagen
// guardada como png); el .txt se escribe el último, así que su llegada significa "terminado".
async function pegarDelPc($: any): Promise<string> {
  // Lógica compartida con agy (/pegar): ~/.local/bin/lyai-pegar
  const r = await $.process.run(conEquipo([helper('lyai-pegar')]), { timeoutMs: 600000 })
  if (r.stdout.startsWith('@@LYAI-TEXTO@@\n')) {
    const txt = limpia(r.stdout.slice('@@LYAI-TEXTO@@\n'.length).replace(/\n$/, ''))
    await $.prompt.fill({ text: txt, mode: 'insert' })
    return `PC: texto pegado (${txt.length} car.)`
  }
  const ok = limpia(r.stdout).split('\n').map((x: string) => x.trim()).filter(Boolean)
  if (ok.length) await $.prompt.fill({ text: ok.join(' ') + ' ', mode: 'insert' })
  const err = r.stderr.trim().replace(/^ERROR: /, '')
  return ok.length ? `PC: ${ok.length} archivo(s) pegado(s)${err ? ' (' + err.slice(0, 80) + ')' : ''}` : `PC: ${err || 'sin respuesta'}`
}

// --- Voz ------------------------------------------------------------------
// Alt+R: 1ª pulsación lanza la tarea de voz del PC (lyai-voz.ps1 graba el micrófono, máx 5 min);
// 2ª pulsación crea lyai-voz.stop, espera lyai-voz.ok, trae el m4a y lo transcribe al prompt.
const AUDIO = /\.(m4a|mp3|wav|ogg|opus|webm|flac|aac)$/i
let grabando = false
let sondeo: { cancel(): void } | null = null

async function transcribirAlPrompt($: any, rutas: string[]): Promise<string> {
  if (!C.transcriber) return 'Voz: falta configurar transcriber (/config)'
  const textos: string[] = []
  for (const r of rutas) {
    const t = await $.process.run([C.transcriber, r], { timeoutMs: 300000 })
    textos.push(t.exitCode === 0 && t.stdout.trim() ? limpia(t.stdout.trim()) : `(no pude transcribir ${r})`)
  }
  await $.prompt.fill({ text: textos.map(t => t).join('\n\n') + ' ', mode: 'insert' })
  return `Voz: ${rutas.length} nota(s) transcrita(s)`
}

async function pararYTranscribir($: any): Promise<string> {
  // Lógica compartida con agy (/voz): ~/.local/bin/lyai-voz
  const r = await $.process.run(conEquipo([helper('lyai-voz'), 'parar']), { timeoutMs: 420000 })
  if (r.exitCode !== 0 || !r.stdout.trim()) return `Voz: ${(r.stderr.trim().replace(/^ERROR: /, '') || 'sin transcripción').slice(0, 100)}`
  await $.prompt.fill({ text: `${limpia(r.stdout.trim())} `, mode: 'insert' })
  return 'Voz: 1 nota transcrita'
}

async function vozDeTaildrop($: any): Promise<string> {
  try {
    const nuevos = await taildropNuevos($, AUDIO)
    if (nuevos.length === 0) return 'Voz: no hay audios nuevos en Taildrop'
    return await transcribirAlPrompt($, nuevos)
  } catch (e: any) { return e.message }
}

// --- Origen: PC (cualquier Windows) o móvil (Termux) -----------------------------------
// auto = móvil si la sesión SSH viene de la IP Tailscale del móvil; /origen movil|pc|auto lo fuerza.
// El equipo (cualquier Windows de Tailscale, o movil) lo decide ~/.local/bin/lyai-equipo.
const MB = () => helper('movil-bridge')
let origenForzado = ''
let equipo = ''   // vacío = lyai-equipo lo detecta; nunca suponer un equipo
const esMovil = () => equipo === 'movil'
const conEquipo = (cmd: string[]) => ['env', `LYAI_EQUIPO=${equipo}`, ...cmd]
// Detector opcional (deviceCommand): imprime «<equipo> <usuario> <host>». Sin él, mandan sshHost/sshUser/windowsHome.
let detector = ''
const base = { host: '', user: '', winHome: '' }
async function detectarEquipo($: any): Promise<string | null> {
  if (!detector) { equipo = C.host ? 'pc' : ''; return null }
  let r: any
  try { r = await $.process.run(['env', `LYAI_EQUIPO=${origenForzado}`, detector], { timeoutMs: 10000 }) } catch { r = { stdout: '' } }
  const [eq, user, host] = String(r.stdout).trim().split(/\s+/)
  if (!eq) {   // el detector no respondió: vuelve a lo configurado, si lo hay
    equipo = base.host ? 'pc' : ''; Object.assign(C, base)
    return base.host ? null : 'No sé desde qué equipo escribes: prueba /origen <equipo> o configura sshHost'
  }
  equipo = eq
  if (eq !== 'movil') {
    if (!SEGURO.host.test(host ?? '') || !SEGURO.user.test(user ?? '')) return 'pc-bridge: el detector devolvió un host o usuario no válido'
    C.host = host as string; C.user = user as string; C.winHome = base.winHome && base.user === user ? base.winHome : `C:\\Users\\${user}`
  }
  return null
}
const limpio = (r: any) => (r.stderr.trim().replace(/^ERROR: /, '') || 'sin respuesta').slice(0, 100)

async function pegarDelMovil($: any): Promise<string> {
  const r = await $.process.run([MB(), 'clip'], { timeoutMs: 20000 })
  if (r.exitCode !== 0) return `Móvil: ${limpio(r)}`
  await $.prompt.fill({ text: limpia(r.stdout.replace(/\n$/, '')) + ' ', mode: 'insert' })
  return 'Móvil: portapapeles pegado'
}
async function capturaDelMovil($: any): Promise<string> {
  const r = await $.process.run([MB(), 'captura'], { timeoutMs: 120000 })
  if (r.exitCode !== 0) return `Móvil: ${limpio(r)}`
  await $.prompt.fill({ text: limpia(r.stdout.trim()) + ' ', mode: 'insert' })
  return 'Móvil: última captura pegada'
}
async function pegar($: any) { return esMovil() ? capturaDelMovil($) : pegarDelPc($) }  // móvil: Alt+V = última captura (el texto se pega con el teclado)

async function alternarVozMovil($: any) {
  if (!grabando) {
    const r = await $.process.run([MB(), 'voz-empezar'], { timeoutMs: 20000 })
    if (r.exitCode !== 0) { $.ui.toast(`Voz móvil: ${limpio(r)}`); return }
    grabando = true; await update($, niveles, () => []); animar($); await update($, fase, () => 'grabando'); await publicar($, 'grabando')
  } else {
    grabando = false; animar($); await update($, fase, () => 'transcribiendo'); await publicar($, 'transcribiendo')
    const r = await $.process.run([MB(), 'voz-parar'], { timeoutMs: 420000 })
    await update($, fase, () => ''); await publicar($, '')
    if (r.exitCode !== 0 || !r.stdout.trim()) { $.ui.toast(`Voz móvil: ${limpio(r)}`); return }
    await $.prompt.fill({ text: `${limpia(r.stdout.trim())} `, mode: 'insert' }); $.ui.toast('Voz: 1 nota transcrita')
  }
}

export const register: Register = (on, options) => {
  const o = (options ?? {}) as Record<string, unknown>
  const s = (k: string, d = '') => (typeof o[k] === 'string' && (o[k] as string).trim() ? (o[k] as string).trim() : d)
  C = {
    host: s('sshHost'), user: s('sshUser'), key: s('sshKey'), winHome: s('windowsHome'),
    vozTask: s('vozTask', 'LyAiVoz'),
    dir: s('localDir') ? conBarra(s('localDir')) : '', taildropDir: s('taildropDir') ? conBarra(s('taildropDir')) : '',
    transcriber: s('transcriber'), controlPath: s('sshControlPath'), bin: s('helpersDir'),
    autoWin: o.autoFetchWindowsPaths === true,
  }
  detector = s('deviceCommand')
  Object.assign(base, { host: C.host, user: C.user, winHome: C.winHome })

  on('prompt.submit', async ($, e, next) => {
    const l = detectar(e.text); if (l && l !== lang) { lang = l; await escribirEstado($, 'idioma.json', JSON.stringify({ lang: l })) }
    const rutas = [...new Set((e.text.match(WINPATH) ?? []) as string[])]
    if (!C.autoWin || rutas.length === 0 || falta()) return next(e)
    let text = e.text
    for (const w of rutas) {
      const local = await traerDelPc($, w)
      if (local) { text = text.split(w).join(local); $.ui.toast(`PC → ${local}`) }
      else $.ui.toast(`No pude traer del PC: ${w}`)
    }
    return next({ ...e, text })
  })

  on('session.start', async ($, e, next) => {
    try { await estadoDir($); await detectarEquipo($) } catch {}
    await $.command.register({ name: 'voz', description: 'Transcribir al prompt las notas de voz llegadas por Taildrop' })
    await $.command.register({ name: 'taildrop', description: 'Recoger archivos Taildrop y poner sus rutas en el prompt' })
    await $.command.register({ name: 'pegar', description: 'Igual que Alt+V: última captura del móvil o portapapeles del PC' })
    await $.command.register({ name: 'captura', description: 'Traer la última captura de pantalla del móvil' })
    await $.command.register({ name: 'grabar', description: 'Empezar/terminar nota de voz con el micrófono del móvil' })
    await $.command.register({ name: 'origen', description: 'Ver o fijar el equipo: /origen <equipo de Tailscale>|movil|auto' })
    return next(e)
  })
  on('command.run', { command: 'taildrop' }, async ($) => ({ text: await recoger($) }))
  on('command.run', { command: 'voz' }, async ($) => ({ text: await vozDeTaildrop($) }))
  on('command.run', { command: 'pegar' }, async ($) => ({ text: await pegar($) }))
  on('command.run', { command: 'captura' }, async ($) => ({ text: await capturaDelMovil($) }))
  on('command.run', { command: 'grabar' }, async ($) => {
    if (!esMovil()) return { text: 'En el PC la grabación va con Alt+R' }
    await alternarVozMovil($)
    return { text: grabando ? 'Grabando en el móvil… /grabar otra vez para terminar' : 'Grabación terminada' }
  })
  on('command.run', { command: 'origen' }, async ($, e: any) => {
    const a = String(e?.args ?? '').trim()
    if (a === 'auto') origenForzado = ''
    else if (/^[a-z0-9][a-z0-9-]*$/.test(a)) origenForzado = a   // cualquier equipo de Tailscale, o «movil»
    await detectarEquipo($)
    return { text: `Equipo: ${esMovil() ? 'móvil (Termux)' : equipo + ' (' + C.user + '@' + C.host + ')'}${origenForzado ? ' (forzado)' : ' (auto, por Tailscale)'}` }
  })

  on('ui.key', { component: 'Prompt', key: 'r' }, async ($, e, next) => {
    if (!e.meta) return next(e)
    { const err = await detectarEquipo($).catch(() => 'lyai-equipo falló'); if (err) { $.ui.toast(err); return {} } }
    if (esMovil()) { $.clock.after(1, () => alternarVozMovil($)); return {} }
    const f = falta(); if (f) { $.ui.toast(f); return {} }
    if (!grabando) {
      grabando = true
      await update($, niveles, () => [])
      animar($); await update($, fase, () => 'grabando'); await publicar($, 'grabando')
      if (sondeo) sondeo.cancel()
      await update($, vivo, () => '')
      let enCurso = false   // una consulta a la vez: ssh tarda hasta 3 s y el reloj late cada 300 ms
      sondeo = $.clock.every(300, async () => {
        if (!grabando || enCurso) return
        enCurso = true
        try {
          const r = await $.process.run(['ssh', ...ssh(), dest(), `type ${winDir()}\\lyai-voz.lvl`], { timeoutMs: 3000 })
          const v = r.stdout.trim().split(/\s+/).map(Number).filter((n: number) => Number.isFinite(n))
          if (v.length) { await update($, niveles, () => v.slice(-COLS)); await publicar($, 'grabando', v.slice(-COLS)) }
          if (SD) { const t = await $.process.run(['cat', `${SD}/vivo.txt`], { timeoutMs: 2000 }); if (t.exitCode === 0) await update($, vivo, () => limpia(t.stdout.trim())) }
        } catch {} finally { enCurso = false }
      })
      // setsid -f desengancha el proceso; la salida va a /dev/null para que $.process.run no espere a sus tuberías.
      $.clock.after(1500, async () => { if (grabando) await $.process.run(conEquipo(['sh', '-c', 'setsid -f "$0" >/dev/null 2>&1 </dev/null', helper('lyai-voz-vivo')]), { timeoutMs: 5000 }).catch(() => {}) })
      $.clock.after(1, async () => {
        const r = await $.process.run(['ssh', ...ssh(), dest(), `schtasks /run /tn ${C.vozTask}`], { timeoutMs: 15000 }).catch(() => ({ exitCode: -1 }))
        if (r.exitCode !== 0) {   // deja todo como estaba: sin onda colgada ni lyai-voz-vivo huérfano
          grabando = false; sondeo?.cancel(); sondeo = null
          await escribirEstado($, 'vivo.stop', '')
          await update($, fase, () => ''); await update($, vivo, () => ''); await publicar($, '')
          $.ui.toast(`Voz: no pude lanzar la tarea ${C.vozTask}`)
        }
      })
    } else {
      grabando = false
      sondeo?.cancel(); sondeo = null
      await escribirEstado($, 'vivo.stop', '')
      animar($); await update($, fase, () => 'transcribiendo'); await publicar($, 'transcribiendo')
      $.clock.after(1, async () => { const m = await pararYTranscribir($); await update($, fase, () => ''); await update($, vivo, () => ''); await publicar($, ''); $.ui.toast(m) })
    }
    return {}
  })

  on('ui.key', { component: 'Prompt', key: 'v' }, async ($, e, next) => {
    if (!e.meta) return next(e)
    { const err = await detectarEquipo($).catch(() => 'lyai-equipo falló'); if (err) { $.ui.toast(err); return {} } }
    if (!esMovil()) { const f = falta(); if (f) { $.ui.toast(f); return {} } }
    // El trabajo va fuera del dispatch de la tecla, que se aborta enseguida.
    animar($); await update($, fase, () => 'pegando')
    $.clock.after(1, async () => { try { $.ui.toast(await pegar($)) } finally { await update($, fase, () => '') } })
    return {}
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const f = await read($, fase)
    if (!f) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const t = await read($, brillo)
    const msg = f === 'transcribiendo' ? T[lang].trans : f === 'pegando' ? (esMovil() ? T[lang].mov : T[lang].pc) : T[lang].rec
    const cab = (
      <Box>
        {letrasGem(msg ?? "", t).map((l, i) => <Text key={String(i)} color={l.color} bold>{l.ch}</Text>)}
        {f === 'grabando' ? <Text dimColor>{T[lang].fin}</Text> : null}
      </Box>
    )
    if (f !== 'grabando' && f !== 'transcribiendo') return cab
    const o = ondaHD(await read($, niveles)), txt = await read($, vivo)
    return (
      <Box flexDirection="column">
        {cab}
        <Box>{o.map((c, i) => <Text key={String(i)} color={c.color}>{c.arriba}</Text>)}</Box>
        <Box>{o.map((c, i) => <Text key={String(i)} color={c.color}>{c.abajo}</Text>)}</Box>
        {txt ? <Text color="#E8E6F0">{txt.length > 240 ? '…' + txt.slice(-240) : txt}</Text> : null}
      </Box>
    )
  })

  // La barra de estado ya muestra equipo y teclas: el mod no añade banda fija.
}
