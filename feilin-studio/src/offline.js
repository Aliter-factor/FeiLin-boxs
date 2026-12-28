// 离线缓存（下载）管理器
// - 直链 MP4：整文件保存为 Blob
// - HLS (.m3u8)：解析主/媒体播放列表，保存 key / init map / 全部分片，播放时用 Blob URL 重写清单交给 hls.js
// - 数据存 IndexedDB（容量远大于 localStorage），支持列表、删除、离线播放
// - 直播流（无 ENDLIST）和 BYTERANGE 分片暂不支持，会给出明确提示

const DB_NAME = 'feilin_offline_v1'
const DB_VERSION = 1
const STORE_ITEMS = 'items'
const STORE_BLOBS = 'blobs'
const TOKEN_BASE = 'https://feilin.offline/asset/'

let dbPromise = null

function openDB() {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前环境不支持离线缓存'))
      return
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_ITEMS)) {
        db.createObjectStore(STORE_ITEMS, { keyPath: 'id' })
      }
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        const store = db.createObjectStore(STORE_BLOBS, { keyPath: 'key' })
        store.createIndex('itemId', 'itemId', { unique: false })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error || new Error('打开离线缓存数据库失败'))
  }).catch((err) => {
    dbPromise = null
    throw err
  })
  return dbPromise
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error || new Error('离线缓存写入失败'))
    tx.onabort = () => reject(tx.error || new Error('离线缓存写入被中止'))
  })
}

function reqAsPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export function hashText(text) {
  let h = 5381
  const s = String(text || '')
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) + h + s.charCodeAt(i)) >>> 0
  }
  return h.toString(36)
}

export function formatOfflineSize(n) {
  const v = Number(n) || 0
  if (v <= 0) return ''
  if (v >= 1024 * 1024 * 1024) return (v / 1024 / 1024 / 1024).toFixed(2) + ' GB'
  if (v >= 1024 * 1024) return (v / 1024 / 1024).toFixed(1) + ' MB'
  if (v >= 1024) return (v / 1024).toFixed(0) + ' KB'
  return v + ' B'
}

export function isHlsUrl(url) {
  return /\.m3u8(\?|#|$)/i.test(String(url || '')) || /format=m3u8/i.test(String(url || ''))
}

export function makeOfflineId(url) {
  return 'off_' + hashText(String(url || ''))
}

export async function listOfflineItems() {
  try {
    const db = await openDB()
    const tx = db.transaction(STORE_ITEMS, 'readonly')
    const all = await reqAsPromise(tx.objectStore(STORE_ITEMS).getAll())
    return (all || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
  } catch (e) {
    return []
  }
}

export async function getOfflineItem(id) {
  const db = await openDB()
  const tx = db.transaction(STORE_ITEMS, 'readonly')
  return await reqAsPromise(tx.objectStore(STORE_ITEMS).get(id))
}

export async function findOfflineItem(query) {
  const items = await listOfflineItems()
  if (!items.length) return null
  const url = query && query.url ? String(query.url) : ''
  if (url) {
    const exact = items.find((it) => it.sourceUrl === url)
    if (exact) return exact
  }
  if (query && query.sourceKey && query.detailId) {
    const hit = items.find(
      (it) =>
        it.sourceKey === query.sourceKey &&
        String(it.detailId || '') === String(query.detailId || '') &&
        Number(it.episodeIndex) === Number(query.episodeIndex) &&
        (query.episodeIndex !== undefined && query.episodeIndex !== null) &&
        (query.lineIndex === undefined ||
          query.lineIndex === null ||
          it.lineIndex === undefined ||
          it.lineIndex === null ||
          Number(it.lineIndex) === Number(query.lineIndex))
    )
    if (hit) return hit
  }
  return null
}

export async function deleteOfflineItem(id) {
  if (!id) return
  const db = await openDB()
  const tx = db.transaction([STORE_ITEMS, STORE_BLOBS], 'readwrite')
  tx.objectStore(STORE_ITEMS).delete(id)
  const index = tx.objectStore(STORE_BLOBS).index('itemId')
  const keys = await reqAsPromise(index.getAllKeys(IDBKeyRange.only(id)))
  const store = tx.objectStore(STORE_BLOBS)
  for (const k of keys || []) store.delete(k)
  await txDone(tx)
}

export async function clearAllOffline() {
  const items = await listOfflineItems()
  for (const it of items) await deleteOfflineItem(it.id)
}

async function putBlob(db, itemId, key, blob) {
  const tx = db.transaction(STORE_BLOBS, 'readwrite')
  tx.objectStore(STORE_BLOBS).put({ key: `${itemId}::${key}`, itemId, assetKey: String(key), blob, size: blob.size || 0 })
  try {
    await txDone(tx)
  } catch (err) {
    const name = err && err.name
    if (name === 'QuotaExceededError' || /quota/i.test(String(err && err.message))) {
      throw new Error('手机存储空间不足，无法继续缓存')
    }
    throw err
  }
}

async function loadBlobMap(itemId) {
  const db = await openDB()
  const tx = db.transaction(STORE_BLOBS, 'readonly')
  const index = tx.objectStore(STORE_BLOBS).index('itemId')
  const rows = await reqAsPromise(index.getAll(IDBKeyRange.only(itemId)))
  const map = new Map()
  for (const row of rows || []) map.set(String(row.assetKey), row)
  return map
}

async function fetchBlob(url, signal) {
  const res = await fetch(url, { method: 'GET', signal, cache: 'no-store' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return await res.blob()
}

async function fetchText(url, signal) {
  const res = await fetch(url, { method: 'GET', signal, cache: 'no-store' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return await res.text()
}

function resolveUrl(uri, baseUrl) {
  try {
    return new URL(uri, baseUrl).toString()
  } catch (e) {
    if (/^https?:\/\//i.test(uri)) return uri
    const i = baseUrl.lastIndexOf('/')
    return (i >= 0 ? baseUrl.slice(0, i + 1) : baseUrl) + uri
  }
}

function isMasterPlaylist(text) {
  return /#EXT-X-STREAM-INF/i.test(text)
}

function parseMasterVariants(text, baseUrl) {
  const lines = text.split(/\r?\n/).map((l) => l.trim())
  const variants = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line.startsWith('#EXT-X-STREAM-INF')) continue
    const bwMatch = /BANDWIDTH=(\d+)/i.exec(line)
    const bandwidth = bwMatch ? parseInt(bwMatch[1], 10) : 0
    let j = i + 1
    while (j < lines.length && (!lines[j] || lines[j].startsWith('#'))) j++
    if (j < lines.length) variants.push({ uri: lines[j], bandwidth })
  }
  return variants
}

function rewriteTagUri(line, token) {
  return line.replace(/URI="([^"]+)"/i, `URI="${token}"`)
}

async function downloadHls(url, itemId, onProgress, signal) {
  const db = await openDB()
  let playlistUrl = url
  let playlistText = await fetchText(playlistUrl, signal)
  if (!/#EXTM3U/i.test(playlistText)) throw new Error('播放列表格式不正确')
  // 主清单：挑选码率最高的子清单
  if (isMasterPlaylist(playlistText)) {
    const variants = parseMasterVariants(playlistText, playlistUrl)
    if (!variants.length) throw new Error('主播放列表里没有可用清晰度')
    variants.sort((a, b) => b.bandwidth - a.bandwidth)
    playlistUrl = resolveUrl(variants[0].uri, playlistUrl)
    playlistText = await fetchText(playlistUrl, signal)
    if (isMasterPlaylist(playlistText)) {
      const nested = parseMasterVariants(playlistText, playlistUrl)
      if (nested.length) {
        nested.sort((a, b) => b.bandwidth - a.bandwidth)
        playlistUrl = resolveUrl(nested[0].uri, playlistUrl)
        playlistText = await fetchText(playlistUrl, signal)
      }
    }
  }
  if (!/#EXT-X-ENDLIST/i.test(playlistText)) throw new Error('直播流不支持离线缓存')
  if (/#EXT-X-BYTERANGE/i.test(playlistText)) throw new Error('暂不支持 BYTERANGE 分片流')

  const lines = playlistText.split(/\r?\n/)
  const assetUrls = []
  const newLines = []
  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) {
      newLines.push(rawLine)
      continue
    }
    if (line.startsWith('#')) {
      if (/^#EXT-X-(KEY|SESSION-KEY|MAP):/i.test(line) && /URI="/i.test(line)) {
        const m = /URI="([^"]+)"/i.exec(line)
        if (m && m[1] && !/^data:/i.test(m[1])) {
          const abs = resolveUrl(m[1], playlistUrl)
          const idx = assetUrls.length
          assetUrls.push(abs)
          newLines.push(rewriteTagUri(line, TOKEN_BASE + idx))
          continue
        }
      }
      newLines.push(rawLine)
      continue
    }
    const abs = resolveUrl(line, playlistUrl)
    const idx = assetUrls.length
    assetUrls.push(abs)
    newLines.push(TOKEN_BASE + idx)
  }
  if (!assetUrls.length) throw new Error('播放列表里没有可缓存的分片')
  const uniqueSegs = assetUrls.length

  let done = 0
  let totalBytes = 0
  const concurrency = 4
  let cursor = 0
  let failed = null
  const worker = async () => {
    for (;;) {
      if (signal && signal.aborted) throw new Error('已取消下载')
      if (failed) throw failed
      const i = cursor++
      if (i >= uniqueSegs) return
      try {
        const blob = await fetchBlob(assetUrls[i], signal)
        if (signal && signal.aborted) throw new Error('已取消下载')
        await putBlob(db, itemId, String(i), blob)
        totalBytes += blob.size || 0
      } catch (err) {
        failed = err
        throw err
      } finally {
        done++
        if (onProgress) {
          onProgress({
            percent: Math.min(0.98, done / uniqueSegs),
            phase: '下载分片',
            detail: `${done}/${uniqueSegs}`,
            bytes: totalBytes
          })
        }
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(concurrency, uniqueSegs) }, () => worker()))
  } catch (err) {
    throw err
  }
  if (failed) throw failed
  const rewritten = newLines.join('\n')
  const playlistBlob = new Blob([rewritten], { type: 'application/vnd.apple.mpegurl' })
  await putBlob(db, itemId, 'playlist', playlistBlob)
  if (onProgress) onProgress({ percent: 1, phase: '完成', detail: `${uniqueSegs} 个分片`, bytes: totalBytes })
  return { kind: 'hls', size: totalBytes, segments: uniqueSegs, extra: { variantUrl: playlistUrl } }
}

async function downloadMp4(url, itemId, onProgress, signal) {
  const db = await openDB()
  const res = await fetch(url, { method: 'GET', signal, cache: 'no-store' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const total = Number(res.headers.get('content-length')) || Number(res.headers.get('Content-Length')) || 0
  const type = res.headers.get('content-type') || 'video/mp4'
  let blob
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader()
    const chunks = []
    let loaded = 0
    for (;;) {
      if (signal && signal.aborted) {
        try {
          reader.cancel()
        } catch (e) {
          /* ignore */
        }
        throw new Error('已取消下载')
      }
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        chunks.push(value)
        loaded += value.byteLength || 0
        if (onProgress) {
          onProgress({
            percent: total ? Math.min(0.98, loaded / total) : 0.5,
            phase: '下载视频',
            detail: total ? `${Math.round((loaded / total) * 100)}%` : '',
            bytes: loaded
          })
        }
      }
    }
    blob = new Blob(chunks, { type })
  } else {
    blob = await res.blob()
  }
  await putBlob(db, itemId, '0', blob)
  if (onProgress) onProgress({ percent: 1, phase: '完成', detail: '', bytes: blob.size || 0 })
  return { kind: 'mp4', size: blob.size || 0, segments: 1, extra: {} }
}

/**
 * 下载一部影片/一集到离线缓存。
 * @param {object} task { url, kind?: 'hls'|'mp4', title, poster, meta: {sourceKey, detailId, episodeIndex, episodeName, ...} }
 * @param {(p:{percent:number,phase:string,detail:string,bytes:number})=>void} onProgress
 * @param {AbortSignal} signal
 */
export async function downloadOffline(task, onProgress, signal) {
  if (!task || !task.url) throw new Error('缺少播放地址')
  const url = String(task.url).trim()
  const kind = task.kind || (isHlsUrl(url) ? 'hls' : 'mp4')
  const id = task.id || makeOfflineId(url)
  const db = await openDB()
  // 重下前先清掉旧数据
  try {
    await deleteOfflineItem(id)
  } catch (e) {
    /* ignore */
  }
  let result
  try {
    if (onProgress) onProgress({ percent: 0.01, phase: kind === 'hls' ? '读取播放列表' : '连接视频源', detail: '', bytes: 0 })
    if (kind === 'hls') result = await downloadHls(url, id, onProgress, signal)
    else result = await downloadMp4(url, id, onProgress, signal)
  } catch (err) {
    // 失败/取消时清理半成品
    try {
      await deleteOfflineItem(id)
    } catch (e) {
      /* ignore */
    }
    throw err
  }
  const now = Date.now()
  const meta = {
    id,
    sourceUrl: url,
    kind: result.kind,
    title: task.title || '未命名影片',
    poster: task.poster || '',
    sourceName: task.sourceName || '',
    sourceKey: (task.meta && task.meta.sourceKey) || '',
    detailId: (task.meta && task.meta.detailId) || '',
    lineIndex:
      task.meta && task.meta.lineIndex !== undefined && task.meta.lineIndex !== null ? Number(task.meta.lineIndex) : null,
    episodeIndex: task.meta && task.meta.episodeIndex !== undefined ? Number(task.meta.episodeIndex) : null,
    episodeName: (task.meta && task.meta.episodeName) || '',
    size: result.size || 0,
    segments: result.segments || 0,
    extra: result.extra || {},
    createdAt: now
  }
  const tx = db.transaction(STORE_ITEMS, 'readwrite')
  tx.objectStore(STORE_ITEMS).put(meta)
  await txDone(tx)
  return meta
}

/**
 * 为离线缓存生成可播放地址；返回 { url, kind, release() }。
 * HLS 会把清单中的占位 URI 重写为 Blob URL，播放结束后应调用 release() 释放。
 */
export async function getOfflinePlayback(meta) {
  if (!meta || !meta.id) throw new Error('离线缓存不存在')
  const blobs = await loadBlobMap(meta.id)
  if (!blobs.size) throw new Error('离线缓存数据缺失，请重新缓存')
  const created = []
  const makeUrl = (blob) => {
    const u = URL.createObjectURL(blob)
    created.push(u)
    return u
  }
  const release = () => {
    for (const u of created) {
      try {
        URL.revokeObjectURL(u)
      } catch (e) {
        /* ignore */
      }
    }
    created.length = 0
  }
  if (meta.kind === 'mp4') {
    const row = blobs.get('0')
    if (!row) throw new Error('离线视频数据缺失')
    return { url: makeUrl(row.blob), kind: 'mp4', release }
  }
  const playlistRow = blobs.get('playlist')
  if (!playlistRow) throw new Error('离线播放列表缺失')
  let text = await playlistRow.blob.text()
  text = text.replace(/https:\/\/feilin\.offline\/asset\/(\d+)/g, (m, idx) => {
    const row = blobs.get(String(idx))
    if (!row) return m
    return makeUrl(row.blob)
  })
  const playlistBlob = new Blob([text], { type: 'application/vnd.apple.mpegurl' })
  const url = makeUrl(playlistBlob)
  return { url, kind: 'hls', release }
}