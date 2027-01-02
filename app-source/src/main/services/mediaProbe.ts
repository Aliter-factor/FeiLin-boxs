import type { MediaProbeResult } from '@shared/types'
import { isHttpUrl } from '@shared/liveUrl'
import { DEFAULT_UA, matchHeaderRules } from './http'
import { getSettings } from './settings'
import { getParsed, listSources } from './sources'

/**
 * 点播线路体检：给每条线路的当前集测一次「能不能播 + 首字节多快 + 吞吐多少」，
 * 用来优先选择最流畅的片源，并在播放卡顿后挑选备用线路。
 *
 * 只读一小段数据就断开，不会把整部电影拉下来：
 *  - 直链 mp4 / webm 等：Range 请求前 256KB
 *  - m3u8：先读播放列表，再取第一个分片的前 256KB 测速
 */

const MAX_URLS = 30
const MAX_CONCURRENCY = 4
const DEFAULT_TIMEOUT = 5
const SAMPLE_BYTES = 256 * 1024

export interface MediaProbeOptions {
  timeout?: number
  maxBytes?: number
}

interface SampleResult {
  ok: boolean
  status: number
  ms: number
  bytes: number
  speed: number
  text?: string
  contentType: string
  error?: string
}

function errorMessage(err: unknown): string {
  const e = err as Error
  if (e?.name === 'AbortError') return '超时'
  return e?.message || '网络错误'
}

async function fetchSample(
  url: string,
  timeoutMs: number,
  header: Record<string, string>,
  maxBytes: number,
  wantText: boolean
): Promise<SampleResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const started = Date.now()
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': DEFAULT_UA,
        Accept: '*/*',
        Range: `bytes=0-${Math.max(1024, maxBytes) - 1}`,
        ...header
      }
    })
    const status = res.status
    const contentType = res.headers.get('content-type') || ''
    if (!res.ok && status !== 206) {
      await res.body?.cancel().catch(() => undefined)
      return { ok: false, status, ms: Date.now() - started, bytes: 0, speed: 0, contentType, error: `HTTP ${status}` }
    }
    const reader = res.body?.getReader()
    if (!reader) {
      return { ok: false, status, ms: Date.now() - started, bytes: 0, speed: 0, contentType, error: '没有返回视频数据' }
    }

    const chunks: Buffer[] = []
    let bytes = 0
    let firstAt = 0
    let lastAt = 0
    const deadline = Date.now() + Math.min(timeoutMs, 2800)
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value || !value.length) continue
      const now = Date.now()
      if (!firstAt) firstAt = now
      lastAt = now
      const take = value.subarray(0, Math.max(0, maxBytes - bytes))
      if (take.length) {
        bytes += take.length
        if (wantText && bytes <= 65536) chunks.push(Buffer.from(take))
      }
      if (bytes >= maxBytes || now >= deadline) {
        await reader.cancel().catch(() => undefined)
        break
      }
    }

    const totalMs = Date.now() - started
    const firstByteMs = firstAt ? firstAt - started : totalMs
    const readMs = lastAt && firstAt ? Math.max(1, lastAt - firstAt) : Math.max(1, totalMs)
    const speed = bytes > 0 ? Math.round(bytes / (readMs / 1000)) : 0
    return {
      ok: bytes > 0,
      status,
      ms: firstByteMs,
      bytes,
      speed,
      text: wantText ? Buffer.concat(chunks).toString('utf8') : undefined,
      contentType
    }
  } catch (err) {
    return { ok: false, status: 0, ms: Date.now() - started, bytes: 0, speed: 0, contentType: '', error: errorMessage(err) }
  } finally {
    clearTimeout(timer)
  }
}

async function probeOne(
  url: string,
  timeoutMs: number,
  header: Record<string, string>,
  maxBytes: number,
  depth = 0
): Promise<MediaProbeResult> {
  const sample = await fetchSample(url, timeoutMs, header, depth === 0 ? 96 * 1024 : maxBytes, true)
  if (!sample.ok) {
    return {
      ok: false,
      ms: sample.ms,
      status: sample.status || undefined,
      contentType: sample.contentType || undefined,
      error: sample.error || '没有响应内容'
    }
  }

  const type = sample.contentType.toLowerCase()
  const looksHls =
    /#EXTM3U/i.test(sample.text || '') || /mpegurl|m3u8/i.test(type) || /\.m3u8(\?|#|$)/i.test(url)
  if (looksHls && depth < 2) {
    const text = sample.text || ''
    if (!/#EXTM3U/i.test(text)) {
      return {
        ok: false,
        ms: sample.ms,
        status: sample.status,
        contentType: sample.contentType,
        error: '播放列表为空或不是有效的 m3u8'
      }
    }
    // master 列表取第一条码率线路，media 列表取第一条分片；都只测前一小段
    const nextPath = text
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find((s) => s && !s.startsWith('#'))
    if (!nextPath) {
      return {
        ok: false,
        ms: sample.ms,
        status: sample.status,
        contentType: sample.contentType,
        error: '播放列表里没有可用分片'
      }
    }
    let nextUrl = ''
    try {
      nextUrl = new URL(nextPath, url).toString()
    } catch {
      return { ok: false, ms: sample.ms, status: sample.status, error: '分片地址无效' }
    }
    const remain = Math.max(1500, timeoutMs - sample.ms)
    const sub = await probeOne(nextUrl, remain, header, maxBytes, depth + 1)
    if (!sub.ok) {
      return {
        ok: false,
        ms: sample.ms + sub.ms,
        status: sub.status || sample.status,
        contentType: type,
        error: `分片不可用（${sub.error || '未知错误'}）`
      }
    }
    return {
      ...sub,
      kind: 'hls',
      ms: sample.ms + sub.ms,
      contentType: type || sub.contentType
    }
  }

  if (/text\/html/i.test(type)) {
    return {
      ok: false,
      ms: sample.ms,
      status: sample.status,
      contentType: sample.contentType,
      error: '返回的是网页而不是视频地址'
    }
  }

  return {
    ok: true,
    ms: sample.ms,
    speed: sample.speed,
    bytes: sample.bytes,
    status: sample.status,
    contentType: sample.contentType || undefined,
    kind: looksHls ? 'hls' : 'file'
  }
}

async function pool<T, R>(items: T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let cursor = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      for (;;) {
        const i = cursor++
        if (i >= items.length) return
        out[i] = await run(items[i])
      }
    })
  )
  return out
}

export async function probeMedia(
  urls: string[],
  options: MediaProbeOptions = {}
): Promise<Record<string, MediaProbeResult>> {
  const unique = [...new Set((urls || []).map((u) => String(u || '').trim()).filter(Boolean))].slice(0, MAX_URLS)
  const targets = unique.filter(isHttpUrl)
  const out: Record<string, MediaProbeResult> = {}
  if (!targets.length) return out

  const settings = await getSettings()
  const timeoutMs = Math.max(1200, Math.min(12000, Math.round((options.timeout ?? DEFAULT_TIMEOUT) * 1000)))
  const maxBytes = Math.max(32 * 1024, Math.min(1024 * 1024, Number(options.maxBytes) || SAMPLE_BYTES))
  const rules = (await listSources())
    .filter((s) => s.enabled)
    .flatMap((s) => getParsed(s.id)?.headers ?? [])

  const results = await pool(targets, MAX_CONCURRENCY, (url) =>
    probeOne(url, timeoutMs, { 'User-Agent': settings.userAgent, ...matchHeaderRules(url, rules) }, maxBytes, 0)
  )
  targets.forEach((url, i) => {
    out[url] = results[i]
  })
  return out
}
