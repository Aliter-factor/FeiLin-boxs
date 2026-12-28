import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api, errorText } from '../api';
import { Icon } from '../icons';
import { useApp } from '../store';
import { navigate, useRoute } from '../router';
import { cls, formatTime, timeAgo } from '../format';
import { ConfirmButton, EmptyState, ErrorState, Poster, PosterCard, SkeletonGrid } from '../components/ui';
import { clearAllOffline, deleteOfflineItem, formatOfflineSize, listOfflineItems } from '../offline';
import {
  cancelAllDownloadTasks,
  cancelDownloadTask,
  forgetDownloadTaskByItemId,
  retryDownloadTask,
  useDownloads,
} from '../downloads';

function progressOf(rec) {
  if (!rec?.duration || !rec?.position) return 0;
  return Math.max(0, Math.min(1, rec.position / rec.duration));
}

function watchHref(rec) {
  const q = new URLSearchParams({
    line: String(rec.lineIndex ?? 0),
    ep: String(rec.epIndex ?? 0),
    name: rec.name || '',
    pic: rec.pic || '',
  });
  return `/watch/${encodeURIComponent(rec.siteKey)}/${encodeURIComponent(String(rec.vodId))}?${q.toString()}`;
}

function detailHrefOf(rec) {
  return `/detail/${encodeURIComponent(rec.siteKey)}/${encodeURIComponent(String(rec.vodId))}`;
}

function HistoryRow({ group, onRemove }) {
  const items = group.items || [];
  const rec = items[0];
  const p = progressOf(rec);
  const total = rec?.duration ? formatTime(rec.duration) : '';
  const at = rec?.position ? formatTime(rec.position) : '00:00';
  return (
    <article className="hist-card">
      <button type="button" className="hist-poster" onClick={() => navigate(watchHref(rec))} title={`继续观看：${group.name}`}>
        <Poster vod={{ vod_name: group.name, vod_pic: group.pic || rec.pic }} size="mini" />
        <span className="hist-play">
          <Icon name="play" size={20} />
        </span>
        <span className="hist-progress">
          <i style={{ width: `${p * 100}%` }} />
        </span>
      </button>
      <div className="hist-main">
        <div className="hist-top">
          <button type="button" className="hist-name" onClick={() => navigate(detailHrefOf(rec))} title={group.name}>
            {group.name}
          </button>
          <span className="hist-ago">{timeAgo(group.updatedAt || rec.updatedAt)}</span>
        </div>
        <div className="hist-meta">
          <span className="hist-ep">
            <Icon name="film" size={13} /> {rec.epName || `第 ${(rec.epIndex ?? 0) + 1} 集`}
          </span>
          <span className="hist-time mono">
            {at} / {total || '--:--'}
          </span>
          <span className="hist-source">{rec.siteName || rec.siteKey}</span>
          {items.length > 1 && <span className="hist-more">在 {items.length} 个片源看过</span>}
        </div>
        <div className="hist-bar" aria-hidden="true">
          <i style={{ width: `${p * 100}%` }} />
        </div>
        <div className="hist-actions">
          <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate(watchHref(rec))}>
            <Icon name="play" size={13} /> 继续观看
          </button>
          <button type="button" className="btn btn-soft btn-sm" onClick={() => navigate(detailHrefOf(rec))}>
            <Icon name="info" size={13} /> 影片详情
          </button>
          <button type="button" className="btn btn-ghost btn-sm hist-del" onClick={() => onRemove(group)} title="删除这条观看记录">
            <Icon name="trash" size={13} /> 删除
          </button>
        </div>
      </div>
    </article>
  );
}

export default function Library() {
  const route = useRoute();
  const toast = useApp((s) => s.toast);
  const bumpLibrary = useApp((s) => s.bumpLibrary);
  const libraryVersion = useApp((s) => s.libraryVersion);

  const rawTab = route.query.tab;
  const tab = rawTab === 'favorites' ? 'favorites' : rawTab === 'offline' || rawTab === 'download' ? 'offline' : 'history';
  const [lib, setLib] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [offlineItems, setOfflineItems] = useState([]);
  const [offlineLoading, setOfflineLoading] = useState(true);
  const { tasks: dlTasks } = useDownloads();
  const activeDlTasks = dlTasks.filter((t) => t.status === 'queued' || t.status === 'resolving' || t.status === 'downloading');
  const pendingDlTasks = dlTasks.filter((t) => t.status !== 'done');
  const activeDlOverall = activeDlTasks.length
    ? Math.round((activeDlTasks.reduce((sum, t) => sum + (t.status === 'downloading' ? Number(t.percent) || 0 : 0), 0) / activeDlTasks.length) * 100)
    : 0;

  const loadOffline = useCallback(async () => {
    try {
      const items = await listOfflineItems();
      setOfflineItems(items || []);
    } catch {
      setOfflineItems([]);
    } finally {
      setOfflineLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOffline();
    const onOffline = () => void loadOffline();
    window.addEventListener('feilin:offline', onOffline);
    return () => window.removeEventListener('feilin:offline', onOffline);
  }, [loadOffline]);

  const load = useCallback(async () => {
    setError('');
    try {
      const res = await api.library.get();
      setLib({ favorites: res?.favorites || [], history: res?.history || [] });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, libraryVersion]);

  const setTab = (t) => navigate(`/library?tab=${t}`, { replace: true });

  const favorites = lib?.favorites || [];
  const history = lib?.history || [];

  const sortedHistory = useMemo(
    () => [...history].sort((a, b) => (b.updatedAt || b.items?.[0]?.updatedAt || 0) - (a.updatedAt || a.items?.[0]?.updatedAt || 0)),
    [history]
  );

  const removeHistory = async (group) => {
    try {
      await api.library.removeHistory(group.key || group.name);
      setLib((l) => ({ ...l, history: (l?.history || []).filter((g) => g !== group) }));
      bumpLibrary();
      toast('已删除这条观看记录', 'success');
    } catch (err) {
      toast('删除失败：' + errorText(err), 'error');
    }
  };

  const clearHistory = async () => {
    try {
      await api.library.clearHistory();
      setLib((l) => ({ ...l, history: [] }));
      bumpLibrary();
      toast('观看历史已清空', 'success');
    } catch (err) {
      toast('清空失败：' + errorText(err), 'error');
    }
  };

  const removeFavorite = async (vod) => {
    try {
      await api.library.removeFavorite(`${vod.siteKey}::${vod.vodId ?? vod.vod_id}`);
      setLib((l) => ({ ...l, favorites: (l?.favorites || []).filter((f) => !(f.siteKey === vod.siteKey && String(f.vodId ?? f.vod_id) === String(vod.vodId ?? vod.vod_id))) }));
      bumpLibrary();
      toast('已取消收藏', 'success');
    } catch (err) {
      toast('取消收藏失败：' + errorText(err), 'error');
    }
  };

  const clearFavorites = async () => {
    try {
      await api.library.clearFavorites();
      setLib((l) => ({ ...l, favorites: [] }));
      bumpLibrary();
      toast('收藏夹已清空', 'success');
    } catch (err) {
      toast('清空失败：' + errorText(err), 'error');
    }
  };

  const removeOffline = async (item) => {
    try {
      await deleteOfflineItem(item.id);
      forgetDownloadTaskByItemId(item.id);
      setOfflineItems((list) => list.filter((x) => x.id !== item.id));
      toast('已删除下载内容', 'success');
    } catch (err) {
      toast('删除失败：' + ((err && err.message) || '未知错误'), 'error');
    }
  };

  const clearOffline = async () => {
    try {
      cancelAllDownloadTasks();
      await clearAllOffline();
      const before = [...offlineItems];
      setOfflineItems([]);
      before.forEach((it) => forgetDownloadTaskByItemId(it.id));
      toast('已清空全部下载', 'success');
    } catch (err) {
      toast('清空失败：' + ((err && err.message) || '未知错误'), 'error');
    }
  };

  const offlineTotalSize = offlineItems.reduce((sum, it) => sum + (Number(it.size) || 0), 0);

  const totalFinished = sortedHistory.filter((g) => progressOf(g.items?.[0]) > 0.92).length;

  return (
    <div className="page page-library">
      <div className="page-head page-head-row">
        <div>
          <h1 className="page-title">我的片库</h1>
          <p className="page-desc">看过的每一集都会记下进度和线路，换源、重开都会从上次停下的地方继续。</p>
        </div>
        <div className="head-actions">
          <div className="lib-tabs" role="tablist" aria-label="片库分类">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'history'}
              className={cls('lib-tab', tab === 'history' && 'is-active')}
              onClick={() => setTab('history')}
            >
              <Icon name="clock" size={15} /> 观看历史
              <em>{sortedHistory.length}</em>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'favorites'}
              className={cls('lib-tab', tab === 'favorites' && 'is-active')}
              onClick={() => setTab('favorites')}
            >
              <Icon name="heart" size={15} /> 我的收藏
              <em>{favorites.length}</em>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'offline'}
              className={cls('lib-tab', tab === 'offline' && 'is-active')}
              onClick={() => setTab('offline')}
            >
              <Icon name="download" size={15} /> 下载
              <em>{offlineItems.length + activeDlTasks.length}</em>
            </button>
          </div>
        </div>
      </div>

      {error && !lib ? (
        <ErrorState title="片库没能读出来" message={error} onRetry={load} />
      ) : loading && !lib ? (
        <SkeletonGrid count={10} />
      ) : tab === 'history' ? (
        <>
          {sortedHistory.length > 0 && (
            <div className="lib-toolbar">
              <span className="lib-summary">
                最近在追 <strong>{sortedHistory.length}</strong> 部
                {totalFinished > 0 && <>，其中 <strong>{totalFinished}</strong> 部已看完</>}
              </span>
              <ConfirmButton onConfirm={clearHistory} confirmText="再点一次，清空全部历史">
                <Icon name="trash" size={14} /> 清空历史
              </ConfirmButton>
            </div>
          )}
          {sortedHistory.length === 0 ? (
            <EmptyState
              title="还没有观看记录"
              text="随便挑一部片子开始看，菲林会替你记住看到第几集、第几分钟。"
              art="hero"
              actions={
                <button type="button" className="btn btn-primary" onClick={() => navigate('/search')}>
                  <Icon name="search" size={15} /> 去找点想看的
                </button>
              }
            />
          ) : (
            <div className="hist-list">
              {sortedHistory.map((g) => (
                <HistoryRow key={g.key || g.name} group={g} onRemove={removeHistory} />
              ))}
            </div>
          )}
        </>
      ) : tab === 'offline' ? (
        <>
          {(pendingDlTasks.length > 0 || activeDlTasks.length > 0) && (
            <div className="dl-lib-queue">
              <div className="dl-lib-summary">
                <div className="dl-lib-summary-main">
                  <Icon name="download" size={16} />
                  <span>
                    {activeDlTasks.length > 0 ? (
                      <>
                        正在下载 <strong>{activeDlTasks.length}</strong> 集
                        {activeDlTasks.length > 1 && <> · 总进度 <strong>{activeDlOverall}%</strong></>}
                      </>
                    ) : (
                      <>有 <strong>{pendingDlTasks.length}</strong> 个下载任务未完成</>
                    )}
                  </span>
                </div>
                {activeDlTasks.length > 0 && (
                  <button type="button" className="dl-mini-btn" onClick={() => { cancelAllDownloadTasks(); toast('已取消全部下载任务', 'info'); }}>
                    取消全部
                  </button>
                )}
              </div>
              <div className="dl-task-list">
                {pendingDlTasks.map((task) => {
                  const pct = task.status === 'downloading' ? Math.max(0, Math.min(100, Math.round((task.percent || 0) * 100))) : 0;
                  const failed = task.status === 'error';
                  const stage =
                    task.status === 'downloading'
                      ? `${task.phase || '下载中'}${task.detail ? ' · ' + task.detail : ''}`
                      : task.status === 'resolving'
                        ? '解析播放地址'
                        : task.status === 'queued'
                          ? '排队中'
                          : failed
                            ? `下载失败：${task.error || '未知错误'}`
                            : task.status;
                  return (
                    <article className={cls('dl-task-card', failed && 'is-error', task.status === 'downloading' && 'is-downloading')} key={task.key}>
                      <div className="dl-task-cover">
                        <Poster vod={{ vod_name: task.title, vod_pic: task.poster }} size="mini" />
                      </div>
                      <div className="dl-task-main">
                        <div className="dl-task-top">
                          <strong className="dl-task-title" title={task.title}>{task.title}</strong>
                          <span className="dl-task-pct">{failed ? '失败' : task.status === 'downloading' ? `${pct}%` : task.status === 'queued' ? '排队中' : '解析中'}</span>
                        </div>
                        <div className="dl-task-meta">
                          {task.episodeName || `第 ${task.episodeIndex + 1} 集`}
                          {task.lineName ? ` · ${task.lineName}` : task.siteName ? ` · ${task.siteName}` : ''}
                          {task.bytes > 0 ? ` · ${formatOfflineSize(task.bytes)}` : ''}
                        </div>
                        <div className="dl-task-bar" aria-hidden="true">
                          <i style={{ width: `${failed ? 100 : pct || (task.status === 'downloading' ? 2 : 0)}%` }} />
                        </div>
                        <div className="dl-task-stage">{stage}</div>
                        <div className="dl-task-actions">
                          {failed && (
                            <button type="button" className="btn btn-primary btn-sm" onClick={() => retryDownloadTask(task.key)}>
                              <Icon name="refresh" size={13} /> 重试
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => { cancelDownloadTask(task.key); toast(failed ? '已移除失败任务' : '已取消下载', 'info'); }}
                          >
                            <Icon name="x" size={13} /> {failed ? '移除' : '取消'}
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          )}

          {offlineItems.length > 0 && (
            <div className="lib-toolbar">
              <span className="lib-summary">
                已下载 <strong>{offlineItems.length}</strong> 集，共占用 <strong>{formatOfflineSize(offlineTotalSize) || '0 B'}</strong>
              </span>
              <ConfirmButton onConfirm={clearOffline} confirmText="再点一次，清空全部下载">
                <Icon name="trash" size={14} /> 清空下载
              </ConfirmButton>
            </div>
          )}
          {offlineLoading ? (
            <SkeletonGrid count={6} />
          ) : offlineItems.length === 0 && pendingDlTasks.length === 0 ? (
            <EmptyState
              title="还没有下载内容"
              text="在影片详情页点「下载选集」，勾选想看的剧集就能批量下载；下载进度会在这里实时显示，下载完成后无网也能直接播放。"
              art="scene"
              actions={
                <button type="button" className="btn btn-primary" onClick={() => navigate('/browse')}>
                  <Icon name="compass" size={15} /> 去分类片库找片
                </button>
              }
            />
          ) : offlineItems.length > 0 ? (
            <>
              <div className="offline-grid">
                {offlineItems.map((item) => (
                  <article className="offline-card" key={item.id}>
                    <button
                      type="button"
                      className="offline-cover"
                      onClick={() => navigate(`/offline/${encodeURIComponent(item.id)}`)}
                      title={`离线播放：${item.title}`}
                    >
                      <Poster vod={{ vod_name: item.title, vod_pic: item.poster }} size="mini" />
                      <span className="offline-play">
                        <Icon name="play" size={18} />
                      </span>
                    </button>
                    <div className="offline-main">
                      <strong className="offline-title" title={item.title}>{item.title}</strong>
                      {item.episodeName && <span className="offline-ep">{item.episodeName}</span>}
                      <span className="offline-meta">
                        {item.kind === 'hls' ? `HLS · ${item.segments || 0} 个分片` : 'MP4'} · {formatOfflineSize(item.size) || '未知大小'}
                        {item.createdAt ? ` · ${timeAgo(item.createdAt)}` : ''}
                      </span>
                      <div className="offline-actions">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => navigate(`/offline/${encodeURIComponent(item.id)}`)}
                        >
                          <Icon name="play" size={13} /> 离线播放
                        </button>
                        <ConfirmButton className="btn btn-ghost btn-sm" onConfirm={() => removeOffline(item)} confirmText="再点一次删除">
                          <Icon name="trash" size={13} /> 删除
                        </ConfirmButton>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
              <p className="offline-tip">下载的视频保存在本机应用存储中，不占系统相册也不依赖网络；卸载应用或清除应用数据会一并删除。</p>
            </>
          ) : (
            <p className="offline-tip">下载队列正在处理中，完成后会自动出现在这里。</p>
          )}
        </>
      ) : (
        <>
          {favorites.length > 0 && (
            <div className="lib-toolbar">
              <span className="lib-summary">
                收藏了 <strong>{favorites.length}</strong> 部片子
              </span>
              <ConfirmButton onConfirm={clearFavorites} confirmText="再点一次，清空全部收藏">
                <Icon name="trash" size={14} /> 清空收藏
              </ConfirmButton>
            </div>
          )}
          {favorites.length === 0 ? (
            <EmptyState
              title="收藏夹还是空的"
              text="在影片详情页点一下「收藏」，之后就能在这里快速找到它。"
              art="scene"
              actions={
                <button type="button" className="btn btn-primary" onClick={() => navigate('/search')}>
                  <Icon name="search" size={15} /> 去发现好片
                </button>
              }
            />
          ) : (
            <div className="poster-grid fav-grid">
              {favorites.map((f) => {
                const vod = {
                  ...f,
                  vod_id: f.vodId ?? f.vod_id,
                  vod_name: f.name ?? f.vod_name,
                  vod_pic: f.pic ?? f.vod_pic,
                };
                return (
                  <div className="fav-wrap" key={`${f.siteKey}:${f.vodId ?? f.vod_id}`}>
                    <PosterCard
                      vod={vod}
                      sub={
                        <>
                          {f.siteName && <span className="pcard-source">{f.siteName}</span>}
                          {f.addedAt && <span>{timeAgo(f.addedAt)}收藏</span>}
                        </>
                      }
                    />
                    <button
                      type="button"
                      className="fav-remove"
                      aria-label={`取消收藏 ${vod.vod_name}`}
                      title="取消收藏"
                      onClick={() => removeFavorite(f)}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}