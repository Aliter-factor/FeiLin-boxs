// 应用内更新检查（零后端成本方案）
// 默认读取 GitHub Releases API（仓库公开且免费），也可以配置：
// 1) 自定义 manifest URL（JSON：{ version, apkUrl, notes, size, sha256 }）
// 2) GitHub 仓库 owner/repo，最新 Release 里上传 .apk 资产即可被自动识别
// 3) 桌面端直接打开发布页手动下载

const LS_SOURCE = 'feilin:update:source'
const LS_LAST = 'feilin:update:last'
const LS_SKIP = 'feilin:update:skip'
const LS_AUTO = 'feilin:update:auto'

export const DEFAULT_REPO = 'Aliter-factor/FeiLin-boxs'
const CHECK_TTL = 10 * 60 * 1000

export function isNativeApp() {
  return !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform())
}

export function getUpdateSource() {
  try {
    return (localStorage.getItem(LS_SOURCE) || '').trim() || DEFAULT_REPO
  } catch (e) {
    return DEFAULT_REPO
  }
}

export function setUpdateSource(v) {
  try {
    const text = String(v || '').trim()
    if (!text || text === DEFAULT_REPO) localStorage.removeItem(LS_SOURCE)
    else localStorage.setItem(LS_SOURCE, text)
  } catch (e) {
    /* ignore */
  }
}

export function isAutoUpdateCheck() {
  try {
    return localStorage.getItem(LS_AUTO) !== '0'
  } catch (e) {
    return true
  }
}

export function setAutoUpdateCheck(on) {
  try {
    localStorage.setItem(LS_AUTO, on ? '1' : '0')
  } catch (e) {
    /* ignore */
  }
}

export function getSkippedVersion() {
  try {
    return localStorage.getItem(LS_SKIP) || ''
  } catch (e) {
    return ''
  }
}

export function skipVersion(version) {
  try {
    localStorage.setItem(LS_SKIP, version || '')
  } catch (e) {
    /* ignore */
  }
}

export function clearSkipVersion() {
  try {
    localStorage.removeItem(LS_SKIP)
  } catch (e) {
    /* ignore */
  }
}

export function normalizeVersion(v) {
  return String(v || '')
    .trim()
    .replace(/^v/i, '')
    .replace(/[^0-9.].*$/, '')
}

export function compareVersion(a, b) {
  const pa = normalizeVersion(a).split('.').map((x) => parseInt(x, 10) || 0)
  const pb = normalizeVersion(b).split('.').map((x) => parseInt(x, 10) || 0)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0)
    if (d !== 0) return d > 0 ? 1 : -1
  }
  return 0
}

function withTimeout(ms) {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = setTimeout(() => {
    try {
      ctrl && ctrl.abort()
    } catch (e) {
      /* ignore */
    }
  }, ms)
  return { signal: ctrl ? ctrl.signal : undefined, clear: () => clearTimeout(timer) }
}

async function fetchJson(url, timeoutMs = 9000) {
  const t = withTimeout(timeoutMs)
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: t.signal,
      cache: 'no-store'
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return await res.json()
  } finally {
    t.clear()
  }
}

// 主地址与镜像同时请求，谁先成功用谁；避免 GitHub 直连被墙时先白等一个完整超时
async function fetchJsonFast(urls, timeoutMs = 7000) {
  const list = Array.from(new Set((urls || []).filter(Boolean)))
  if (!list.length) throw new Error('没有可用的更新地址')
  if (list.length === 1) return fetchJson(list[0], timeoutMs)
  try {
    return await Promise.any(list.map((u) => fetchJson(u, timeoutMs)))
  } catch (err) {
    const errors = (err && err.errors) || []
    throw errors[0] || err || new Error('检查更新失败')
  }
}

function pickApkAsset(assets) {
  if (!Array.isArray(assets)) return null
  const apks = assets.filter((a) => a && /\.apk(\?|$)/i.test(String(a.name || a.browser_download_url || '')))
  if (!apks.length) return null
  // 优先文件名带 feilin / tvbox 的安装包
  return apks.find((a) => /feilin|tvbox|菲林/i.test(a.name || '')) || apks[0]
}

// 返回按速度优先排序的候选下载地址：国内镜像在前，GitHub 直连兜底。
// 原生端会并行分片下载，并在镜像失效或速度过慢时自动切换到下一个地址。
function mirrorUrls(url) {
  const raw = String(url || '').trim()
  if (!/^https?:\/\//i.test(raw)) return []
  const out = []
  try {
    const u = new URL(raw)
    if (/github\.com$|githubusercontent\.com$/i.test(u.hostname)) {
      out.push('https://gh-proxy.org/' + raw)
      out.push('https://ghproxy.net/' + raw)
      out.push('https://gh-proxy.com/' + raw)
      out.push('https://ghfast.top/' + raw)
    }
  } catch (e) {
    /* ignore */
  }
  out.push(raw)
  return Array.from(new Set(out))
}

function buildDownloadUrls(apkUrl, extraFallback) {
  const raw = String(apkUrl || '').trim()
  if (!/^https?:\/\//i.test(raw)) return []
  const list = mirrorUrls(raw)
  const extra = String(extraFallback || '').trim()
  if (/^https?:\/\//i.test(extra) && !list.includes(extra)) {
    // 用户自定义清单提供了备用地址：插在镜像之后、直连之前
    if (list.length > 1) list.splice(list.length - 1, 0, extra)
    else list.unshift(extra)
  }
  return Array.from(new Set(list))
}

function parseManifest(data) {
  if (!data || typeof data !== 'object') return null
  const version = normalizeVersion(data.version || data.tag_name || data.tag || data.name)
  const apkUrl = String(data.apkUrl || data.apk_url || data.apk || data.downloadUrl || data.url || '').trim()
  if (!version || !apkUrl) return null
  const downloadUrls = buildDownloadUrls(apkUrl, data.fallbackUrl || data.mirrorUrl || '')
  return {
    latestVersion: version,
    apkUrl,
    fallbackUrl: downloadUrls.find((u) => u !== apkUrl) || '',
    downloadUrls,
    notes: String(data.notes || data.body || data.changelog || '').trim(),
    size: Number(data.size) || 0,
    sha256: String(data.sha256 || '').trim(),
    htmlUrl: String(data.htmlUrl || data.releaseUrl || data.page || '').trim()
  }
}

function parseRelease(data) {
  if (!data || typeof data !== 'object') return null
  const version = normalizeVersion(data.tag_name || data.name)
  const asset = pickApkAsset(data.assets)
  if (!version) return null
  const apkUrl = asset ? String(asset.browser_download_url || asset.url || '') : ''
  const downloadUrls = apkUrl ? buildDownloadUrls(apkUrl, '') : []
  return {
    latestVersion: version,
    apkUrl,
    fallbackUrl: downloadUrls.find((u) => u !== apkUrl) || '',
    downloadUrls,
    notes: String(data.body || '').trim(),
    size: asset ? Number(asset.size) || 0 : 0,
    sha256: '',
    htmlUrl: String(data.html_url || '').trim(),
    hasApk: !!apkUrl
  }
}

/**
 * 检查更新。返回:
 * { ok, hasUpdate, currentVersion, latestVersion, notes, apkUrl, fallbackUrl, size, sha256, htmlUrl, source, error? }
 */
export async function checkUpdate(currentVersion, opts = {}) {
  const version = normalizeVersion(currentVersion)
  const source = getUpdateSource()
  const force = !!opts.force
  if (!force) {
    try {
      const raw = localStorage.getItem(LS_LAST)
      if (raw) {
        const last = JSON.parse(raw)
        if (last && last.source === source && last.currentVersion === version && Date.now() - last.at < CHECK_TTL) {
          if (last.error) return last
          if (last.data) return { ...last.data, fromCache: true }
        }
      }
    } catch (e) {
      /* ignore */
    }
  }

  let result = { ok: false, hasUpdate: false, currentVersion: version, source }
  try {
    let parsed = null
    if (/^https?:\/\//i.test(source)) {
      let lastErr = null
      try {
        const data = await fetchJsonFast(mirrorUrls(source))
        parsed = parseManifest(data)
        if (!parsed) lastErr = new Error('更新清单缺少 version 或 apkUrl')
      } catch (e) {
        lastErr = e
      }
      if (!parsed) throw lastErr || new Error('读取更新清单失败')
    } else {
      const repo = source.replace(/^\/+|\/+$/g, '')
      let lastErr = null
      let release = null
      try {
        release = await fetchJsonFast(mirrorUrls(`https://api.github.com/repos/${repo}/releases/latest`))
      } catch (e) {
        lastErr = e
      }
      if (!release) throw lastErr || new Error('检查更新失败')
      if (release.message && /not found/i.test(String(release.message))) {
        // 仓库还没有发布 Release 时视为已是最新，而不是报错
        parsed = { latestVersion: version, apkUrl: '', fallbackUrl: '', notes: '', size: 0, sha256: '', htmlUrl: `https://github.com/${repo}/releases`, hasApk: false }
      } else {
        parsed = parseRelease(release)
      }
      if (!parsed) throw new Error('Release 数据格式异常')
    }
    const hasUpdate = compareVersion(parsed.latestVersion, version) > 0
    result = {
      ok: true,
      hasUpdate,
      currentVersion: version,
      latestVersion: parsed.latestVersion,
      notes: parsed.notes || '',
      apkUrl: parsed.apkUrl || '',
      fallbackUrl: parsed.fallbackUrl || '',
      downloadUrls: parsed.downloadUrls || [],
      size: parsed.size || 0,
      sha256: parsed.sha256 || '',
      htmlUrl: parsed.htmlUrl || '',
      hasApk: parsed.hasApk !== false && !!parsed.apkUrl,
      source
    }
  } catch (err) {
    result = {
      ok: false,
      hasUpdate: false,
      currentVersion: version,
      source,
      error: (err && err.message) || '检查更新失败'
    }
  }

  try {
    // 只缓存成功结果；失败结果不落缓存，避免一次断网导致 6 小时都不再提示更新
    if (result.ok) {
      localStorage.setItem(LS_LAST, JSON.stringify({ at: Date.now(), source, currentVersion: version, data: result, error: '' }))
    } else {
      localStorage.removeItem(LS_LAST)
    }
  } catch (e) {
    /* ignore */
  }
  return result
}

export async function installUpdateNative(info) {
  const u = window.api && window.api.update
  if (!u || !u.install) throw new Error('当前环境不支持应用内安装')
  if (!info || !info.apkUrl) throw new Error('该版本暂未提供 Android 安装包')
  return u.install(info.apkUrl, {
    fallbackUrl: info.fallbackUrl,
    downloadUrls: info.downloadUrls || [],
    version: info.latestVersion
  })
}

export function formatBytes(n) {
  const v = Number(n) || 0
  if (v <= 0) return ''
  if (v >= 1024 * 1024) return (v / 1024 / 1024).toFixed(1) + ' MB'
  if (v >= 1024) return (v / 1024).toFixed(0) + ' KB'
  return v + ' B'
}