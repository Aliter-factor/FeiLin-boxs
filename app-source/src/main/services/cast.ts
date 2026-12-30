// DLNA 投屏：SSDP 发现 MediaRenderer + AVTransport SOAP（移植自既有打包产物，保持行为一致）
import { ipcMain } from 'electron'
import * as http from 'node:http'
import * as https from 'node:https'
import * as dgram from 'node:dgram'

const CAST_SSDP_ADDR = '239.255.255.250'
const CAST_SSDP_PORT = 1900
const CAST_AVT = 'urn:schemas-upnp-org:service:AVTransport:1'

interface CastDevice {
  id?: string
  name?: string
  model?: string
  host?: string
  location?: string
  controlUrl?: string
  serviceType?: string
}

interface CastInput {
  device?: CastDevice
  controlUrl?: string
  serviceType?: string
  url?: string
  title?: string
}

function castHeader(text: string, name: string): string | null {
  const lines = String(text || '').split(/\r?\n/)
  for (const line of lines) {
    const idx = line.indexOf(':')
    if (idx <= 0) continue
    if (line.slice(0, idx).trim().toLowerCase() === String(name).toLowerCase()) return line.slice(idx + 1).trim()
  }
  return null
}

function castTag(xml: string, tag: string): string | null {
  const m = new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + tag + '>', 'i').exec(String(xml || ''))
  return m ? m[1].trim() : null
}

function castDecode(s: string): string {
  return String(s || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

function castXmlEscape(s: unknown): string {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function castHttpGet(urlStr: string, timeoutMs: number): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      const u = new URL(urlStr)
      const lib = u.protocol === 'https:' ? https : http
      const req = lib.get(u, { timeout: timeoutMs, headers: { 'User-Agent': 'FeilinCast/1.0' } }, (res) => {
        if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
          res.resume()
          resolve(null)
          return
        }
        const chunks: Buffer[] = []
        let size = 0
        res.on('data', (c: Buffer) => {
          size += c.length
          if (size <= 262144) chunks.push(c)
        })
        res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
        res.on('error', () => resolve(null))
      })
      req.on('timeout', () => {
        req.destroy()
        resolve(null)
      })
      req.on('error', () => resolve(null))
    } catch {
      resolve(null)
    }
  })
}

async function castDescribe(location: string): Promise<CastDevice | null> {
  const xml = await castHttpGet(location, 2600)
  if (!xml) return null
  const friendly = castTag(xml, 'friendlyName')
  const model = castTag(xml, 'modelName')
  const udn = castTag(xml, 'UDN')
  let controlURL: string | null = null
  let serviceType: string | null = null
  const re = /<service[^>]*>([\s\S]*?)<\/service>/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(xml))) {
    const type = castTag(m[1], 'serviceType')
    const ctrl = castTag(m[1], 'controlURL')
    if (type && type.indexOf('AVTransport') >= 0 && ctrl) {
      controlURL = ctrl.trim()
      serviceType = type.trim()
      break
    }
  }
  if (!controlURL) return null
  let resolved = controlURL
  let host = ''
  try {
    resolved = new URL(controlURL, location).toString()
    host = new URL(location).host
  } catch {
    /* ignore */
  }
  return {
    id: udn && udn.trim() ? udn.trim() : resolved,
    name: castDecode(friendly && friendly.trim() ? friendly.trim() : model || host),
    model: castDecode(model && model.trim() ? model.trim() : 'DLNA MediaRenderer'),
    host,
    location,
    controlUrl: resolved,
    serviceType: serviceType || undefined
  }
}

function castDiscover(options: { timeout?: number }): Promise<{ ok: boolean; devices: CastDevice[] }> {
  const timeout = Math.max(1000, Math.min(8000, Number(options && options.timeout) || 3500))
  return new Promise((resolve) => {
    const locations: string[] = []
    let done = false
    let sock: dgram.Socket | null = null
    let timer: NodeJS.Timeout | null = null
    const finish = (): void => {
      if (done) return
      done = true
      if (timer) clearTimeout(timer)
      try {
        if (sock) sock.close()
      } catch {
        /* ignore */
      }
      Promise.all(locations.map((loc) => castDescribe(loc).catch(() => null)))
        .then((described) => {
          const seen = new Set<string>()
          const devices: CastDevice[] = []
          for (const d of described) {
            if (!d) continue
            const key = d.id || d.controlUrl || ''
            if (seen.has(key)) continue
            seen.add(key)
            devices.push(d)
          }
          resolve({ ok: true, devices })
        })
        .catch(() => resolve({ ok: true, devices: [] }))
    }
    try {
      sock = dgram.createSocket({ type: 'udp4', reuseAddr: true })
      sock.on('error', () => finish())
      sock.on('message', (msg) => {
        try {
          const loc = castHeader(msg.toString('utf8'), 'LOCATION')
          if (loc && locations.indexOf(loc) < 0 && locations.length < 24) locations.push(loc)
        } catch {
          /* ignore */
        }
      })
      sock.bind(() => {
        try {
          sock?.setBroadcast(true)
        } catch {
          /* ignore */
        }
        const targets = [
          'urn:schemas-upnp-org:device:MediaRenderer:1',
          'urn:schemas-upnp-org:device:AVTransport:1',
          'ssdp:all'
        ]
        for (const st of targets) {
          const msg = Buffer.from(
            'M-SEARCH * HTTP/1.1\r\nHOST: ' + CAST_SSDP_ADDR + ':' + CAST_SSDP_PORT + '\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ' + st + '\r\n\r\n'
          )
          try {
            sock?.send(msg, 0, msg.length, CAST_SSDP_PORT, CAST_SSDP_ADDR, () => {})
          } catch {
            /* ignore */
          }
        }
      })
      timer = setTimeout(finish, timeout)
    } catch {
      finish()
    }
  })
}

function castBuildDidl(title: string, url: string): string {
  return (
    '<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">' +
    '<item id="1" parentID="0" restricted="1">' +
    '<dc:title>' + castXmlEscape(title) + '</dc:title>' +
    '<upnp:class>object.item.videoItem</upnp:class>' +
    '<res protocolInfo="http-get:*:video/*:*">' + castXmlEscape(url) + '</res>' +
    '</item></DIDL-Lite>'
  )
}

function castSoapRequest(controlUrl: string, serviceType: string, action: string, args: string): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      const u = new URL(controlUrl)
      const lib = u.protocol === 'https:' ? https : http
      const body =
        '<?xml version="1.0" encoding="utf-8"?>' +
        '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">' +
        '<s:Body><u:' + action + ' xmlns:u="' + serviceType + '">' + args + '</u:' + action + '></s:Body></s:Envelope>'
      const buf = Buffer.from(body, 'utf8')
      const req = lib.request(
        {
          hostname: u.hostname,
          port: u.port || (u.protocol === 'https:' ? 443 : 80),
          path: u.pathname + u.search,
          method: 'POST',
          timeout: 6000,
          headers: {
            'Content-Type': 'text/xml; charset="utf-8"',
            'Content-Length': String(buf.length),
            SOAPACTION: '"' + serviceType + '#' + action + '"'
          }
        },
        (res) => {
          const chunks: Buffer[] = []
          res.on('data', (c: Buffer) => chunks.push(c))
          res.on('end', () => {
            if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
              resolve(null)
              return
            }
            const text = Buffer.concat(chunks).toString('utf8')
            const desc = castTag(text, 'errorDescription')
            const code = castTag(text, 'errorCode')
            resolve('电视返回 ' + res.statusCode + (desc ? '（' + (code ? code + ' ' : '') + desc + '）' : ''))
          })
        }
      )
      req.on('timeout', () => {
        req.destroy()
        resolve('连接电视超时')
      })
      req.on('error', (err) => resolve(err && err.message ? err.message : '无法连接电视'))
      req.write(buf)
      req.end()
    } catch (e) {
      resolve(e && (e as Error).message ? (e as Error).message : '投屏失败')
    }
  })
}

export function registerCastIpc(): void {
  ipcMain.handle('cast:discover', (_e, options) => castDiscover(options || {}))
  ipcMain.handle('cast:play', async (_e, input: CastInput) => {
    const device = (input && input.device) || {}
    const controlUrl = (input && input.controlUrl) || device.controlUrl
    const serviceType = (input && input.serviceType) || device.serviceType || CAST_AVT
    const url = input && input.url
    const title = (input && input.title) || '菲林放映室'
    if (!controlUrl || !url) return { ok: false, error: '缺少投屏地址' }
    const meta = castBuildDidl(title, url)
    let err = await castSoapRequest(
      controlUrl,
      serviceType,
      'SetAVTransportURI',
      '<InstanceID>0</InstanceID><CurrentURI>' + castXmlEscape(url) + '</CurrentURI><CurrentURIMetaData>' + castXmlEscape(meta) + '</CurrentURIMetaData>'
    )
    if (!err) err = await castSoapRequest(controlUrl, serviceType, 'Play', '<InstanceID>0</InstanceID><Speed>1</Speed>')
    return err ? { ok: false, error: err } : { ok: true }
  })
  ipcMain.handle('cast:stop', async (_e, input: CastInput) => {
    const device = (input && input.device) || {}
    const controlUrl = (input && input.controlUrl) || device.controlUrl
    if (!controlUrl) return { ok: true }
    const serviceType = (input && input.serviceType) || device.serviceType || CAST_AVT
    const err = await castSoapRequest(controlUrl, serviceType, 'Stop', '<InstanceID>0</InstanceID>')
    return err ? { ok: false, error: err } : { ok: true }
  })
}