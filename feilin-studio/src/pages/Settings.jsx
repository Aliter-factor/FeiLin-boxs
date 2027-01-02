import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, errorText } from '../api';
import { Icon, Logo } from '../icons';
import { ACCENTS, DEFAULT_UI, useApp } from '../store';
import { navigate, useRoute } from '../router';
import { cls, formatDate, timeAgo } from '../format';
import { ANIM_SETS, OPEN_ANIM_IDS, IDLE_ANIM_IDS } from '../mascot/rig';
import { FeilinCanvas } from '../components/Feilin';
import { ConfirmButton, Field, Segmented, Spinner, Toggle } from '../components/ui';
import {
  DEFAULT_REPO,
  checkUpdate,
  clearSkipVersion,
  formatBytes,
  getUpdateSource,
  isAutoUpdateCheck,
  isNativeApp,
  setAutoUpdateCheck,
  setUpdateSource,
} from '../updater';
import { cancelUpdateDownload, startUpdateDownload, useUpdateDownload } from '../updateDownload';
import { openLocalVideos } from '../externalOpen';

const TABS = [
  { id: 'appearance', label: '外观与角色', icon: 'palette', hint: '主题色、密度与菲林' },
  { id: 'sources', label: '配置源', icon: 'database', hint: '订阅导入与同步' },
  { id: 'sites', label: '站点开关', icon: 'film', hint: '启用、关闭与测速' },
  { id: 'parse', label: '解析接口', icon: 'plug', hint: '换直链与解析测速' },
  { id: 'player', label: '外部播放器', icon: 'play', hint: '默认应用与 PotPlayer / mpv' },
  { id: 'ai', label: 'AI 剧情助手', icon: 'bot', hint: '密钥与模型配置' },
  { id: 'about', label: '关于与角色', icon: 'info', hint: '版本、目录与菲林档案' },
];

/* ============================================================
 * 外观与角色
 * ============================================================ */
function AppearanceTab() {
  const settings = useApp((s) => s.settings) || {};
  const patchSettings = useApp((s) => s.patchSettings);
  const toast = useApp((s) => s.toast);
  const [previewState, setPreviewState] = useState('open'); // open = 展开状态 / idle = 待机状态
  const animOpen = OPEN_ANIM_IDS.includes(settings.mascotAnimOpen) ? settings.mascotAnimOpen : 'auto';
  const animIdle = IDLE_ANIM_IDS.includes(settings.mascotAnimIdle) ? settings.mascotAnimIdle : 'nap';
  const previewMood = previewState === 'open' && animOpen === 'auto' ? 'run' : 'idle';
  const previewAnim = previewState === 'open' ? animOpen : animIdle;
  const animName = (id) => ANIM_SETS.find((a) => a.id === id)?.name || id;

  const resetUi = async () => {
    await patchSettings({ ...DEFAULT_UI });
    toast('界面偏好已恢复默认', 'success');
  };

  return (
    <div className="settings-panel">
      <section className="set-block">
        <div className="set-block-head">
          <h3>放映室主题色</h3>
          <p>灯丝的颜色决定整间放映室的情绪：选中即生效，并同步写入设置文件。</p>
        </div>
        <div className="accent-grid">
          {ACCENTS.map((a) => {
            const on = settings.accent === a.id;
            return (
              <button
                key={a.id}
                type="button"
                className={cls('accent-card', on && 'is-active')}
                onClick={() => patchSettings({ accent: a.id })}
                style={{ '--swatch': a.hex }}
              >
                <span className="accent-swatch">
                  <i className="accent-beam" />
                  <i className="accent-dot" />
                  <i className="accent-dot is-2" />
                </span>
                <span className="accent-copy">
                  <strong>{a.name}</strong>
                  <em>{a.note}</em>
                  <code>{a.hex}</code>
                </span>
                {on && (
                  <span className="accent-check">
                    <Icon name="check" size={14} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      <section className="set-block">
        <div className="set-block-head">
          <h3>布局密度</h3>
          <p>舒适模式留出更多呼吸感，紧凑模式一屏放下更多海报。</p>
        </div>
        <div className="set-row">
          <Segmented
            ariaLabel="布局密度"
            value={settings.density === 'compact' ? 'compact' : 'comfortable'}
            onChange={(v) => patchSettings({ density: v })}
            options={[
              { value: 'comfortable', label: '舒适', icon: 'grid' },
              { value: 'compact', label: '紧凑', icon: 'list' },
            ]}
          />
        </div>
      </section>

      <section className="set-block">
        <div className="set-block-head">
          <h3>放映员 · 菲林</h3>
          <p>菲林是放映室的原创小猫放映员，会出现在侧栏和播放器进度条上。她共有 6 组、52 帧动作画面，每一帧都由生图模型逐帧绘制，运行时按帧序列播放，不依赖 three.js 等实时 3D 引擎。</p>
        </div>
        <div className="mascot-setter">
          <div className="mascot-preview">
            <FeilinCanvas height={168} mood={previewMood} anim={previewAnim} interactive followPointer />
            <div className="mascot-state-tabs" role="tablist" aria-label="预览菲林的状态">
              <button
                type="button"
                role="tab"
                aria-selected={previewState === 'open'}
                className={cls('fchip', previewState === 'open' && 'is-active')}
                onClick={() => setPreviewState('open')}
              >
                展开状态
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={previewState === 'idle'}
                className={cls('fchip', previewState === 'idle' && 'is-active')}
                onClick={() => setPreviewState('idle')}
              >
                待机状态
              </button>
            </div>
            <p className="mascot-preview-note">
              {previewState === 'open'
                ? `展开：鼠标唤出控制栏，菲林在胶片进度条上「${animName(animOpen)}」`
                : `待机：控制按钮排收起，只留胶片进度条，菲林趴在条上「${animName(animIdle)}」`}
            </p>
          </div>
          <div className="mascot-opts">
            <div className="set-line">
              <div className="set-line-copy">
                <strong>显示角色</strong>
                <span>关闭后侧栏与进度条不再出现菲林，其余功能不受影响。</span>
              </div>
              <Toggle checked={settings.mascotOn !== false} onChange={(v) => patchSettings({ mascotOn: v })} label="显示菲林" />
            </div>
            <div className="set-line">
              <div className="set-line-copy">
                <strong>减少动态效果</strong>
                <span>关闭角色循环动作与界面过渡，只保留必要反馈。</span>
              </div>
              <Toggle checked={Boolean(settings.reduceMotion)} onChange={(v) => patchSettings({ reduceMotion: v })} label="减少动态效果" />
            </div>
            <div className="set-sub">
              <span className="set-sub-title">展开状态动画 <em>鼠标唤出控制栏时</em></span>
              <div className="chip-row">
                {OPEN_ANIM_IDS.map((id) => {
                  const a = ANIM_SETS.find((x) => x.id === id);
                  return (
                    <button
                      key={id}
                      type="button"
                      className={cls('fchip', animOpen === id && 'is-active')}
                      onClick={() => {
                        patchSettings({ mascotAnimOpen: id });
                        setPreviewState('open');
                      }}
                      title={a?.hint}
                    >
                      {a?.name}
                    </button>
                  );
                })}
              </div>
              <p className="set-hint-note">「跟随播放」= 播放中奔跑、暂停时安静呼吸；也可以固定成打拍子、欢呼或东张西望。</p>
            </div>
            <div className="set-sub">
              <span className="set-sub-title">待机状态动画 <em>控制栏收起后</em></span>
              <div className="chip-row">
                {IDLE_ANIM_IDS.map((id) => {
                  const a = ANIM_SETS.find((x) => x.id === id);
                  return (
                    <button
                      key={id}
                      type="button"
                      className={cls('fchip', animIdle === id && 'is-active')}
                      onClick={() => {
                        patchSettings({ mascotAnimIdle: id });
                        setPreviewState('idle');
                      }}
                      title={a?.hint}
                    >
                      {a?.name}
                    </button>
                  );
                })}
              </div>
              <p className="set-hint-note">播放中约 3 秒不动鼠标，胶片条下面的控制按钮排会自动收起，只留同一条胶片进度条，菲林切到这里的待机动作（默认打瞌睡）。播放器里也可以随时临时切换。</p>
            </div>
          </div>
        </div>
      </section>

      <section className="set-block">
        <div className="set-block-head">
          <h3>列表默认视图</h3>
          <p>搜索与分类片库的记忆视图；也可以在对应页面右上角临时切换。</p>
        </div>
        <div className="set-grid-2">
          <div className="set-line">
            <div className="set-line-copy">
              <strong>搜索结果</strong>
            </div>
            <Segmented
              size="sm"
              ariaLabel="搜索结果默认视图"
              value={settings.searchView === 'list' ? 'list' : 'grid'}
              onChange={(v) => patchSettings({ searchView: v })}
              options={[
                { value: 'grid', label: '海报', icon: 'grid' },
                { value: 'list', label: '列表', icon: 'list' },
              ]}
            />
          </div>
          <div className="set-line">
            <div className="set-line-copy">
              <strong>片库浏览</strong>
            </div>
            <Segmented
              size="sm"
              ariaLabel="片库默认视图"
              value={settings.browseView === 'list' ? 'list' : 'grid'}
              onChange={(v) => patchSettings({ browseView: v })}
              options={[
                { value: 'grid', label: '海报', icon: 'grid' },
                { value: 'list', label: '列表', icon: 'list' },
              ]}
            />
          </div>
        </div>
        <div className="set-row">
          <span className="set-label">每源搜索结果上限</span>
          <Segmented
            size="sm"
            ariaLabel="每源搜索结果上限"
            value={Number(settings.searchLimit) || 30}
            onChange={(v) => patchSettings({ searchLimit: v })}
            options={[
              { value: 15, label: '15 条' },
              { value: 30, label: '30 条' },
              { value: 50, label: '50 条' },
            ]}
          />
        </div>
      </section>

      <section className="set-block">
        <div className="set-block-head">
          <h3>跳过片头片尾</h3>
          <p>片头从每集 0 秒起算，片尾从临近结尾倒算。跳过片头只对动漫和电视剧生效，电影不会出现也不会自动跳片头；跳过提示只短暂出现约 4 秒，轻点画面可再次唤出。关闭「自动跳过」后，点提示按钮才会跳；片尾自动跳过仅在有下一集时生效。</p>
        </div>
        <div className="set-line">
          <div className="set-line-copy">
            <strong>跳过片头</strong>
            <span>仅动漫 / 电视剧生效；每集开头超过这个时长就视作片头。</span>
          </div>
          <div className="skip-set-ctrl">
            <label className="skip-sec">
              <input
                key={`intro-${settings.skipIntroSec}`}
                className="input mono"
                type="number"
                min={5}
                max={600}
                step={5}
                defaultValue={Number(settings.skipIntroSec) || 90}
                onBlur={(e) => {
                  const v = Math.max(5, Math.min(600, Math.round(Number(e.target.value) || 90)));
                  e.target.value = String(v);
                  if (v !== Number(settings.skipIntroSec)) patchSettings({ skipIntroSec: v });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
              />
              <em>秒</em>
            </label>
            <Toggle checked={settings.skipIntro !== false} onChange={(v) => patchSettings({ skipIntro: v })} label="跳过片头" />
          </div>
        </div>
        <div className="set-line">
          <div className="set-line-copy">
            <strong>跳过片尾</strong>
            <span>距结尾还剩这个时长时视作片尾。</span>
          </div>
          <div className="skip-set-ctrl">
            <label className="skip-sec">
              <input
                key={`outro-${settings.skipOutroSec}`}
                className="input mono"
                type="number"
                min={5}
                max={600}
                step={5}
                defaultValue={Number(settings.skipOutroSec) || 60}
                onBlur={(e) => {
                  const v = Math.max(5, Math.min(600, Math.round(Number(e.target.value) || 60)));
                  e.target.value = String(v);
                  if (v !== Number(settings.skipOutroSec)) patchSettings({ skipOutroSec: v });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
              />
              <em>秒</em>
            </label>
            <Toggle checked={settings.skipOutro !== false} onChange={(v) => patchSettings({ skipOutro: v })} label="跳过片尾" />
          </div>
        </div>
        <div className="set-line">
          <div className="set-line-copy">
            <strong>自动跳过</strong>
            <span>开启后，动漫 / 电视剧进入片头区间会自动跳到正片，多集剧集进入片尾区间会自动跳到下一集；只想手动点提示按钮就关掉它。</span>
          </div>
          <Toggle checked={settings.skipAuto !== false} onChange={(v) => patchSettings({ skipAuto: v })} label="自动跳过片头片尾" />
        </div>
      </section>

      <div className="set-foot">
        <ConfirmButton onConfirm={resetUi} confirmText="再点一次，恢复默认界面">
          <Icon name="refresh" size={14} /> 恢复默认界面偏好
        </ConfirmButton>
      </div>
    </div>
  );
}

/* ============================================================
 * 配置源
 * ============================================================ */
function SourcesTab() {
  const toast = useApp((s) => s.toast);
  const [list, setList] = useState([]);
  const [presets, setPresets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ name: '', url: '' });
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    try {
      const [src, pre] = await Promise.all([api.sources.list(), api.sources.presets().catch(() => [])]);
      setList(src || []);
      setPresets(pre || []);
    } catch (err) {
      toast('读取配置源失败：' + errorText(err), 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const run = async (tag, fn, okMsg) => {
    setBusy(tag);
    try {
      const res = await fn();
      if (okMsg) toast(typeof okMsg === 'function' ? okMsg(res) : okMsg, 'success');
      await load();
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy('');
    }
  };

  const addUrl = () => {
    const url = form.url.trim();
    if (!url) {
      toast('先填一个订阅地址，或者选择本地配置文件', 'error');
      return;
    }
    const kind = /^https?:\/\//i.test(url) ? 'url' : 'file';
    run('add', async () => {
      await api.sources.add({ name: form.name.trim(), url, kind });
      setForm({ name: '', url: '' });
    }, '配置源已添加并完成首次同步');
  };

  const pickFile = async () => {
    try {
      const file = await api.sources.pickFile();
      if (!file) return;
      await run('pick:' + file, () => api.sources.add({ name: form.name.trim(), url: file, kind: 'file' }), '本地配置已导入');
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };

  if (loading) {
    return (
      <div className="settings-panel">
        <div className="set-loading"><Spinner size={18} /> 正在读取配置源…</div>
      </div>
    );
  }

  return (
    <div className="settings-panel">
      <section className="set-block">
        <div className="set-block-head">
          <h3>已添加的配置源 <em>{list.length}</em></h3>
          <p>每个配置源是一份 TVBox 风格的多仓 JSON，里面包含影视站点与直播频道列表。启用后会参与首页、搜索、分类和直播。</p>
        </div>
        <div className="src-list">
          {list.map((s) => (
            <div key={s.id} className={cls('src-row', !s.enabled && 'is-off')}>
              <div className="src-icon">
                <Icon name={s.kind === 'file' ? 'folder' : 'database'} size={18} />
              </div>
              <div className="src-main">
                <div className="src-title">
                  <strong>{s.name}</strong>
                  <span className="src-tag">{s.kind === 'file' ? '本地文件' : '远程订阅'}</span>
                  {!s.enabled && <span className="src-tag is-warn">已停用</span>}
                </div>
                <div className="src-url" title={s.url}>{s.url}</div>
                <div className="src-meta">
                  <span><Icon name="film" size={12} /> {s.siteCount ?? 0} 个站点</span>
                  <span><Icon name="tv" size={12} /> {s.liveCount ?? 0} 个直播频道</span>
                  <span><Icon name="clock" size={12} /> {s.lastSync ? `${timeAgo(s.lastSync)}同步` : '尚未同步'}</span>
                </div>
              </div>
              <div className="src-actions">
                <Toggle
                  checked={Boolean(s.enabled)}
                  label={`启用 ${s.name}`}
                  onChange={(v) => run('toggle:' + s.id, () => api.sources.update(s.id, { enabled: v }), v ? '已启用，相关缓存已清理' : '已停用')}
                />
                <button
                  type="button"
                  className="btn btn-soft btn-sm"
                  disabled={busy === 'sync:' + s.id}
                  onClick={() => run('sync:' + s.id, () => api.sources.sync(s.id), '同步完成')}
                >
                  {busy === 'sync:' + s.id ? <Spinner size={13} /> : <Icon name="refresh" size={14} />} 同步
                </button>
                <ConfirmButton
                  className="btn btn-danger-ghost btn-sm"
                  confirmText="确认删除"
                  onConfirm={() => run('rm:' + s.id, () => api.sources.remove(s.id), '配置源已删除')}
                >
                  <Icon name="trash" size={14} />
                </ConfirmButton>
              </div>
            </div>
          ))}
          {list.length === 0 && (
            <div className="src-empty">
              还没有任何配置源。可以直接添加下面的内置订阅，或粘贴一份远程订阅地址 / 选择本地 JSON。
            </div>
          )}
        </div>
      </section>

      <section className="set-block">
        <div className="set-block-head">
          <h3>添加配置源</h3>
          <p>支持远程订阅 URL 和本地 JSON 文件。名字留空时会自动从地址推断。</p>
        </div>
        <div className="src-form">
          <input
            className="input"
            placeholder="名称（可选），例如：我的多仓"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
          <input
            className="input"
            placeholder="https://example.com/tvbox.json 或本地文件路径"
            value={form.url}
            onChange={(e) => setForm({ ...form, url: e.target.value })}
            onKeyDown={(e) => e.key === 'Enter' && addUrl()}
          />
          <button type="button" className="btn btn-primary" disabled={busy === 'add'} onClick={addUrl}>
            {busy === 'add' ? <Spinner size={14} /> : <Icon name="plus" size={15} />} 添加
          </button>
          <button type="button" className="btn btn-soft" onClick={pickFile}>
            <Icon name="folder" size={15} /> 选择本地文件…
          </button>
        </div>
      </section>

      {presets.length > 0 && (
        <section className="set-block">
          <div className="set-block-head">
            <h3>内置订阅</h3>
            <p>随应用附带的多仓配置，离线可用；已添加过的订阅会提示重复。</p>
          </div>
          <div className="preset-grid">
            {presets.map((p) => {
              const added = list.some((s) => s.name === p.name);
              return (
                <div key={p.id} className={cls('preset-card', added && 'is-added')}>
                  <div className="preset-head">
                    <strong>{p.name}</strong>
                    {added ? <span className="preset-added"><Icon name="check" size={13} /> 已添加</span> : null}
                  </div>
                  <p>{p.desc || '内置多仓订阅'}</p>
                  <div className="preset-meta">
                    <span>{p.siteCount ?? '?'} 个站点</span>
                    <span>{p.liveCount ?? '?'} 个直播频道</span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-soft btn-sm"
                    disabled={added || busy === 'preset:' + p.id}
                    onClick={() => run('preset:' + p.id, () => api.sources.addPreset(p.id), `已添加「${p.name}」`)}
                  >
                    {busy === 'preset:' + p.id ? <Spinner size={13} /> : <Icon name="plus" size={14} />} {added ? '已在内置列表中' : '一键添加'}
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <p className="set-note">
        <Icon name="info" size={14} /> 配置源只提供站点索引，影片内容来自第三方公开采集接口；失效时可在「站点开关」里停用，或在「解析接口」中调整换链策略。
      </p>
    </div>
  );
}

/* ============================================================
 * 站点开关
 * ============================================================ */
function SitesTab() {
  const toast = useApp((s) => s.toast);
  const [sites, setSites] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('');
  const [onlyEnabled, setOnlyEnabled] = useState(false);
  const [busyKey, setBusyKey] = useState('');
  const [tests, setTests] = useState({});
  const [bulkBusy, setBulkBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.sites.list();
      setSites(res || []);
    } catch (err) {
      toast('读取站点失败：' + errorText(err), 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const kw = filter.trim().toLowerCase();
    return sites.filter((s) => {
      if (onlyEnabled && !s.enabled) return false;
      if (!kw) return true;
      return `${s.name} ${s.key}`.toLowerCase().includes(kw);
    });
  }, [sites, filter, onlyEnabled]);

  const toggle = async (site, enabled) => {
    setSites((prev) => prev.map((s) => (s.key === site.key ? { ...s, enabled } : s)));
    try {
      await api.sites.setEnabled(site.key, enabled);
    } catch (err) {
      setSites((prev) => prev.map((s) => (s.key === site.key ? { ...s, enabled: !enabled } : s)));
      toast('切换失败：' + errorText(err), 'error');
    }
  };

  const test = async (site) => {
    setBusyKey(site.key);
    try {
      const res = await api.sites.test(site.key);
      setTests((t) => ({ ...t, [site.key]: res }));
    } catch (err) {
      setTests((t) => ({ ...t, [site.key]: { ok: false, ms: 0, message: errorText(err) } }));
    } finally {
      setBusyKey('');
    }
  };

  const setAll = async (enabled) => {
    const keys = sites.map((s) => s.key);
    if (!keys.length) return;
    setBulkBusy(true);
    try {
      await api.sites.setAllEnabled(keys, enabled);
      setSites((prev) => prev.map((s) => ({ ...s, enabled })));
      toast(enabled ? '已启用全部站点' : '已停用全部站点', 'success');
    } catch (err) {
      toast('批量操作失败：' + errorText(err), 'error');
    } finally {
      setBulkBusy(false);
    }
  };

  const enabledCount = sites.filter((s) => s.enabled).length;
  const typeLabel = (t) => (t === 3 ? '爬虫 CMS' : t === 4 ? '采集站' : '网页规则');

  if (loading) {
    return (
      <div className="settings-panel">
        <div className="set-loading"><Spinner size={18} /> 正在读取站点列表…</div>
      </div>
    );
  }

  return (
    <div className="settings-panel">
      <section className="set-block">
        <div className="set-block-head">
          <h3>
            影视站点 <em>{enabledCount} / {sites.length} 已启用</em>
          </h3>
          <p>停用后该站点不参与首页推荐、聚合搜索、分类浏览和换源。测速会请求一次该站点的接口。</p>
        </div>
        <div className="sites-toolbar">
          <div className="sites-search">
            <Icon name="search" size={15} />
            <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="按站名或 key 过滤…" aria-label="过滤站点" />
            {filter && (
              <button type="button" className="icon-btn" aria-label="清空过滤" onClick={() => setFilter('')}>
                <Icon name="x" size={13} />
              </button>
            )}
          </div>
          <label className="inline-toggle">
            <Toggle checked={onlyEnabled} onChange={setOnlyEnabled} label="只看已启用" />
            <span>只看已启用</span>
          </label>
          <div className="pc-spacer" />
          <button type="button" className="btn btn-soft btn-sm" disabled={bulkBusy} onClick={() => setAll(true)}>全部启用</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={bulkBusy} onClick={() => setAll(false)}>全部停用</button>
        </div>
        <div className="site-list">
          {filtered.map((s) => {
            const t = tests[s.key];
            return (
              <div key={s.key} className={cls('site-row', !s.enabled && 'is-off')}>
                <div className="site-main">
                  <div className="site-title">
                    <strong>{s.name}</strong>
                    <span className="site-key">{s.key}</span>
                    <span className="src-tag">{typeLabel(s.type)}</span>
                    {!s.searchable && !s.unsupported && <span className="src-tag is-warn">不参与搜索</span>}
                  </div>
                  <div className="site-meta">
                    {s.unsupported ? (
                      <span className="site-unsupported">{s.unsupported}</span>
                    ) : (
                      <span className="site-api" title={s.api}>{s.api}</span>
                    )}
                  </div>
                  {t && (
                    <div className={cls('site-test', t.ok ? 'is-ok' : 'is-fail')}>
                      <Icon name={t.ok ? 'check' : 'x'} size={13} />
                      {t.ok ? `接口正常 · ${t.ms}ms` : `不可用：${t.message || '请求失败'}${t.ms ? `（${t.ms}ms）` : ''}`}
                    </div>
                  )}
                </div>
                <div className="site-actions">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={busyKey === s.key || Boolean(s.unsupported)}
                    onClick={() => test(s)}
                    title="请求站点接口测速"
                  >
                    {busyKey === s.key ? <Spinner size={13} /> : <Icon name="bolt" size={14} />} 测速
                  </button>
                  <Toggle checked={Boolean(s.enabled)} disabled={Boolean(s.unsupported)} onChange={(v) => toggle(s, v)} label={`启用 ${s.name}`} />
                </div>
              </div>
            );
          })}
          {filtered.length === 0 && <div className="src-empty">没有匹配的站点。</div>}
        </div>
      </section>
    </div>
  );
}

/* ============================================================
 * 解析接口
 * ============================================================ */
function ParseTab() {
  const toast = useApp((s) => s.toast);
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [testing, setTesting] = useState('');
  const [tests, setTests] = useState({});
  const [form, setForm] = useState({ name: '', url: '', flags: '' });
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.parse.list();
      setList(res || []);
    } catch (err) {
      toast('读取解析接口失败：' + errorText(err), 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const test = async (p) => {
    setTesting(p.url);
    try {
      const res = await api.parse.test(p.url, '');
      setTests((t) => ({ ...t, [p.url]: res }));
      toast(res.ok ? `${p.name} 解析成功（${res.ms}ms）` : `${p.name} 解析失败：${res.error || '未知错误'}`, res.ok ? 'success' : 'error');
      load();
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setTesting('');
    }
  };

  const add = async () => {
    if (!form.url.trim()) {
      toast('请填写解析接口地址', 'error');
      return;
    }
    setAdding(true);
    try {
      const flags = form.flags.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean);
      await api.parse.add({ name: form.name.trim(), url: form.url.trim(), flags });
      setForm({ name: '', url: '', flags: '' });
      toast('解析接口已添加', 'success');
      await load();
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setAdding(false);
    }
  };

  const remove = async (p) => {
    try {
      await api.parse.remove(p.url);
      toast('解析接口已删除', 'success');
      await load();
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };

  const resetStats = async () => {
    try {
      const res = await api.parse.resetStats();
      setList(res || []);
      setTests({});
      toast('解析统计已清空', 'success');
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };

  if (loading) {
    return (
      <div className="settings-panel">
        <div className="set-loading"><Spinner size={18} /> 正在读取解析接口…</div>
      </div>
    );
  }

  return (
    <div className="settings-panel">
      <section className="set-block">
        <div className="set-block-head">
          <h3>解析接口 <em>{list.length} 条</em></h3>
          <p>播放时先尝试把网页地址直连或交给解析接口换成可直接播放的直链；系统会按成功率与速度自动挑选，失败会自动轮换下一条。</p>
        </div>
        <div className="parse-list">
          {list.map((p) => {
            const stat = p.stat || {};
            const total = (stat.ok || 0) + (stat.fail || 0);
            const rate = total ? Math.round(((stat.ok || 0) / total) * 100) : null;
            const t = tests[p.url];
            const flags = p.flags || p.ext?.flag || [];
            return (
              <div key={p.url} className="parse-row">
                <div className="parse-main">
                  <div className="parse-title">
                    <strong>{p.name}</strong>
                    <span className="src-tag">{p.type === 1 ? 'JSON 解析' : p.type === 2 ? 'JSON 扩展' : `类型 ${p.type}`}</span>
                    <span className={cls('src-tag', p.origin === 'custom' ? 'is-custom' : 'is-builtin')}>{p.origin === 'custom' ? '自定义' : '配置内置'}</span>
                    {flags.map((f) => (
                      <span key={f} className="parse-flag">{f}</span>
                    ))}
                  </div>
                  <div className="parse-url" title={p.url}>{p.url}</div>
                  <div className="parse-stats">
                    <span>成功 <b>{stat.ok || 0}</b></span>
                    <span>失败 <b>{stat.fail || 0}</b></span>
                    <span>成功率 <b>{rate == null ? '—' : `${rate}%`}</b></span>
                    <span>最近耗时 <b>{stat.lastMs ? `${stat.lastMs}ms` : '—'}</b></span>
                    <span>最近成功 <b>{stat.lastOk ? timeAgo(stat.lastOk) : '—'}</b></span>
                  </div>
                  {t && (
                    <div className={cls('site-test', t.ok ? 'is-ok' : 'is-fail')}>
                      <Icon name={t.ok ? 'check' : 'x'} size={13} />
                      {t.ok ? `测试通过 · ${t.ms}ms · ${String(t.url || '').slice(0, 72)}` : `测试失败：${t.error || '未知错误'}`}
                    </div>
                  )}
                </div>
                <div className="site-actions">
                  <button type="button" className="btn btn-soft btn-sm" disabled={testing === p.url} onClick={() => test(p)}>
                    {testing === p.url ? <Spinner size={13} /> : <Icon name="bolt" size={14} />} 测试
                  </button>
                  {p.origin === 'custom' && (
                    <ConfirmButton className="btn btn-danger-ghost btn-sm" confirmText="确认删除" onConfirm={() => remove(p)}>
                      <Icon name="trash" size={14} />
                    </ConfirmButton>
                  )}
                </div>
              </div>
            );
          })}
          {list.length === 0 && (
            <div className="src-empty">
              当前没有解析接口。多数公开采集站的地址可以直接播放；遇到网页型地址时，可以在这里添加一个 JSON 解析接口。
            </div>
          )}
        </div>
        <div className="set-row parse-reset-row">
          <span className="set-hint-note">统计只保存在本机，用来决定换链顺序。</span>
          <ConfirmButton className="btn btn-ghost btn-sm" confirmText="再点一次，清空统计" onConfirm={resetStats}>
            <Icon name="refresh" size={14} /> 清空解析统计
          </ConfirmButton>
        </div>
      </section>

      <section className="set-block">
        <div className="set-block-head">
          <h3>添加解析接口</h3>
          <p>接口地址通常形如 <code>https://xxx.com/?url=</code>，系统会自动在末尾拼接待解析的网页地址。</p>
        </div>
        <div className="src-form parse-form">
          <input className="input" placeholder="名称（可选）" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input
            className="input"
            placeholder="https://example.com/?url="
            value={form.url}
            onChange={(e) => setForm({ ...form, url: e.target.value })}
            onKeyDown={(e) => e.key === 'Enter' && add()}
          />
          <input className="input" placeholder="适用标记，逗号分隔（可选）" value={form.flags} onChange={(e) => setForm({ ...form, flags: e.target.value })} />
          <button type="button" className="btn btn-primary" disabled={adding} onClick={add}>
            {adding ? <Spinner size={14} /> : <Icon name="plus" size={15} />} 添加
          </button>
        </div>
      </section>
    </div>
  );
}

/* ============================================================
 * 外部播放器
 * ============================================================ */
const PLAYER_KEYS = [
  ['PotPlayer', 'PotPlayer'],
  ['mpv', 'mpv'],
  ['VLC', 'VLC'],
  ['MPC-HC', 'MPC-HC'],
];

/** 桌面端：把本应用登记到 Windows「打开方式 / 默认应用」列表，并展示当前状态 */
function SystemPlayerSection() {
  const ex = typeof window !== 'undefined' ? window.api?.external : null;
  const toast = useApp((s) => s.toast);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!ex?.status) return;
    try {
      setStatus(await ex.status());
    } catch {
      /* ignore */
    }
  }, [ex]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (!ex) return null;

  const apply = async () => {
    setBusy(true);
    try {
      const st = await ex.applyDefault();
      setStatus(st);
      toast(st?.registered ? '已重新登记到系统默认应用列表' : '登记未完成，请稍后重试', st?.registered ? 'success' : 'error');
    } catch (err) {
      toast('登记失败：' + errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const openSettings = async () => {
    try {
      await ex.openDefaultSettings();
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };

  const pick = async () => {
    try {
      const list = await ex.pick();
      if (list?.length) openLocalVideos(list, toast);
    } catch (err) {
      toast('打开本地视频失败：' + errorText(err), 'error');
    }
  };

  const supported = Boolean(status?.supported ?? ex.supported);
  const exts = status?.exts || [];
  const defaults = status?.defaultExts || [];
  const allDefault = exts.length > 0 && defaults.length >= exts.length;

  return (
    <section className="set-block sys-player-block">
      <div className="set-block-head">
        <h3>系统默认视频播放器</h3>
        <p>
          把菲林放映室登记到 Windows 的「打开方式」和「默认应用」列表。之后双击视频文件、或右键「打开方式 → 菲林放映室」，
          就会直接用内置播放器放映；也可以把视频文件拖进窗口播放。
        </p>
      </div>
      <div className="set-row sys-player-status">
        <span className={cls('sys-badge', status?.registered && 'is-ok')}>
          <Icon name={status?.registered ? 'check' : 'info'} size={14} />
          {status == null ? '正在检查登记状态…' : status.registered ? '已登记到系统' : supported ? '尚未登记' : '当前系统不支持自动登记'}
        </span>
        {supported && (
          <span className="set-hint-note">
            当前默认：{defaults.length ? defaults.map((e) => e.toUpperCase()).join(' / ') : '暂未设为默认'}
          </span>
        )}
      </div>
      {supported && (
        <>
          <div className="set-row sys-player-actions">
            <button type="button" className="btn btn-soft" onClick={apply} disabled={busy}>
              {busy ? <Spinner size={14} /> : <Icon name="refresh" size={15} />} 重新登记文件关联
            </button>
            <button type="button" className="btn btn-primary" onClick={openSettings}>
              <Icon name="external" size={15} /> 打开系统「默认应用」设置
            </button>
            <button type="button" className="btn btn-ghost" onClick={pick}>
              <Icon name="folder" size={15} /> 打开本地视频…
            </button>
          </div>
          <p className="set-hint-note sys-player-note">
            登记格式：{exts.map((e) => e.toUpperCase()).join(' · ') || '—'}。
            {allDefault
              ? '当前已经是这些格式的默认播放器。'
              : 'Windows 不允许应用静默修改默认程序：请在系统设置里把「菲林放映室」设为默认，或在视频文件上右键 → 打开方式 → 菲林放映室 → 始终使用。'}
          </p>
        </>
      )}
    </section>
  );
}

function PlayerTab() {
  const settings = useApp((s) => s.settings) || {};
  const patchSettings = useApp((s) => s.patchSettings);
  const toast = useApp((s) => s.toast);
  const ext = settings.externalPlayer || {};

  const [form, setForm] = useState({
    command: ext.command || '',
    args: (ext.args || ['{url}']).join(' '),
    prefer: ext.prefer || ['PotPlayer', 'mpv', 'VLC'],
    concurrency: Number(settings.concurrency) || 8,
    timeout: Number(settings.timeout) || 20,
    filterCommentary: settings.filterCommentary !== false,
  });
  const [found, setFound] = useState(null);
  const [detecting, setDetecting] = useState(false);
  const [saving, setSaving] = useState(false);

  const detect = async () => {
    setDetecting(true);
    try {
      const res = await api.player.detect();
      setFound(res || []);
    } catch (err) {
      toast('检测播放器失败：' + errorText(err), 'error');
    } finally {
      setDetecting(false);
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      const args = form.args.split(/\s+/).map((s) => s.trim()).filter(Boolean);
      await patchSettings({
        externalPlayer: {
          ...ext,
          command: form.command.trim(),
          args: args.length ? args : ['{url}'],
          prefer: form.prefer,
        },
        concurrency: Math.max(1, Math.min(16, Number(form.concurrency) || 8)),
        timeout: Math.max(4, Math.min(120, Number(form.timeout) || 20)),
        filterCommentary: Boolean(form.filterCommentary),
      });
      toast('播放器设置已保存', 'success');
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const togglePrefer = (name) => {
    setFound(null);
    setForm((f) => {
      const has = f.prefer.includes(name);
      const next = has ? f.prefer.filter((p) => p !== name) : [...f.prefer, name];
      return { ...f, prefer: next };
    });
  };

  return (
    <div className="settings-panel">
      <SystemPlayerSection />
      <section className="set-block">
        <div className="set-block-head">
          <h3>自动检测到的播放器</h3>
          <p>扫描常见安装路径与 PATH，找到的播放器可用于「用外部播放器打开」。</p>
        </div>
        <div className="set-row">
          <button type="button" className="btn btn-soft" onClick={detect} disabled={detecting}>
            {detecting ? <Spinner size={14} /> : <Icon name="search" size={15} />} {detecting ? '正在扫描…' : '扫描本机播放器'}
          </button>
          {found && <span className="set-hint-note">找到 {found.length} 个播放器</span>}
        </div>
        {found && (
          <div className="found-list">
            {found.map((f) => (
              <div key={f.path} className="found-row">
                <Icon name="play" size={14} />
                <strong>{f.name}</strong>
                <code>{f.path}</code>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setForm((p) => ({ ...p, command: f.path }));
                    toast('已填入命令路径，记得点保存', 'info');
                  }}
                >
                  填入
                </button>
              </div>
            ))}
            {found.length === 0 && <div className="src-empty">没有扫描到常见播放器，可以手动填写可执行文件路径。</div>}
          </div>
        )}
        <div className="prefer-row">
          <span className="set-label">优先顺序</span>
          <div className="chip-row">
            {PLAYER_KEYS.map(([name, label]) => {
              const idx = form.prefer.indexOf(name);
              return (
                <button key={name} type="button" className={cls('fchip', idx >= 0 && 'is-active')} onClick={() => togglePrefer(name)}>
                  {idx >= 0 ? `${idx + 1}. ` : ''}{label}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <section className="set-block">
        <div className="set-block-head">
          <h3>调用方式</h3>
          <p>命令留空时按上面的优先顺序自动查找。参数中用 <code>{'{url}'}</code> 表示播放地址，<code>{'{title}'}</code> 表示片名。</p>
        </div>
        <div className="set-form-grid">
          <Field label="播放器命令或完整路径" hint="例如 C:\Program Files\DAUM\PotPlayer\PotPlayerMini64.exe">
            <input className="input" value={form.command} onChange={(e) => setForm({ ...form, command: e.target.value })} placeholder="留空则自动查找" />
          </Field>
          <Field label="启动参数（空格分隔）" hint="默认 {url}">
            <input className="input mono" value={form.args} onChange={(e) => setForm({ ...form, args: e.target.value })} placeholder="{url}" />
          </Field>
        </div>
      </section>

      <section className="set-block">
        <div className="set-block-head">
          <h3>搜索与播放行为</h3>
          <p>并发数与超时时间会影响首页、搜索、分类等所有网络请求。</p>
        </div>
        <div className="set-grid-2">
          <Field label="并发请求数" hint="推荐 6–12，太高可能被采集站限流">
            <input
              className="input mono"
              type="number"
              min={1}
              max={16}
              value={form.concurrency}
              onChange={(e) => setForm({ ...form, concurrency: e.target.value })}
            />
          </Field>
          <Field label="单次请求超时（秒）" hint="推荐 15–25">
            <input
              className="input mono"
              type="number"
              min={4}
              max={120}
              value={form.timeout}
              onChange={(e) => setForm({ ...form, timeout: e.target.value })}
            />
          </Field>
        </div>
        <div className="set-line">
          <div className="set-line-copy">
            <strong>过滤解说 / 二创切片</strong>
            <span>采集站里「XX解说」「一口气看完」这类短片常与正片同名同封面，开启后搜索结果会过滤掉它们。</span>
          </div>
          <Toggle checked={form.filterCommentary} onChange={(v) => setForm({ ...form, filterCommentary: v })} label="过滤解说切片" />
        </div>
      </section>

      <div className="set-foot">
        <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>
          {saving ? <Spinner size={14} /> : <Icon name="check" size={15} />} 保存播放器与请求设置
        </button>
      </div>
    </div>
  );
}

/* ============================================================
 * AI 剧情助手
 * ============================================================ */
function AiTab() {
  const settings = useApp((s) => s.settings) || {};
  const patchSettings = useApp((s) => s.patchSettings);
  const toast = useApp((s) => s.toast);
  const ai = settings.ai || {};
  const [form, setForm] = useState({ apiKey: ai.apiKey || '', model: ai.model || 'deepseek-flash', baseUrl: ai.baseUrl || '' });
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      await patchSettings({ ai: { ...ai, apiKey: form.apiKey.trim(), model: form.model.trim() || 'deepseek-flash', baseUrl: form.baseUrl.trim() } });
      toast('AI 设置已保存', 'success');
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="settings-panel">
      <section className="set-block">
        <div className="set-block-head">
          <h3>AI 剧情助手</h3>
          <p>播放页右侧的「AI 剧情」面板会用这里配置的模型来总结本集梗概，或者从播放器画面里抽帧后「看一遍」再总结剧情。</p>
        </div>
        <div className="set-form-grid">
          <Field label="API Key" hint="只保存在本机设置文件里，不会上传到别处；留空时 AI 功能不可用">
            <div className="input-with-btn">
              <input
                className="input mono"
                type={showKey ? 'text' : 'password'}
                value={form.apiKey}
                onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
                placeholder="sk-..."
                autoComplete="off"
              />
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowKey((v) => !v)}>
                <Icon name="eye" size={15} /> {showKey ? '隐藏' : '显示'}
              </button>
            </div>
          </Field>
          <Field label="模型名称" hint="默认 deepseek-flash，也可填任意兼容 OpenAI Chat Completions 的模型名">
            <input className="input mono" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} placeholder="deepseek-flash" />
          </Field>
          <Field label="自定义接口地址（可选）" hint="留空使用默认服务；填写时需是兼容 /v1/chat/completions 的 base URL">
            <input className="input mono" value={form.baseUrl} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} placeholder="https://api.deepseek.com" />
          </Field>
        </div>
        <div className="set-row">
          <span className="set-hint-note">
            <Icon name="info" size={14} /> 「结合画面总结」会把播放器当前视频的画面抽成若干张小图随请求发送，会更慢一些，且需要接口支持多模态图片输入。
          </span>
        </div>
      </section>
      <div className="set-foot">
        <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>
          {saving ? <Spinner size={14} /> : <Icon name="check" size={15} />} 保存 AI 设置
        </button>
      </div>
    </div>
  );
}

/* ============================================================
 * 关于与角色
 * ============================================================ */
function AboutTab() {
  const info = useApp((s) => s.info);
  const toast = useApp((s) => s.toast);
  const [copied, setCopied] = useState(false);
  const diagApi = typeof window !== 'undefined' ? window.api?.diagnostics : null;
  const [diag, setDiag] = useState(null);
  const [crash, setCrash] = useState('');
  const [diagLoading, setDiagLoading] = useState(false);
  const [showLog, setShowLog] = useState(false);

  // 应用内更新
  const currentVersion = info?.version || (typeof window !== 'undefined' && window.__FEILIN_APP_VERSION__) || '1.2.37';
  const [updSource, setUpdSource] = useState(() => getUpdateSource());
  const [updAuto, setUpdAuto] = useState(() => isAutoUpdateCheck());
  const [updChecking, setUpdChecking] = useState(false);
  const [updInfo, setUpdInfo] = useState(null);
  const [updErr, setUpdErr] = useState('');
  const dl = useUpdateDownload();
  const dlActive = ['pending', 'downloading', 'paused'].includes(dl.state);
  const dlPct = Math.round((dl.progress || 0) * 100);

  // 网络双栈诊断
  const [net, setNet] = useState(() => (typeof window !== 'undefined' ? window.__FEILIN_NET__ || null : null));
  const [netBusy, setNetBusy] = useState(false);
  useEffect(() => {
    const onNet = (e) => setNet((e && e.detail) || (typeof window !== 'undefined' ? window.__FEILIN_NET__ : null));
    window.addEventListener('feilin:net', onNet);
    return () => window.removeEventListener('feilin:net', onNet);
  }, []);

  const runUpdateCheck = async () => {
    setUpdChecking(true);
    setUpdErr('');
    try {
      const res = await checkUpdate(currentVersion, { force: true });
      if (res.ok) {
        setUpdInfo(res);
        if (!res.hasUpdate) toast('当前已是最新版本', 'success');
      } else {
        setUpdInfo(null);
        setUpdErr(res.error || '检查更新失败');
      }
    } catch (e) {
      setUpdErr((e && e.message) || '检查更新失败');
    } finally {
      setUpdChecking(false);
    }
  };

  const startInstall = async () => {
    if (!updInfo) return;
    if (!isNativeApp()) {
      const url = updInfo.htmlUrl || updInfo.apkUrl || `https://github.com/${DEFAULT_REPO}/releases`;
      try {
        await (window.api?.openExternal ? window.api.openExternal(url) : window.open(url, '_blank'));
      } catch {
        /* ignore */
      }
      return;
    }
    if (!updInfo.apkUrl) {
      toast(updInfo.htmlUrl ? '该版本暂未提供 APK，正在打开发布页' : '该版本暂未提供安装包', 'info');
      if (updInfo.htmlUrl) {
        try {
          await window.api?.openExternal?.(updInfo.htmlUrl);
        } catch {
          /* ignore */
        }
      }
      return;
    }
    try {
      await startUpdateDownload(updInfo);
    } catch (e) {
      toast((e && e.message) || '启动下载失败', 'error');
    }
  };

  const cancelInstall = async () => {
    try {
      await cancelUpdateDownload();
      toast('已取消更新下载', 'info');
    } catch (e) {
      toast((e && e.message) || '取消下载失败', 'error');
    }
  };

  const saveUpdateSource = () => {
    setUpdateSource(updSource);
    setUpdInfo(null);
    setUpdErr('');
    toast('更新源已保存', 'success');
  };

  const toggleAutoUpdate = (v) => {
    setUpdAuto(v);
    setAutoUpdateCheck(v);
    if (v) clearSkipVersion();
  };

  const refreshNet = async () => {
    setNetBusy(true);
    try {
      const res = await (window.api?.network?.refresh ? window.api.network.refresh() : window.api?.network?.getInfo?.());
      if (res) setNet(res);
    } catch {
      /* ignore */
    } finally {
      setNetBusy(false);
    }
  };

  const togglePreferIpv4 = async () => {
    const next = !(net && net.preferIpv4);
    setNetBusy(true);
    try {
      const res = await window.api?.network?.setPreferIpv4?.(next);
      const info2 = res && res.preferIpv4 !== undefined ? res : await window.api?.network?.getInfo?.();
      if (info2) setNet(info2);
      toast(next ? '已设为优先 IPv4，重启应用后生效' : '已设为自动双栈优选，重启应用后生效', 'success');
    } catch {
      toast('设置失败', 'error');
    } finally {
      setNetBusy(false);
    }
  };

  const loadDiag = useCallback(async () => {
    if (!diagApi) return;
    setDiagLoading(true);
    try {
      const p = await diagApi.getProfile();
      const log = await diagApi.readCrashLog();
      setDiag(p || null);
      setCrash((log && log.log) || '');
      try {
        const n = await window.api?.network?.getInfo?.();
        if (n) setNet(n);
      } catch {
        /* ignore */
      }
    } catch {
      /* ignore */
    } finally {
      setDiagLoading(false);
    }
  }, [diagApi]);

  useEffect(() => {
    if (diagApi) void loadDiag();
  }, [diagApi, loadDiag]);

  const clearLog = async () => {
    try {
      await diagApi?.clearCrashLog();
      setCrash('');
      toast('崩溃日志已清除', 'success');
    } catch {
      toast('清除失败', 'error');
    }
  };

  const copyDir = async () => {
    try {
      await navigator.clipboard.writeText(info?.userData || '');
      setCopied(true);
      toast('数据目录路径已复制', 'success');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast('复制失败', 'error');
    }
  };

  return (
    <div className="settings-panel">
      <section className="about-hero">
        <div className="about-hero-art">
          <img src="./assets/img/feilin-scene.jpg" alt="菲林沿着胶片小跑" draggable={false} />
        </div>
        <div className="about-hero-copy">
          <div className="about-brand">
            <Logo size={40} />
            <div>
              <h2>菲林放映室</h2>
              <span>FEILIN PICTURE HOUSE</span>
            </div>
          </div>
          <p>
            把源码、分类、搜索、直播、收藏和历史都搬进一间深夜放映室：聚合多个公开采集站，自动合并跨源同名影片，播放前自动把网页地址换成直链，播放中由放映员菲林守在胶片进度条上陪你一起看。
          </p>
        </div>
      </section>

      <section className="set-block">
        <div className="set-block-head">
          <h3>放映员档案 · 菲林 Feilin</h3>
          <p>菲林是本应用完全原创的 IP 角色：形象、动作分镜与全部素材均在本项目中独立设计制作，不取材于任何现有动漫、游戏或品牌角色。</p>
        </div>
        <div className="ip-profile">
          <div className="ip-art">
            <img src="./assets/img/feilin-hero.png" alt="菲林立绘" draggable={false} />
          </div>
          <div className="ip-facts">
            <dl>
              <div><dt>名字</dt><dd>菲林（Feilin）</dd></div>
              <div><dt>身份</dt><dd>菲林放映室的驻场放映员</dd></div>
              <div><dt>造型</dt><dd>奶油白小猫精灵：番茄红斜贝雷帽（爪印徽章）、胶片卷盘猫耳、红围巾、肚皮上的琥珀色播放三角、琥珀胶片带尾巴</dd></div>
              <div><dt>性格</dt><dd>话不多，爱打盹；控制栏展开时跟着胶片进度条一路小跑，控制栏收起后趴在同一条胶片条上打瞌睡，看完一集会跳起来撒彩带</dd></div>
              <div><dt>动画</dt><dd>6 组共 52 帧逐帧插画（待机 8 / 奔跑 12 / 打拍子 8 / 打瞌睡 8 / 欢呼 8 / 东张西望 8），每一帧均由生图模型绘制，按 1.5–5.5 fps 的舒缓节奏播放；分为「展开状态」与「待机状态」两套动画组，可在「外观与角色」里分别设置</dd></div>
            </dl>
            <div className="ip-tags">
              <span>原创角色</span>
              <span>无第三方版权素材</span>
              <span>生图逐帧动画 · 52 帧</span>
              <span>展开 / 待机双状态</span>
            </div>
          </div>
        </div>
      </section>

      <section className="set-block update-block">
        <div className="set-block-head">
          <h3>应用更新</h3>
          <p>
            默认读取公开 GitHub Releases（仓库 <code>{DEFAULT_REPO}</code>），免费零后端：把新 APK 传到 Release 资产里，App 启动会自动提示更新；也可以填自定义 JSON 清单地址（包含 <code>version</code>、<code>apkUrl</code>、可选 <code>notes</code> / <code>fallbackUrl</code>）。
          </p>
        </div>
        <dl className="info-list about-info">
          <div><dt>当前版本</dt><dd>v{currentVersion}</dd></div>
          <div><dt>运行平台</dt><dd>{isNativeApp() ? 'Android（应用内下载安装）' : '桌面端（打开发布页下载）'}</dd></div>
        </dl>
        <div className="update-source-row">
          <Field label="更新源（GitHub 仓库 owner/repo 或清单 URL）">
            <input
              className="input"
              value={updSource}
              onChange={(e) => setUpdSource(e.target.value)}
              placeholder={DEFAULT_REPO}
              spellCheck={false}
            />
          </Field>
          <div className="set-row update-row">
            <button type="button" className="btn btn-soft btn-sm" onClick={saveUpdateSource}>
              <Icon name="check" size={14} /> 保存更新源
            </button>
            <label className="update-auto-toggle">
              <Toggle checked={updAuto} onChange={toggleAutoUpdate} />
              <span>启动时自动检查更新</span>
            </label>
          </div>
        </div>
        <div className="set-row">
          <button type="button" className="btn btn-primary btn-sm" onClick={runUpdateCheck} disabled={updChecking}>
            <Icon name="refresh" size={14} className={updChecking ? 'spin' : ''} /> {updChecking ? '检查中…' : '检查更新'}
          </button>
          {updInfo && updInfo.hasUpdate && (
            <button type="button" className="btn btn-soft btn-sm" onClick={startInstall} disabled={dlActive}>
              <Icon name="download" size={14} />{' '}
              {dlActive
                ? `下载中 ${dlPct}%`
                : dl.state === 'done' && dl.version === updInfo.latestVersion
                  ? `重新安装 v${updInfo.latestVersion}`
                  : isNativeApp()
                    ? `下载并安装 v${updInfo.latestVersion}`
                    : `打开发布页看 v${updInfo.latestVersion}`}
            </button>
          )}
          {dlActive && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={cancelInstall}>
              取消下载
            </button>
          )}
        </div>
        {updErr && <p className="update-status is-error">检查失败：{updErr}。可换成自定义清单地址或稍后重试。</p>}
        {updInfo && !updInfo.hasUpdate && (
          <p className="update-status is-ok">已是最新版本（v{updInfo.latestVersion}）</p>
        )}
        {updInfo && updInfo.hasUpdate && (
          <div className="update-result">
            <div className="update-result-head">
              <strong>发现新版本 v{updInfo.latestVersion}</strong>
              <span>
                {updInfo.hasApk ? `APK${updInfo.size ? ' · ' + formatBytes(updInfo.size) : ''}` : '暂未上传 APK'}
                {updInfo.fromCache ? ' · 缓存结果' : ''}
              </span>
            </div>
            {updInfo.notes && <pre className="update-notes">{updInfo.notes.slice(0, 1200)}</pre>}
          </div>
        )}
        {dl.state !== 'idle' && (
          <div className="update-result">
            <div className="update-result-head">
              <strong>{dl.state === 'done' ? '更新包已下载' : dl.state === 'failed' ? '更新下载失败' : `正在下载更新 v${dl.version || ''}`}</strong>
              <span>{dl.state === 'failed' ? dl.error || '请重试' : dl.state === 'done' ? '可重新调起安装' : `${dlPct}%`}</span>
            </div>
            {dl.state !== 'failed' && (
              <div className="update-progress">
                <div className="update-progress-bar">
                  <i style={{ width: `${dl.state === 'done' ? 100 : dlPct}%` }} />
                </div>
                <span>
                  {dl.state === 'done'
                    ? '下载完成，正在安装…'
                    : `下载中 ${dlPct}%${dl.total > 0 ? ` · ${formatBytes(dl.bytes || 0)} / ${formatBytes(dl.total)}` : ''}${dl.speed > 0 ? ` · ${(dl.speed / 1048576).toFixed(1)} MB/s` : ''}`}
                </span>
              </div>
            )}
          </div>
        )}
      </section>

      <section className="set-block">
        <div className="set-block-head">
          <h3>运行环境</h3>
        </div>
        <dl className="info-list about-info">
          <div><dt>应用版本</dt><dd>{info?.version || '0.1.0'}</dd></div>
          <div><dt>Electron</dt><dd className="mono">{info?.electron || '—'}</dd></div>
          <div><dt>Chromium</dt><dd className="mono">{info?.chrome || '—'}</dd></div>
          <div><dt>Node.js</dt><dd className="mono">{info?.node || '—'}</dd></div>
          <div><dt>平台</dt><dd className="mono">{info?.platform || '—'}</dd></div>
          <div className="info-url">
            <dt>数据目录</dt>
            <dd title={info?.userData}>{info?.userData || '—'}</dd>
          </div>
        </dl>
        <div className="set-row">
          <button type="button" className="btn btn-soft btn-sm" onClick={copyDir}>
            <Icon name={copied ? 'check' : 'link'} size={14} /> {copied ? '已复制' : '复制数据目录'}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('/')}>
            <Icon name="home" size={14} /> 回到放映厅
          </button>
        </div>
      </section>

      {diagApi && (
        <section className="set-block">
          <div className="set-block-head">
            <h3>运行诊断 · 设备分级与崩溃日志</h3>
            <p>低配设备会自动切换轻量模式（静态角色、单连接预取、关闭毛玻璃）；出现闪退时可在这里查看上次崩溃 / 渲染进程重启记录。</p>
          </div>
          <dl className="info-list about-info">
            <div>
              <dt>性能档位</dt>
              <dd>
                {diagLoading && !diag
                  ? '检测中…'
                  : diag?.tier === 'low'
                    ? '低配 · 轻量模式'
                    : diag?.tier === 'mid'
                      ? '中配 · 降载模式'
                      : '高配 · 完整模式'}
              </dd>
            </div>
            <div><dt>设备</dt><dd className="mono">{diag?.model || '—'}</dd></div>
            <div>
              <dt>内存 / 核心</dt>
              <dd className="mono">
                {diag ? `${Math.round((diag.totalMemoryMb || 0) / 102.4) / 10}GB · ${diag.cores || '—'} 核` : '—'}
              </dd>
            </div>
            <div>
              <dt>系统 / WebView</dt>
              <dd className="mono">
                {diag ? `Android API ${diag.sdkInt || '—'} · Chrome ${diag.webViewMajor || '—'}` : '—'}
              </dd>
            </div>
            <div><dt>安全模式</dt><dd>{diag?.safeMode ? '已开启（上次渲染进程异常退出）' : '未开启'}</dd></div>
            {net && (
              <>
                <div>
                  <dt>IPv4 / IPv6</dt>
                  <dd className="mono">
                    {net.ipv4 ? `IPv4 ${net.ipv4Ms || 0}ms` : 'IPv4 不可用'} · {net.ipv6 ? `IPv6 ${net.ipv6Ms || 0}ms` : 'IPv6 不可用'}
                  </dd>
                </div>
                <div>
                  <dt>网络优先</dt>
                  <dd>{net.preferIpv4 ? '优先 IPv4（兼容旧路由/运营商）' : '自动双栈优选'}</dd>
                </div>
              </>
            )}
          </dl>
          <div className="set-row">
            <button type="button" className="btn btn-soft btn-sm" onClick={loadDiag} disabled={diagLoading}>
              <Icon name="refresh" size={14} className={diagLoading ? 'spin' : ''} /> 刷新诊断
            </button>
            {typeof window !== 'undefined' && window.api?.network?.setPreferIpv4 && (
              <button type="button" className="btn btn-soft btn-sm" onClick={togglePreferIpv4} disabled={netBusy}>
                <Icon name="globe" size={14} /> {net && net.preferIpv4 ? '改回自动双栈' : '设为优先 IPv4'}
              </button>
            )}
            {typeof window !== 'undefined' && window.api?.network?.refresh && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={refreshNet} disabled={netBusy}>
                <Icon name="wifi" size={14} /> 重新探测网络
              </button>
            )}
            {crash && (
              <button type="button" className="btn btn-soft btn-sm" onClick={() => setShowLog((v) => !v)}>
                <Icon name={showLog ? 'chevronUp' : 'chevronDown'} size={14} /> {showLog ? '收起崩溃日志' : `查看崩溃日志（${crash.split('\n').length} 行）`}
              </button>
            )}
            {crash && (
              <ConfirmButton className="btn btn-ghost btn-sm" onConfirm={clearLog}>
                清除日志
              </ConfirmButton>
            )}
          </div>
          {crash && showLog && <pre className="diag-log">{crash}</pre>}
          {!crash && !diagLoading && <p className="diag-empty">暂无崩溃记录，运行正常。</p>}
        </section>
      )}

      <section className="set-block">
        <div className="set-block-head">
          <h3>字体与素材</h3>
        </div>
        <ul className="about-credits">
          <li><strong>得意黑 Smiley Sans</strong> — 展示标题，SIL Open Font License 1.1</li>
          <li><strong>JetBrains Mono</strong> — 时间码与数据等宽字体，SIL Open Font License 1.1</li>
          <li><strong>界面图标</strong> — 本项目手写 SVG 路径</li>
          <li><strong>菲林立绘与场景插画</strong> — 本项目原创生成并整理</li>
          <li><strong>影片海报与直播台标</strong> — 来自各公开采集站与频道源，版权归原方所有</li>
        </ul>
      </section>
    </div>
  );
}

const PANELS = {
  appearance: AppearanceTab,
  sources: SourcesTab,
  sites: SitesTab,
  parse: ParseTab,
  player: PlayerTab,
  ai: AiTab,
  about: AboutTab,
};

export default function Settings() {
  const route = useRoute();
  const tab = TABS.some((t) => t.id === route.query.tab) ? route.query.tab : 'appearance';
  const Panel = PANELS[tab] || AppearanceTab;
  const active = TABS.find((t) => t.id === tab);
  const navRef = useRef(null);

  useEffect(() => {
    // 切分类后回到顶部，并把当前分类滚到横向导航中间（手机端 7 个标签排不下）
    const nav = navRef.current;
    const el = nav?.querySelector('.settings-tab.is-active');
    if (nav && el) {
      const nr = nav.getBoundingClientRect();
      const er = el.getBoundingClientRect();
      const delta = er.left - nr.left - (nav.clientWidth - er.width) / 2;
      nav.scrollTo({ left: Math.max(0, nav.scrollLeft + delta), behavior: 'smooth' });
    }
    document.querySelector('.content')?.scrollTo({ top: 0 });
    window.scrollTo({ top: 0 });
  }, [tab]);

  return (
    <div className="page page-settings">
      <div className="page-head">
        <h1 className="page-title">设置</h1>
        <p className="page-desc">外观、角色、配置源、站点、解析接口、外部播放器与 AI 助手，都在这里。</p>
      </div>

      <div className="settings-layout">
        <nav ref={navRef} className="settings-nav" aria-label="设置分类">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={cls('settings-tab', tab === t.id && 'is-active')}
              onClick={() => navigate(`/settings?tab=${t.id}`, { replace: true })}
            >
              <span className="settings-tab-ico"><Icon name={t.icon} size={17} /></span>
              <span className="settings-tab-copy">
                <strong>{t.label}</strong>
                <em>{t.hint}</em>
              </span>
              <Icon name="chevronRight" size={14} className="settings-tab-arrow" />
            </button>
          ))}
        </nav>

        <div className="settings-content">
          <div className="settings-content-head">
            <h2>{active?.label}</h2>
            <span>{active?.hint}</span>
          </div>
          <Panel />
        </div>
      </div>
    </div>
  );
}