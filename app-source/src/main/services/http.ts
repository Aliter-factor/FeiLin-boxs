import iconv from 'iconv-lite'

/**
 * 统一网络层：所有对外请求都从这里走。
 * 放在主进程的好处：不受 CORS 限制、可自定义 UA/Referer、可处理 GBK 等非 UTF-8 编码。
 */

export const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'

export interface RequestOptions {
  /** 站点级 / 全局规则合并后的请求头 */
  header?: Record<string, string>
  timeout?: number
  method?: string
  body?: string | URLSearchParams
  /** 强制指定编码，不传则自动嗅探 */
  encoding?: string
  /** 允许非 2xx 也当成功（部分站点返回 500 但带数据） */
  allowHttpError?: boolean
  /** 网络错误 / 超时后的额外重试次数，GET 默认 1 次；HTTP 4xx/5xx 不重试 */
  retries?: number
  /** 跳过同 URL 并发去重（个别需要独立连接的场景） */
  noDedupe?: boolean
}

export interface RawResponse {
  ok: boolean
  status: number
  finalUrl: string
  headers: Record<string, string>
  buffer: Buffer
}

function detectEncoding(buffer: Buffer, contentType: string, forced?: string): string {
  if (forced) return forced
  const fromHeader = /charset=["']?([\w-]+)/i.exec(contentType)?.[1]
  if (fromHeader) return fromHeader.toLowerCase()
  // 嗅探前 4KB 里的 <meta charset>
  const head = buffer.subarray(0, 4096).toString('latin1')
  const meta =
    /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] ??
    /<\?xml[^>]+encoding=["']([\w-]+)["']/i.exec(head)?.[1]
  return meta ? meta.toLowerCase() : 'utf-8'
}

const inflightRequests = new Map<string, Promise<RawResponse>>()

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function requestOnce(url: string, options: RequestOptions, timeoutMs: number): Promise<RawResponse> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const headers: Record<string, string> = {
      'User-Agent': DEFAULT_UA,
      Accept: '*/*',
      ...(options.header ?? {})
    }
    const res = await fetch(url, {
      method: options.method ?? 'GET',
      headers,
      body: options.body,
      redirect: 'follow',
      signal: controller.signal
    })
    const buffer = Buffer.from(await res.arrayBuffer())
    const flatHeaders: Record<string, string> = {}
    res.headers.forEach((v, k) => {
      flatHeaders[k] = v
    })
    if (!res.ok && !options.allowHttpError) {
      const err = new Error(`HTTP ${res.status} ${res.statusText}`) as Error & { httpStatus?: number }
      err.httpStatus = res.status
      throw err
    }
    return { ok: res.ok, status: res.status, finalUrl: res.url || url, headers: flatHeaders, buffer }
  } catch (err) {
    const e = err as Error
    if (e.name === 'AbortError') throw new Error(`请求超时（${timeoutMs / 1000}s）`)
    throw new Error(e.message || '网络请求失败')
  } finally {
    clearTimeout(timer)
  }
}

export async function request(url: string, options: RequestOptions = {}): Promise<RawResponse> {
  const timeoutMs = (options.timeout ?? 20) * 1000
  const method = (options.method ?? 'GET').toUpperCase()
  const canDedupe = !options.noDedupe && (method === 'GET' || method === 'HEAD') && !options.body
  const dedupeKey = canDedupe
    ? `${method} ${url} ${JSON.stringify(options.header ?? {})} ${timeoutMs} ${options.allowHttpError ? 1 : 0}`
    : ''

  if (canDedupe) {
    const pending = inflightRequests.get(dedupeKey)
    if (pending) return pending
  }

  const retries = Math.max(0, Math.min(3, options.retries ?? (method === 'GET' ? 1 : 0)))
  const run = async (): Promise<RawResponse> => {
    let lastErr: Error | null = null
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        return await requestOnce(url, options, timeoutMs)
      } catch (err) {
        const e = err as Error & { httpStatus?: number }
        lastErr = e
        // HTTP 状态码错误说明网络是通的，不重复打站；只对超时 / 断网 / DNS 失败重试
        if (e.httpStatus) break
        if (attempt < retries) await sleep(160 + attempt * 220)
      }
    }
    throw lastErr || new Error('网络请求失败')
  }

  if (!canDedupe) return run()
  const task = run().finally(() => {
    if (inflightRequests.get(dedupeKey) === task) inflightRequests.delete(dedupeKey)
  })
  inflightRequests.set(dedupeKey, task)
  return task
}

export async function fetchText(url: string, options: RequestOptions = {}): Promise<string> {
  const res = await request(url, options)
  return decodeResponse(res, options.encoding)
}

/** 已经拿到 RawResponse 时的解码版本：按响应头 / 内容嗅探编码再转成文本 */
export function decodeResponse(res: RawResponse, forced?: string): string {
  const contentType = res.headers['content-type'] ?? ''
  const encoding = detectEncoding(res.buffer, contentType, forced)
  if (encoding === 'utf-8' || encoding === 'utf8') return res.buffer.toString('utf-8')
  if (!iconv.encodingExists(encoding)) return res.buffer.toString('utf-8')
  return iconv.decode(res.buffer, encoding)
}

/** 带 JSON.parse 容错的文本接口：部分站点返回 BOM 或非标准 JSON */
export async function fetchJson<T = unknown>(url: string, options: RequestOptions = {}): Promise<T> {
  const text = await fetchText(url, options)
  return parseLooseJson<T>(text)
}

export function parseLooseJson<T = unknown>(text: string): T {
  const cleaned = text.replace(/^\uFEFF/, '').trim()
  try {
    return JSON.parse(cleaned) as T
  } catch {
    // 兜底：截取第一个 { 到最后一个 }
    const start = cleaned.indexOf('{')
    const end = cleaned.lastIndexOf('}')
    if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1)) as T
    throw new Error('返回内容不是合法 JSON')
  }
}

/** 按 host 通配规则匹配请求头，支持 *.example.com */
export function matchHeaderRules(
  url: string,
  rules: Array<{ host: string; header: Record<string, string> }>
): Record<string, string> {
  let host = ''
  try {
    host = new URL(url).host
  } catch {
    return {}
  }
  const merged: Record<string, string> = {}
  for (const rule of rules) {
    const pattern = rule.host?.trim()
    if (!pattern) continue
    const re = new RegExp(
      '^' + pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$',
      'i'
    )
    if (re.test(host)) Object.assign(merged, rule.header ?? {})
  }
  return merged
}
