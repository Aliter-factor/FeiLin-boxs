import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import type { ConfigSource, SourcePresetInfo } from '@shared/types'
import { addSource, listSources, syncSource, updateSource } from './sources'
import { readStore, writeStore } from './store'

/** 记住「内置订阅已经送过了」，避免用户删光后重启又冒出来 */
const BUNDLED_FLAG = 'bundled-sources'
/**
 * 内置订阅内容版本号。改了 PUBLIC_CMS 里的站点 / 首页内容位就把它加一，
 * 老安装包启动时 refreshBundledPreset() 会把数据目录里的旧预设换掉。
 */
const PRESET_REV = '2026-12-26-fast-sources-3'
const PRESET_REV_FLAG = 'bundled-preset-rev'

/**
 * 内置推荐订阅。
 *
 * 打包版走 `ensureBundledSources()`：装完直接就是「带源」状态，打开就能搜。
 * 设置页里仍然把它列出来，用户可以随时删掉，删干净了也不会自己长回来。
 *
 * 点「添加」时会把配置内容落到 <数据目录>/presets/<id>.json，
 * 而不是引用仓库里的 samples/，这样仓库删了、应用换台机器也能继续用。
 */
export interface SourcePreset {
  id: string
  name: string
  desc: string
  /** 给界面显示用：这个订阅里有几个站点 */
  siteCount: number
  /** 给界面显示用：这个订阅里有几个直播源 */
  liveCount: number
  config: {
    format: string
    name: string
    note: string
    sites: Record<string, unknown>[]
    lives: Record<string, unknown>[]
    tvboxDesktop?: Record<string, unknown>
  }
}

const PUBLIC_CMS: SourcePreset = {
  id: 'public-cms',
  name: '公开可用源（苹果CMS 采集站）',
  desc: '实测可用的 8 个公开采集接口（非凡 / 光速 / 百度 / 金鹰 / 最大 / 豪华 / 360 / 速播）。公开站随时可能失效，应用启动时会自动把内置源更新到当前可用的一批。',
  siteCount: 8,
  liveCount: 2,
  config: {
    format: 'tvbox-desktop/1',
    name: '公开可用源（苹果CMS 采集站）',
    note: '实测可用的公开采集接口，全部是标准苹果CMS v10 的 /api.php/provide/vod。判断标准有三条：列表接口有数据、带 wd 的搜索有结果、详情能解析出剧集地址。公开采集站会换域名，失效后等应用更新内置源即可。',
    sites: [
      {
        key: 'ffzy',
        name: '非凡资源',
        type: 'cms',
        api: 'https://api.ffzyapi.com/api.php/provide/vod',
        searchable: 1
      },
      {
        key: 'guangsu',
        name: '光速资源',
        type: 'cms',
        api: 'https://api.guangsuapi.com/api.php/provide/vod',
        searchable: 1
      },
      {
        key: 'baidu',
        name: '百度资源',
        type: 'cms',
        api: 'https://api.apibdzy.com/api.php/provide/vod',
        searchable: 1
      },
      {
        key: 'jinying',
        name: '金鹰资源',
        type: 'cms',
        api: 'https://jyzyapi.com/api.php/provide/vod',
        searchable: 1
      },
      {
        key: 'zuid',
        name: '最大资源',
        type: 'cms',
        api: 'https://api.zuidapi.com/api.php/provide/vod',
        searchable: 1
      },
      {
        key: 'hhzy',
        name: '豪华资源',
        type: 'cms',
        api: 'https://hhzyapi.com/api.php/provide/vod',
        searchable: 1
      },
      {
        key: 'zy360',
        name: '360资源',
        type: 'cms',
        api: 'https://360zyzz.com/api.php/provide/vod',
        searchable: 1
      },
      {
        key: 'subocj',
        name: '速播资源',
        type: 'cms',
        api: 'https://subocj.com/api.php/provide/vod',
        searchable: 1
      }
    ],
    // 不再默认挂载公共直播源列表：这些列表里六成以上是死链，会把频道列表撑到
    // 上千条却点开就播不了。直播频道已改为代码里那份逐条体检过的内置频道表
    // （live.ts 的 BUILTIN_LIVE）。用户仍可在「配置源」里自己加 lives 订阅。
    lives: [],
    // 首页内容位。写在这里的行优先于「每个源一条最近更新」的默认行为，
    // 让首启就有几行带分类的内容，而不是五条一模一样的「最近更新」。
    // typeId 用的是苹果CMS v10 的默认分类 id（6=动作片、13=国产剧、42=日本动漫），
    // 这五条都在真实源上逐条验证过 20 条有内容。
    tvboxDesktop: {
      home: {
        sections: [
          { title: '电影 · 最近更新', site: 'hhzy' },
          { title: '电视剧 · 国产剧', site: 'hhzy', typeId: 13 },
          { title: '动漫 · 日本', site: 'guangsu', typeId: 42 },
          { title: '电影 · 动作片', site: 'jinying', typeId: 9 },
          { title: '动漫 · 日韩', site: 'zuid', typeId: 30 }
        ]
      }
    }
  }
}

export const SOURCE_PRESETS: SourcePreset[] = [PUBLIC_CMS]

export function listPresets(): SourcePresetInfo[] {
  return SOURCE_PRESETS.map(({ id, name, desc, siteCount, liveCount }) => ({
    id,
    name,
    desc,
    siteCount,
    liveCount
  }))
}

/** 把预设落成数据目录里的一个本地配置文件，再注册成配置源 */
export async function addPreset(id: string): Promise<ConfigSource> {
  const preset = SOURCE_PRESETS.find((p) => p.id === id)
  if (!preset) throw new Error('没有这个内置订阅')

  const dir = join(app.getPath('userData'), 'presets')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${preset.id}.json`)
  writeFileSync(file, JSON.stringify(preset.config, null, 2), 'utf8')

  const existing = await listSources()
  const already = existing.find((s) => s.url === file)
  if (already) throw new Error('这个内置订阅已经添加过了')
  return addSource({ name: preset.name, url: file, kind: 'file' })
}

/**
 * 首启把内置订阅装好，让打包版「装完即用」。
 *
 * 只在一个配置源都没有的时候执行 —— 用户自己删光了就不该再冒出来。
 * 装上之后立刻同步一次，这样首屏的「影视源」和「电视直播」就有数据，
 * 不用等用户手动点「同步配置」。
 *
 * 只带**订阅源**，不带设置：API Key、外部播放器路径、收藏与观看历史
 * 都属于使用者的个人数据，绝不能跟着安装包发出去。
 *
 * 用一个标志位记住「已经送过了」：用户之后自己把源删光、重启，不会又长回来。
 */
export async function ensureBundledSources(): Promise<boolean> {
  if (SOURCE_PRESETS.length === 0) return false
  if (await readStore<boolean>(BUNDLED_FLAG, false)) return false
  const existing = await listSources()
  if (existing.length) {
    await writeStore(BUNDLED_FLAG, true)
    return false
  }
  try {
    const source = await addPreset(SOURCE_PRESETS[0].id)
    await writeStore(BUNDLED_FLAG, true)
    await syncSource(source.id)
    return true
  } catch (err) {
    // 写不进去就退回首启引导页，用户仍然可以手动添加
    console.error('[presets] 首启写入内置订阅失败：', err)
    return false
  }
}

/**
 * 补齐内置订阅里的直播源。
 *
 * 内置订阅是首启时写进数据目录的：老安装包升级后，里面仍然是旧的一套直播源
 * （例如只有一路国内直连 txt），不会跟着新版本更新。这里在启动时把预设里
 * **缺的**直播源补进去，用户自己加的源保持不动。
 */
export async function refreshBundledLiveSources(): Promise<boolean> {
  const preset = SOURCE_PRESETS[0]
  if (!preset) return false

  const file = join(app.getPath('userData'), 'presets', `${preset.id}.json`)
  const list = await listSources()
  const hit = list.find((s) => s.url === file || s.name === preset.name)
  if (!hit) return false

  const wants = preset.config.lives as Array<Record<string, unknown>>
  const have = Array.isArray(hit.raw?.lives) ? (hit.raw.lives as Array<Record<string, unknown>>) : []
  const haveUrls = new Set(have.map((l) => String(l?.url ?? '').trim()))
  const missing = wants.filter((l) => !haveUrls.has(String(l?.url ?? '').trim()))
  if (!missing.length) return false

  // 先把数据目录里的配置文件补上，否则下次「同步配置」会把旧内容覆盖回来
  try {
    const config = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    const lives = Array.isArray(config.lives) ? (config.lives as Array<Record<string, unknown>>) : []
    const livesUrls = new Set(lives.map((l) => String(l?.url ?? '').trim()))
    config.lives = [...lives, ...missing.filter((m) => !livesUrls.has(String(m?.url ?? '').trim()))]
    writeFileSync(file, JSON.stringify(config, null, 2), 'utf8')
  } catch {
    // 文件读不出来就跳过，内存里的 raw 仍然会补上
  }

  const merged = [...have, ...missing]
  const next = list.map((s) =>
    s.id === hit.id ? { ...s, raw: { ...(s.raw ?? {}), lives: merged }, liveCount: merged.length } : s
  )
  await writeStore('sources', next)
  return true
}

/**
 * 把老安装包里的内置订阅换成当前版本的 PUBLIC_CMS。
 *
 * 内置订阅是首启时写进数据目录的：老安装包升级后文件内容还是旧的一批站点，
 * 有些域名已经失效，首页就会整行整行地 Failed to fetch。这里按版本号
 * 重写 <数据目录>/presets/public-cms.json 并重新同步一次，让旧的死源被换掉。
 * 用户自己添加的订阅不受影响；用户手动删掉了内置订阅也不会再装回来。
 */
export async function refreshBundledPreset(): Promise<boolean> {
  const preset = SOURCE_PRESETS[0]
  if (!preset) return false

  const rev = `${preset.id}@${PRESET_REV}`
  if ((await readStore<string>(PRESET_REV_FLAG, '')) === rev) return false

  const file = join(app.getPath('userData'), 'presets', `${preset.id}.json`)
  const list = await listSources()
  const hit = list.find((s) => s.url === file || s.name === preset.name)
  if (!hit) {
    // 还没装过内置订阅（全新安装）：留给 ensureBundledSources 处理
    await writeStore(PRESET_REV_FLAG, rev)
    return false
  }

  try {
    mkdirSync(join(app.getPath('userData'), 'presets'), { recursive: true })
    writeFileSync(file, JSON.stringify(preset.config, null, 2), 'utf8')
    // 便携版换了目录（或换台机器）后，旧订阅里记的本地文件路径可能已经不存在，顺手改回当前路径
    if (hit.url !== file) await updateSource(hit.id, { url: file })
    await syncSource(hit.id)
    await writeStore(PRESET_REV_FLAG, rev)
    return true
  } catch (err) {
    console.error('[presets] 更新内置订阅失败：', err)
    return false
  }
}

