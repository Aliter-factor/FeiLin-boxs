import React, { useMemo, useRef, useState } from 'react';
import { api, errorText } from '../api';
import { Icon } from '../icons';
import { useApp } from '../store';
import { navigate } from '../router';
import { cls, formatTime } from '../format';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Grab evenly-spaced frames out of the <video> by seeking. Returns [{t, b64}]. */
async function captureFrames(video, onProgress) {
  const dur = video.duration;
  if (!Number.isFinite(dur) || dur <= 1) throw new Error('视频时长还没加载出来，稍等一下再试。');
  const step = dur > 1800 ? 30 : 20;
  const times = [];
  for (let t = Math.min(6, dur * 0.1); t < dur - 2; t += step) times.push(t);
  if (!times.length) times.push(dur / 2);
  const list = times.slice(0, 140);

  const canvas = document.createElement('canvas');
  const w = 448;
  const h = Math.max(2, Math.round((w * (video.videoHeight || 252)) / (video.videoWidth || 448)));
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  const prevTime = video.currentTime;
  const prevMuted = video.muted;
  const wasPaused = video.paused;
  video.muted = true;
  const frames = [];

  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    onProgress?.(i + 1, list.length);
    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        video.removeEventListener('seeked', finish);
        resolve();
      };
      video.addEventListener('seeked', finish);
      video.currentTime = t;
      setTimeout(finish, 2500);
    });
    if (video.videoWidth && video.videoHeight) {
      try {
        ctx.drawImage(video, 0, 0, w, h);
        const data = canvas.toDataURL('image/jpeg', 0.62);
        frames.push({ t, b64: data.slice(data.indexOf(',') + 1) });
      } catch {
        /* tainted frame, ignore */
      }
    }
  }
  try {
    video.currentTime = prevTime;
    video.muted = prevMuted;
    if (!wasPaused) await video.play().catch(() => {});
  } catch {
    /* ignore */
  }
  return frames;
}

function RichText({ text }) {
  const lines = String(text || '').split(/\n+/).map((l) => l.trim()).filter(Boolean);
  return (
    <div className="ai-text">
      {lines.map((line, i) => {
        if (/^[-•·]\s*/.test(line)) {
          return (
            <div className="ai-li" key={i}>
              <i />
              <span>{line.replace(/^[-•·]\s*/, '')}</span>
            </div>
          );
        }
        if (/^[^\s，。]{2,10}[：:]?$/.test(line) && line.length <= 10) {
          return <h4 key={i}>{line.replace(/[：:]$/, '')}</h4>;
        }
        return <p key={i}>{line}</p>;
      })}
    </div>
  );
}

export default function AiPanel({ detail, lineName, epIndex, epName, epTotal, videoRef, onSeek }) {
  const settings = useApp((s) => s.settings) || {};
  const [text, setText] = useState('');
  const [meta, setMeta] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(null); // 'text' | 'visual' | null
  const [progress, setProgress] = useState(null);
  const [asked, setAsked] = useState(false);
  const runRef = useRef(0);

  const hasKey = Boolean(settings.ai?.apiKey);

  const input = useMemo(
    () => ({
      vodName: detail?.vod_name || '',
      typeName: detail?.type_name || '',
      year: detail?.vod_year || '',
      area: detail?.vod_area || '',
      director: detail?.vod_director || '',
      actor: detail?.vod_actor || '',
      score: detail?.vod_score || '',
      remarks: detail?.vod_remarks || '',
      content: detail?.vod_content || '',
      epName: epName || '',
      epIndex: epIndex ?? 0,
      epTotal: epTotal || 0,
      lineName: lineName || '',
    }),
    [detail, epName, epIndex, epTotal, lineName]
  );

  const runText = async () => {
    const id = ++runRef.current;
    setAsked(true);
    setLoading('text');
    setError('');
    setText('');
    setMeta(null);
    try {
      const res = await api.ai.summarize(input);
      if (id !== runRef.current) return;
      setText(res.text || '');
      setMeta({ model: res.model, ms: res.ms, usage: res.usage });
    } catch (err) {
      if (id === runRef.current) setError(errorText(err));
    } finally {
      if (id === runRef.current) setLoading(null);
    }
  };

  const runVisual = async () => {
    const v = videoRef.current;
    if (!v) return;
    const id = ++runRef.current;
    setAsked(true);
    setLoading('visual');
    setError('');
    setText('');
    setMeta(null);
    try {
      const frames = await captureFrames(v, (i, n) => setProgress({ i, n }));
      if (id !== runRef.current) return;
      if (!frames.length) throw new Error('没能从画面里抽到有效的帧');
      setProgress({ i: frames.length, n: frames.length, uploading: true });
      const res = await api.ai.summarizeVisual(input, frames);
      if (id !== runRef.current) return;
      setText(res.text || '');
      setMeta({ model: res.model, ms: res.ms, usage: res.usage, frames: frames.length });
    } catch (err) {
      if (id === runRef.current) setError(errorText(err));
    } finally {
      if (id === runRef.current) {
        setLoading(null);
        setProgress(null);
      }
    }
  };

  return (
    <div className="ai-panel">
      <div className="drawer-intro">
        <span className="drawer-intro-ico">
          <Icon name="sparkle" size={18} />
        </span>
        <div>
          <strong>AI 剧情助手</strong>
          <p>
            当前：{epName || '第 1 集'}（{epIndex + 1}/{epTotal || '?'} 集）
          </p>
        </div>
      </div>

      {!hasKey && (
        <div className="ai-nokey">
          <Icon name="info" size={15} />
          <div>
            <p>还没有配置 API Key。AI 总结需要 DeepSeek 兼容接口的密钥。</p>
            <button type="button" className="link-btn" onClick={() => navigate('/settings?tab=ai')}>
              去设置里填写 <Icon name="arrowRight" size={13} />
            </button>
          </div>
        </div>
      )}

      <div className="ai-actions">
        <button type="button" className="btn btn-primary" disabled={Boolean(loading) || !hasKey} onClick={runText}>
          {loading === 'text' ? <Icon name="loader" size={15} className="spin" /> : <Icon name="sparkle" size={15} />}
          {loading === 'text' ? '正在写本集梗概…' : '总结本集梗概'}
        </button>
        <button type="button" className="btn btn-soft" disabled={Boolean(loading) || !hasKey} onClick={runVisual} title="从当前播放的视频里每 20 秒抽一帧，让模型看着画面讲故事">
          {loading === 'visual' ? <Icon name="loader" size={15} className="spin" /> : <Icon name="eye" size={15} />}
          {loading === 'visual' ? '看画面总结中…' : '看画面讲故事'}
        </button>
      </div>

      {progress && (
        <div className="ai-progress">
          <div className="ai-progress-text">
            {progress.uploading ? `已抽取 ${progress.n} 帧，正在上传给模型…` : `正在抽帧 ${progress.i}/${progress.n}（不影响你稍后继续看）`}
          </div>
          <div className="ai-progress-bar">
            <i style={{ width: `${progress.n ? (progress.i / progress.n) * 100 : 0}%` }} />
          </div>
        </div>
      )}

      {error && (
        <div className="ai-error" role="alert">
          <Icon name="alert" size={15} />
          <span>{error}</span>
        </div>
      )}

      {!asked && !loading && !text && (
        <div className="ai-hint">
          <p><strong>梗概</strong>：根据影片资料和当前集数，写这一集讲了什么、有哪些看点，速度快。</p>
          <p><strong>看画面讲故事</strong>：从你正在看的视频里按时间抽帧，让模型照着真实画面梳理剧情节点，适合完全没看过的剧集。抽帧时画面会快速跳转几秒。</p>
        </div>
      )}

      {text && (
        <div className="ai-result">
          <RichText text={text} />
          {meta && (
            <div className="ai-meta">
              <Icon name="dna" size={13} />
              {meta.model || 'AI'}
              {meta.frames ? ` · ${meta.frames} 帧` : ''}
              {meta.ms ? ` · ${(meta.ms / 1000).toFixed(1)}s` : ''}
              {meta.usage?.total ? ` · ${meta.usage.total} tokens` : ''}
            </div>
          )}
        </div>
      )}
    </div>
  );
}