// 菲林 (Feilin) — the original film-cat projector spirit of TVBox Picture House.
// A hand-rigged, Live2D-style layered puppet drawn on Canvas 2D:
// springs + sine rigs for head, ears, scarf, film-strip tail, paws, feet, eyes and props.
// All artwork below is authored procedurally for this app — no third-party model or IP.

const C = {
  cream: '#F8E9CF',
  creamHi: '#FFF6E6',
  creamShade: '#E4C7A0',
  creamDeep: '#CFA97F',
  cocoa: '#4A2B20',
  cocoaMid: '#6A4232',
  cocoaDark: '#2C1812',
  tomato: '#E84B36',
  tomatoDark: '#B43422',
  tomatoHi: '#FF8A6B',
  amber: '#FFB224',
  amberHi: '#FFE08A',
  amberDeep: '#D9820B',
  ink: '#1B1324',
  eyeDark: '#2B1732',
  eyeMid: '#5B2B4E',
  white: '#FFF8EC',
  blush: '#F58D78',
  mouth: '#3A1F1A',
  tongue: '#F27B6F',
  sweat: '#9FD8F5',
};

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeOut = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

export const MOOD_MAP = {
  idle: 'idle',
  look: 'look',
  run: 'run',
  paused: 'nap',
  buffer: 'reel',
  scrub: 'grab',
  end: 'cheer',
};

// 动画组：播放器分「展开状态」（鼠标唤出控制栏）与「待机状态」（控制栏收起）
export const ANIM_SETS = [
  { id: 'auto', name: '跟随播放', hint: '播放时奔跑，暂停时安静呼吸' },
  { id: 'run', name: '奔跑', hint: '沿胶片进度条慢慢跑' },
  { id: 'beat', name: '打拍子', hint: '跟着节拍摇摆比心' },
  { id: 'cheer', name: '欢呼', hint: '蹦蹦跳跳为每一帧喝彩' },
  { id: 'look', name: '东张西望', hint: '歪头四处找人陪看' },
  { id: 'nap', name: '打瞌睡', hint: '趴在进度线上抱着胶片打盹' },
  { id: 'idle', name: '发会儿呆', hint: '安静坐着，轻轻呼吸眨眼' },
];
// 展开状态可用：跟随播放 / 奔跑 / 打拍子 / 欢呼 / 东张西望
export const OPEN_ANIM_IDS = ['auto', 'run', 'beat', 'cheer', 'look'];
// 待机状态可用：打瞌睡 / 发会儿呆 / 东张西望 / 打拍子
export const IDLE_ANIM_IDS = ['nap', 'idle', 'look', 'beat'];

export const FEILIN_LINES = [
  '放映中，请勿打盹！',
  '这一帧，我守着呢。',
  '爆米花要甜的还是咸的？',
  '别拖啦，胶片要绕晕了！',
  '下一集，冲！',
  '好片子值得一条好胶片。',
  '灯暗了，故事开始了。',
  '我可是拿过金胶片奖的。',
];

// ---------------------------------------------------------------------------
// Frame-by-frame art: every frame below is an independent illustration produced
// by the image generation model (transparent PNG, then trimmed & anchored by
// process_frames.py in feilin-studio). At runtime the rig flips through them
// like a hand-drawn Live2D sprite sheet; if a set is not loaded yet, the
// procedural canvas puppet above acts as the fallback so nothing ever blanks.
// ---------------------------------------------------------------------------
// 放慢节奏：逐帧动画约 1.5–5.5 fps，一轮循环 1.5–5 秒，看着不晃眼
const FRAME_SPECS = {
  idle: { count: 8, fps: 2.2 },
  run: { count: 12, fps: 5.5 },
  beat: { count: 8, fps: 3.2 },
  nap: { count: 8, fps: 1.5 },
  cheer: { count: 8, fps: 3.5 },
  look: { count: 8, fps: 2.2 },
};
const FRAME_ALIAS = { reel: 'run', grab: 'look' };
const FRAMES = {};

// 按动画组懒加载：只加载当前真正要播的那一组（8~12 张），不再启动就解码全部 52 张
function ensureFrames(name) {
  if (typeof Image === 'undefined') return;
  const key = FRAME_ALIAS[name] || name;
  const spec = FRAME_SPECS[key];
  if (!spec || FRAMES[key]) return;
  const set = { anim: key, fps: spec.fps, total: spec.count, imgs: [], loaded: 0 };
  FRAMES[key] = set;
  for (let i = 1; i <= spec.count; i++) {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      set.loaded++;
    };
    img.onerror = () => {
      // leave loaded short of total → this set stays on the vector fallback
    };
    img.src = `./assets/frames/${key}/${String(i).padStart(2, '0')}.png`;
    set.imgs.push(img);
  }
}

function rr(ctx, x, y, w, h, r) {
  const rad = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function ell(ctx, x, y, rx, ry, rot = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(0.01, rx), Math.max(0.01, ry), rot, 0, TAU);
}

function spring(cur, target, vel, dt, stiffness, damping) {
  const acc = (target - cur) * stiffness - vel * damping;
  const v = vel + acc * dt;
  return [cur + v * dt, v];
}

export class FeilinRig {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.opts = {
      height: 150,
      holeMode: 'clear', // 'clear' punches transparent perforations
      interactive: true,
      ...opts,
    };
    this.w = 300;
    this.h = 200;
    this.dpr = 1;
    this.pos = { x: 150, y: 190 };
    this.t = 0;
    this.last = 0;
    this.raf = 0;
    this.running = false;
    this.destroyed = false;

    this.mood = 'idle';
    this.anim = 'auto';
    this.speed = 1;
    this.pointer = { x: 0, y: 0, active: false };

    // rig state
    this.headX = 0;
    this.headV = 0;
    this.headTilt = 0;
    this.headTiltV = 0;
    this.earL = 0;
    this.earLV = 0;
    this.earR = 0;
    this.earRV = 0;
    this.hop = 0;
    this.hopV = 0;
    this.squash = 0;
    this.squashV = 0;
    this.blink = 0;
    this.blinkTimer = 1.6 + Math.random() * 2.4;
    this.blinkQueued = false;
    this.glanceTimer = 0;
    this.glance = { x: 0, y: 0 };
    this.reactType = null;
    this.reactT = 0;
    this.reactDur = 0;
    this.particles = [];
    this.lastBeat = -1;
    this.lastStep = -1;
    this.emote = 0; // 0..1 boost
    this.blinkNow = 0;
    this.frameT = 0;
    this.frameAnim = '';
    this.lastPaint = 0;

    this._frame = this._frame.bind(this);
    this.resize();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, rect.width || this.w);
    const h = Math.max(1, rect.height || this.h);
    const dprCap = this.opts.dprCap || 2;
    const dpr = Math.min(dprCap, window.devicePixelRatio || 1);
    if (this.w !== w || this.h !== h || this.dpr !== dpr) {
      this.w = w;
      this.h = h;
      this.dpr = dpr;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      if (!this.pos.custom) this.pos = { x: w / 2, y: h - 8 };
    }
  }

  /** Position of the feet in CSS pixels inside the canvas. */
  setPos(x, y) {
    this.pos = { x, y, custom: true };
  }

  setMood(mood) {
    this.mood = mood || 'idle';
  }

  setAnim(name) {
    this.anim = name || 'auto';
  }

  setSpeed(s) {
    this.speed = clamp(Number(s) || 1, 0.25, 4);
  }

  setPointer(nx, ny, active = true) {
    this.pointer = { x: clamp(nx, -1, 1), y: clamp(ny, -1, 1), active };
  }

  react(type = 'wave', dur) {
    this.reactType = type;
    this.reactT = 0;
    this.reactDur = dur ?? (type === 'hop' ? 0.75 : 1.3);
    if (type === 'hop' || type === 'spark') this.hopV -= 300;
    if (type === 'spark') this.burst(10);
    this.frameT = 0;
  }

  start() {
    if (this.running || this.destroyed) return;
    this.running = true;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this._frame);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  pause() {
    this.stop();
  }

  destroy() {
    this.destroyed = true;
    this.stop();
  }

  get effectiveAnim() {
    if (this.anim !== 'auto') return this.anim;
    return MOOD_MAP[this.mood] || 'idle';
  }

  burst(n, colors) {
    const palette = colors || [C.amber, C.tomato, C.cream, '#7BE0CE'];
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
      const sp = 120 + Math.random() * 190;
      this.particles.push({
        kind: Math.random() < 0.45 ? 'star' : 'confetti',
        x: (Math.random() - 0.5) * 40,
        y: -120 - Math.random() * 40,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        rot: Math.random() * TAU,
        vr: (Math.random() - 0.5) * 10,
        life: 0.9 + Math.random() * 0.7,
        age: 0,
        color: palette[Math.floor(Math.random() * palette.length)],
        size: 4 + Math.random() * 4,
      });
    }
  }

  _frame(now) {
    if (!this.running || this.destroyed) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - this.last) / 1000));
    this.last = now;
    this.update(dt);
    const fpsCap = this.opts.fpsCap || 60;
    if (!fpsCap || now - this.lastPaint >= 1000 / fpsCap - 2) {
      this.lastPaint = now;
      this.draw();
    }
    this.raf = requestAnimationFrame(this._frame);
  }

  update(dt) {
    this.t += dt;
    // advance the generated frame sequence for the active animation
    const fset = this.frameSet();
    if (fset) {
      if (this.frameAnim !== fset.anim) {
        this.frameAnim = fset.anim;
        this.frameT = 0;
      }
      const boost = this.reactType ? 1.12 : 1;
      this.frameT += dt * fset.fps * clamp(this.speed, 0.7, 1.3) * boost;
    } else {
      this.frameAnim = '';
    }
    const anim = this.effectiveAnim;
    const t = this.t;

    // --- pointer / glance targets -------------------------------------
    const lookAnim = anim === 'look';
    let tx = this.pointer.active ? this.pointer.x : 0;
    let ty = this.pointer.active ? this.pointer.y : 0;
    if (lookAnim) {
      // glance left / right in a slow rhythm unless the pointer is near
      const cycle = (t * 0.42) % 1;
      if (!this.pointer.active) {
        tx = cycle < 0.42 ? -0.95 : cycle < 0.84 ? 0.95 : 0.1;
        ty = cycle < 0.42 ? -0.1 : cycle < 0.84 ? 0.15 : -0.3;
      }
    }
    this.glance.x = lerp(this.glance.x, tx, 1 - Math.exp(-dt * 5));
    this.glance.y = lerp(this.glance.y, ty, 1 - Math.exp(-dt * 5));

    // --- head / ear springs -------------------------------------------
    const headTiltTarget =
      anim === 'nap'
        ? Math.sin(t * 1.25) * 0.16
        : anim === 'run'
          ? 0.09 + Math.sin(t * 7.2 * this.speed) * 0.025
          : anim === 'cheer'
            ? Math.sin(t * 6) * 0.08
            : anim === 'beat'
              ? Math.sin(t * 3.6) * 0.13
              : this.glance.x * 0.11 - this.glance.y * 0.05;
    [this.headTilt, this.headTiltV] = spring(this.headTilt, headTiltTarget, this.headTiltV, dt, 90, 13);

    const headXTarget =
      anim === 'run'
        ? 4 + Math.sin(t * 7.2 * this.speed) * 2
        : anim === 'nap'
          ? 0
          : this.glance.x * 2.5;
    [this.headX, this.headV] = spring(this.headX, headXTarget, this.headV, dt, 110, 14);

    // ear targets
    let earLT = -0.06 + Math.sin(t * 1.7) * 0.03;
    let earRT = 0.06 + Math.sin(t * 1.9 + 1) * 0.03;
    if (anim === 'nap') {
      earLT = -0.32 + Math.sin(t * 1.2) * 0.03;
      earRT = 0.32 - Math.sin(t * 1.2) * 0.03;
    } else if (anim === 'run') {
      const k = Math.sin(t * 14.4 * this.speed);
      earLT = -0.18 - k * 0.1;
      earRT = 0.18 - k * 0.1;
    } else if (anim === 'cheer') {
      earLT = -0.22 + Math.sin(t * 12) * 0.06;
      earRT = 0.22 + Math.sin(t * 12 + 0.5) * 0.06;
    } else if (anim === 'reel') {
      earLT = -0.14;
      earRT = 0.14;
    } else if (anim === 'beat') {
      const k = Math.max(0, Math.sin(t * 7.2));
      earLT = -0.06 - k * 0.1;
      earRT = 0.06 - k * 0.1;
    } else if (anim === 'look') {
      earLT = -0.1 - Math.max(0, this.glance.x) * 0.12;
      earRT = 0.1 + Math.max(0, -this.glance.x) * 0.12;
    }
    // random twitch
    if (Math.sin(t * 0.7) > 0.992) earRT += Math.sin(t * 40) * 0.08;
    [this.earL, this.earLV] = spring(this.earL, earLT, this.earLV, dt, 140, 10);
    [this.earR, this.earRV] = spring(this.earR, earRT, this.earRV, dt, 140, 10);

    // hop spring
    [this.hop, this.hopV] = spring(this.hop, 0, this.hopV, dt, 160, 12);
    [this.squash, this.squashV] = spring(this.squash, 0, this.squashV, dt, 170, 11);

    // blinking
    this.blinkTimer -= dt;
    if (this.blinkTimer <= 0 && anim !== 'nap' && anim !== 'grab') {
      this.blinkTimer = 1.8 + Math.random() * 2.8;
      this.blink = 1;
    }
    if (this.blink > 0) this.blink = Math.max(0, this.blink - dt * (1 / 0.14));
    const wantBlink = this.blink > 0 ? 1 - Math.abs(this.blink * 2 - 1) : 0;
    this.blinkNow = lerp(this.blinkNow, wantBlink, 1 - Math.exp(-dt * 30));

    // --- reaction timeline --------------------------------------------
    if (this.reactType) {
      this.reactT += dt;
      if (this.reactT >= this.reactDur) {
        this.reactType = null;
      }
    }
    this.emote = lerp(this.emote, this.reactType ? 1 : 0, 1 - Math.exp(-dt * 8));

    // --- beat / step driven spawns ------------------------------------
    if (anim === 'beat') {
      const beatIdx = Math.floor((t * 3.6) / Math.PI);
      if (beatIdx !== this.lastBeat) {
        this.lastBeat = beatIdx;
        const side = beatIdx % 2 === 0 ? -1 : 1;
        this.particles.push({
          kind: 'note',
          x: side * 52,
          y: -140,
          vx: side * 22 + (Math.random() - 0.5) * 12,
          vy: -46,
          rot: side * 0.2,
          vr: side * 0.6,
          life: 1.25,
          age: 0,
          color: side < 0 ? C.amberHi : C.cream,
          size: 15,
        });
      }
    }
    if (anim === 'run') {
      const stepIdx = Math.floor((t * 7.2 * this.speed) / Math.PI);
      if (stepIdx !== this.lastStep) {
        this.lastStep = stepIdx;
        this.particles.push({
          kind: 'dust',
          x: -8 + (stepIdx % 2 === 0 ? -12 : 10),
          y: -2,
          vx: -30 - Math.random() * 20,
          vy: -14 - Math.random() * 8,
          rot: 0,
          vr: 0,
          life: 0.45,
          age: 0,
          color: C.cream,
          size: 5 + Math.random() * 3,
        });
      }
    }
    if (anim === 'cheer' && Math.random() < dt * 5) this.burst(2);
    if (anim === 'reel' && Math.random() < dt * 1.6) {
      this.particles.push({
        kind: 'drop',
        x: 40 + Math.random() * 6,
        y: -142,
        vx: 10,
        vy: 34,
        rot: 0,
        vr: 0,
        life: 0.55,
        age: 0,
        color: C.sweat,
        size: 4.5,
      });
    }

    // particles
    for (const p of this.particles) {
      p.age += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      if (p.kind === 'confetti' || p.kind === 'star') p.vy += 340 * dt;
      if (p.kind === 'drop') p.vy += 140 * dt;
      if (p.kind === 'note') {
        p.vx += Math.sin(p.age * 6) * 16 * dt;
        p.vy *= 0.985;
      }
    }
    this.particles = this.particles.filter((p) => p.age < p.life);
  }

  // =====================================================================
  //  Drawing
  // =====================================================================
  frameSet() {
    let anim = this.effectiveAnim;
    if (this.reactType === 'wave' || this.reactType === 'hop' || this.reactType === 'spark') anim = 'cheer';
    anim = FRAME_ALIAS[anim] || anim;
    ensureFrames(anim);
    const set = FRAMES[anim];
    if (!set || set.loaded < set.total) return null;
    return set;
  }

  draw() {
    const fset = this.frameSet();
    if (fset) {
      this.drawFrame(fset);
      return;
    }
    const ctx = this.ctx;
    const { w, h, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const scale = this.opts.height / 200;
    ctx.save();
    ctx.translate(this.pos.x, this.pos.y);
    ctx.scale(scale, scale);

    const anim = this.effectiveAnim;
    const t = this.t;
    const p = this.computePose(anim, t);

    this.drawShadow(ctx, p);
    this.drawFxBack(ctx, p, anim, t);
    this.drawTail(ctx, p, anim, t);
    this.drawBody(ctx, p, anim, t);
    this.drawFeet(ctx, p);
    this.drawBelly(ctx, p, anim, t);
    this.drawArmsBehind(ctx, p, anim, t);
    this.drawScarf(ctx, p, anim, t);
    this.drawHead(ctx, p, anim, t);
    this.drawArmsFront(ctx, p, anim, t);
    this.drawProp(ctx, p, anim, t);
    this.drawFxFront(ctx, p, anim, t);
    this.drawParticles(ctx);

    ctx.restore();
  }

  drawFrame(set) {
    const ctx = this.ctx;
    const { w, dpr } = this;
    const H = this.opts.height || 150;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, this.h);

    const idx = ((Math.floor(this.frameT) % set.total) + set.total) % set.total;
    const img = set.imgs[idx];
    // frames are 384x384 with the feet resting at y = 372; fit the sprite so
    // its feet land on this.pos without spilling past the top of the canvas
    const availH = Math.max(24, this.pos.y + 4);
    const size = Math.min(availH / 0.96875, Math.max(60, w - 8), H * 2.4);
    const lift = clamp(this.hop * 0.12, -18, 12);
    const dx = this.pos.x - size / 2;
    const dy = this.pos.y - size * 0.96875 + lift;

    // soft contact shadow on the film strip
    ctx.save();
    ctx.globalAlpha = 0.2;
    ctx.fillStyle = '#0D0813';
    ctx.beginPath();
    ctx.ellipse(this.pos.x, this.pos.y + 1.5, size * 0.2, Math.max(2, size * 0.032), 0, 0, TAU);
    ctx.fill();
    ctx.restore();

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = this.opts.fpsCap ? 'low' : 'high';
    if (img && img.complete && img.naturalWidth) ctx.drawImage(img, dx, dy, size, size);

    // keep the little music notes / dust / stars layered around the sprite
    ctx.save();
    ctx.translate(this.pos.x, this.pos.y);
    const scale = H / 200;
    ctx.scale(scale, scale);
    this.drawParticles(ctx);
    ctx.restore();
  }

  computePose(anim, t) {
    const s = this.speed;
    const p = {
      anim,
      bodyY: 0,
      bodyTilt: 0,
      bodySX: 1,
      bodySY: 1,
      hop: this.hop * 0.35,
      headTilt: this.headTilt,
      headX: this.headX + this.glance.x * 2.2,
      headY: 0,
      earL: this.earL,
      earR: this.earR,
      eye: 'open',
      pupilX: this.glance.x * 3.6,
      pupilY: this.glance.y * 2.6,
      mouth: 'w',
      blink: this.blinkNow,
      armL: 'down',
      armR: 'down',
      armPhase: 0,
      footL: 0,
      footR: 0,
      footYL: 0,
      footYR: 0,
      scarfDir: 0.25,
      scarfAmp: 4,
      scarfSpeed: 3,
      tailAmp: 6,
      tailSpeed: 3,
      tailLift: 0,
      reelSpin: 0,
      sweat: false,
      speedLines: false,
      showZzz: false,
      flagWave: 0,
    };

    if (anim === 'idle') {
      p.bodySY = 1 + Math.sin(t * 1.9) * 0.016;
      p.bodySX = 1 - Math.sin(t * 1.9) * 0.01;
      p.headY = Math.sin(t * 1.9 - 0.4) * 1.4;
      p.mouth = 'w';
    } else if (anim === 'look') {
      p.bodySY = 1 + Math.sin(t * 1.9) * 0.016;
      p.headY = Math.sin(t * 1.9 - 0.4) * 1.4;
      p.headTilt = this.headTilt * 1.25;
      p.mouth = 'smile';
      p.eye = 'open';
      p.earL = this.earL - 0.05;
      p.earR = this.earR + 0.05;
    } else if (anim === 'run') {
      const ph = t * 7.2 * s;
      const bounce = Math.abs(Math.sin(ph));
      p.bodyY = -bounce * 5;
      p.bodyTilt = 0.1 + Math.sin(ph * 0.5) * 0.015;
      p.bodySY = 1 + bounce * 0.03;
      p.bodySX = 1 - bounce * 0.02;
      const step = Math.sin(ph);
      p.footL = step * 13;
      p.footR = -step * 13;
      p.footYL = -Math.max(0, Math.cos(ph)) * 6;
      p.footYR = -Math.max(0, -Math.cos(ph)) * 6;
      p.armPhase = ph;
      p.armL = 'swing';
      p.armR = 'swing';
      p.headY = -bounce * 1.5;
      p.headTilt = this.headTilt;
      p.eye = 'focus';
      p.mouth = 'open';
      p.scarfDir = 0.95;
      p.scarfAmp = 9;
      p.scarfSpeed = 13 * s;
      p.tailAmp = 12;
      p.tailSpeed = 12 * s;
      p.tailLift = -12;
      p.speedLines = true;
      p.sweat = Math.sin(t * 1.3) > 0.7;
    } else if (anim === 'nap') {
      const nod = Math.sin(t * 1.25);
      p.bodyY = 4;
      p.bodySY = 0.95 + Math.sin(t * 1.2) * 0.02;
      p.bodySX = 1.05 - Math.sin(t * 1.2) * 0.015;
      p.headY = 6 + Math.max(0, nod) * 4;
      p.headTilt = this.headTilt;
      p.eye = 'closed';
      p.mouth = 'sleep';
      p.armL = 'tuck';
      p.armR = 'tuck';
      p.scarfDir = -0.15;
      p.scarfAmp = 2;
      p.scarfSpeed = 1.4;
      p.tailAmp = 3;
      p.tailSpeed = 1.2;
      p.tailLift = 6;
      p.showZzz = true;
      p.reelSpin = t * 0.4;
    } else if (anim === 'reel') {
      const sw = Math.sin(t * 3.2);
      p.bodyTilt = sw * 0.03;
      p.headTilt = this.headTilt + 0.12;
      p.headX = 3;
      p.eye = 'wide';
      p.pupilX = Math.sin(t * 4.2) * 4.2;
      p.pupilY = Math.cos(t * 3.1) * 1.6;
      p.mouth = 'o';
      p.armR = 'scratch';
      p.armL = 'down';
      p.sweat = true;
      p.tailAmp = 7;
      p.tailSpeed = 4;
      p.reelSpin = t * 5.2;
      p.scarfDir = 0.2 + sw * 0.2;
      p.scarfAmp = 5;
    } else if (anim === 'grab') {
      const pull = Math.sin(t * 5);
      p.bodyTilt = 0.05;
      p.bodyY = 2 - Math.abs(pull) * 2;
      p.headTilt = -0.04 + this.headTilt * 0.4;
      p.eye = 'wide';
      p.pupilX = this.glance.x * 3.2;
      p.mouth = 'o';
      p.armL = 'hold';
      p.armR = 'hold';
      p.footL = -6;
      p.footR = 6;
      p.scarfDir = 0.55;
      p.scarfAmp = 7;
      p.scarfSpeed = 8;
      p.tailAmp = 10;
      p.tailSpeed = 8;
      p.sweat = true;
    } else if (anim === 'cheer') {
      const ph = t * 6.2;
      const up = Math.max(0, Math.sin(ph));
      p.bodyY = -up * 14;
      p.bodySY = 1 + up * 0.04;
      p.bodySX = 1 - up * 0.03;
      p.headTilt = this.headTilt + Math.sin(ph * 0.5) * 0.1;
      p.eye = 'happy';
      p.mouth = 'open';
      p.armL = 'up';
      p.armR = 'flag';
      p.flagWave = ph;
      p.footL = -4;
      p.footR = 4;
      p.footYL = -up * 4;
      p.footYR = -up * 4;
      p.scarfDir = 0.4 + Math.sin(ph) * 0.3;
      p.scarfAmp = 9;
      p.scarfSpeed = 6;
      p.tailAmp = 11;
      p.tailSpeed = 7;
      p.tailLift = -6;
    } else if (anim === 'beat') {
      const ph = t * 3.6;
      const k = Math.abs(Math.sin(ph));
      p.bodyTilt = Math.sin(ph) * 0.06;
      p.bodyY = -k * 3;
      p.bodySY = 1 + k * 0.025;
      p.headTilt = this.headTilt + Math.sin(ph) * 0.12;
      p.headY = -k * 2;
      p.eye = 'happy';
      p.mouth = 'smile';
      p.armL = 'beatL';
      p.armR = 'beatR';
      p.beat = ph;
      p.scarfDir = 0.3 + Math.sin(ph) * 0.25;
      p.scarfAmp = 5;
      p.scarfSpeed = 4;
      p.tailAmp = 8;
      p.tailSpeed = 3.6;
      p.footL = -8;
      p.footR = 8;
    }

    // reaction overrides (wave hello / emote)
    if (this.reactType === 'wave') {
      const k = Math.sin(this.reactT * 13);
      p.armR = 'wave';
      p.armWave = k;
      p.eye = p.eye === 'closed' ? p.eye : 'happy';
      p.mouth = 'open';
      p.headTilt += k * 0.06;
    } else if (this.reactType === 'hop') {
      p.bodySY = 1.03;
      p.eye = 'happy';
      p.mouth = 'open';
    } else if (this.reactType === 'spark') {
      p.eye = 'happy';
      p.mouth = 'open';
    }

    if (this.squash) {
      p.bodySY *= 1 - this.squash * 0.08;
      p.bodySX *= 1 + this.squash * 0.06;
    }
    return p;
  }

  // ---------- parts ----------------------------------------------------
  drawShadow(ctx, p) {
    const lift = Math.max(0, -p.bodyY) * 0.5;
    const k = 1 - clamp(lift / 30, 0, 0.4);
    ctx.save();
    ctx.fillStyle = 'rgba(8, 4, 14, 0.34)';
    ell(ctx, p.bodyTilt * -60, 6, 62 * k, 10 * k);
    ctx.fill();
    ctx.restore();
  }

  drawFxBack(ctx, p, anim, t) {
    if (p.speedLines) {
      ctx.save();
      ctx.lineCap = 'round';
      for (let i = 0; i < 4; i++) {
        const life = ((t * 3.4 + i * 0.27) % 1);
        const y = -118 + i * 26 + Math.sin(i * 7) * 6;
        const len = 26 + i * 7;
        const x = -66 - life * 46;
        const a = Math.sin(life * Math.PI) * 0.65;
        ctx.strokeStyle = i % 2 === 0 ? `rgba(255, 224, 138, ${a})` : `rgba(248, 233, 207, ${a * 0.8})`;
        ctx.lineWidth = 3.2 - i * 0.4;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + len, y);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  holeFill(ctx, color) {
    if (this.opts.holeMode === 'clear') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = '#000';
    } else {
      ctx.fillStyle = color || this.opts.holeColor || '#1A1324';
    }
  }

  /** Curved film-strip tail (the signature). Base at right hip, flows out and up. */
  drawTail(ctx, p, anim, t) {
    const n = 11;
    const pts = [];
    const baseX = 34;
    const baseY = -30 + p.bodyY * 0.6;
    const dirX = anim === 'run' || anim === 'grab' || anim === 'cheer' ? -1 : 1; // stream behind when moving
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const wave = Math.sin(t * p.tailSpeed - i * 0.62) * p.tailAmp * u;
      let x, y;
      if (dirX > 0) {
        // curls out to the right then up, like the poster art
        x = baseX + u * 74 + Math.sin(u * Math.PI) * 8;
        y = baseY - u * 46 + Math.sin(u * Math.PI * 0.9) * 18 + wave * 0.35 + p.tailLift * u;
        x += wave * 0.22;
      } else {
        x = baseX - 10 - u * 78;
        y = baseY - u * 18 + Math.sin(u * Math.PI * 1.1) * 14 + wave * 0.8 + p.tailLift * 0.4 * u;
      }
      pts.push({ x: x * (dirX > 0 ? 1 : 1), y });
    }
    // normals
    const normals = [];
    for (let i = 0; i <= n; i++) {
      const a = pts[Math.max(0, i - 1)];
      const b = pts[Math.min(n, i + 1)];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      normals.push({ x: -dy / len, y: dx / len });
    }
    const halfW = (u) => 9.5 - u * 1.2;
    const pathStrip = (shrink) => {
      ctx.beginPath();
      for (let i = 0; i <= n; i++) {
        const hw = Math.max(1, halfW(i / n) - shrink);
        const px = pts[i].x + normals[i].x * hw;
        const py = pts[i].y + normals[i].y * hw;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      for (let i = n; i >= 0; i--) {
        const hw = Math.max(1, halfW(i / n) - shrink);
        ctx.lineTo(pts[i].x - normals[i].x * hw, pts[i].y - normals[i].y * hw);
      }
      ctx.closePath();
    };
    ctx.save();
    // strip body (deep amber edge + bright core)
    pathStrip(0);
    ctx.fillStyle = C.amberDeep;
    ctx.fill();
    pathStrip(1.6);
    const grad = ctx.createLinearGradient(baseX, baseY - 50, baseX + 70, baseY + 10);
    grad.addColorStop(0, '#FFC94D');
    grad.addColorStop(1, C.amber);
    ctx.fillStyle = grad;
    ctx.fill();

    // perforation holes along both edges + tiny frame glyphs
    for (const side of [-1, 1]) {
      for (let i = 1; i < n; i++) {
        const u = i / n;
        const off = side * (halfW(u) - 3.1);
        const cx = pts[i].x + normals[i].x * off;
        const cy = pts[i].y + normals[i].y * off;
        const ang = Math.atan2(normals[i].y, normals[i].x);
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(ang);
        this.holeFill(ctx);
        rr(ctx, -1.9, -1.9, 3.8, 3.8, 1.1);
        ctx.fill();
        ctx.restore();
      }
    }
    // frame glyphs: alternating mini cat heads / play marks
    for (let i = 2; i < n - 1; i += 2) {
      const cx = lerp(pts[i].x, pts[i + 1].x, 0.5);
      const cy = lerp(pts[i].y, pts[i + 1].y, 0.5);
      const ang = Math.atan2(pts[i + 1].y - pts[i].y, pts[i + 1].x - pts[i].x);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(ang);
      ctx.fillStyle = 'rgba(74, 43, 32, 0.78)';
      if (i % 4 === 0) {
        // mini cat head
        ctx.beginPath();
        ctx.arc(0, 0.4, 2.9, 0, TAU);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(-3, -1.4);
        ctx.lineTo(-2.6, -4);
        ctx.lineTo(-0.6, -2.3);
        ctx.moveTo(3, -1.4);
        ctx.lineTo(2.6, -4);
        ctx.lineTo(0.6, -2.3);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(-2.2, -2.8);
        ctx.lineTo(2.6, 0);
        ctx.lineTo(-2.2, 2.8);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  bodyPath(ctx) {
    ctx.beginPath();
    ctx.moveTo(-34, -116);
    ctx.bezierCurveTo(-56, -104, -62, -76, -60, -48);
    ctx.bezierCurveTo(-58, -18, -34, 2, 0, 2);
    ctx.bezierCurveTo(34, 2, 58, -18, 60, -48);
    ctx.bezierCurveTo(62, -76, 56, -104, 34, -116);
    ctx.closePath();
  }

  drawBody(ctx, p, anim, t) {
    ctx.save();
    ctx.translate(0, p.bodyY);
    ctx.translate(0, 0);
    const pivotY = -8;
    ctx.translate(0, pivotY);
    ctx.rotate(p.bodyTilt);
    ctx.scale(p.bodySX, p.bodySY);
    ctx.translate(0, -pivotY);

    // legs/body base
    this.bodyPath(ctx);
    const g = ctx.createLinearGradient(-50, -110, 46, 4);
    g.addColorStop(0, C.creamHi);
    g.addColorStop(0.45, C.cream);
    g.addColorStop(1, C.creamShade);
    ctx.fillStyle = g;
    ctx.fill();
    // soft underside shadow
    ctx.save();
    this.bodyPath(ctx);
    ctx.clip();
    const sh = ctx.createLinearGradient(0, -40, 0, 6);
    sh.addColorStop(0, 'rgba(207, 169, 127, 0)');
    sh.addColorStop(1, 'rgba(168, 122, 82, 0.38)');
    ctx.fillStyle = sh;
    ctx.fillRect(-70, -50, 140, 60);
    // warm rim light on the left
    const rim = ctx.createLinearGradient(-62, 0, -30, 0);
    rim.addColorStop(0, 'rgba(255, 190, 90, 0.35)');
    rim.addColorStop(1, 'rgba(255, 190, 90, 0)');
    ctx.fillStyle = rim;
    ctx.fillRect(-66, -112, 40, 118);
    ctx.restore();

    ctx.restore();
  }

  drawFeet(ctx, p) {
    ctx.save();
    ctx.translate(0, p.bodyY * 0.35);
    for (const side of [-1, 1]) {
      const fx = side * 26 + (side < 0 ? p.footL : p.footR);
      const fy = 2 + (side < 0 ? p.footYL : p.footYR);
      ctx.save();
      ctx.translate(fx, fy);
      ctx.fillStyle = C.cocoa;
      ell(ctx, 0, 0, 16, 9.5);
      ctx.fill();
      ctx.fillStyle = C.cocoaMid;
      ell(ctx, -side * 3, -2.4, 8, 3.6);
      ctx.fill();
      // toe beans
      ctx.fillStyle = C.creamDeep;
      for (let i = -1; i <= 1; i++) {
        ell(ctx, i * 5 - side * 2, 1.6, 1.9, 2.4);
        ctx.fill();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  drawBelly(ctx, p, anim, t) {
    ctx.save();
    ctx.translate(0, p.bodyY);
    const bx = 0;
    const by = -42;
    const pulse = anim === 'beat' ? 1 + Math.abs(Math.sin(p.beat)) * 0.16 : 1 + Math.sin(t * 2.2) * 0.04;
    ctx.save();
    ctx.shadowColor = 'rgba(255, 178, 36, 0.85)';
    ctx.shadowBlur = 13 * pulse;
    ctx.fillStyle = C.amber;
    ctx.beginPath();
    const r = 15 * pulse;
    ctx.moveTo(bx - r * 0.62, by - r * 0.86);
    ctx.quadraticCurveTo(bx - r * 0.86, by - r * 0.98, bx - r * 0.7, by - r * 0.52);
    ctx.lineTo(bx - r * 0.28, by + r * 0.72);
    ctx.quadraticCurveTo(bx, by + r * 1.1, bx + r * 0.28, by + r * 0.72);
    ctx.lineTo(bx + r * 0.7, by - r * 0.52);
    ctx.quadraticCurveTo(bx + r * 0.86, by - r * 0.98, bx + r * 0.62, by - r * 0.86);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    // inner highlight
    ctx.fillStyle = C.amberHi;
    ctx.beginPath();
    ctx.moveTo(bx - r * 0.34, by - r * 0.42);
    ctx.lineTo(bx + r * 0.32, by - r * 0.02);
    ctx.lineTo(bx - r * 0.16, by + r * 0.42);
    ctx.closePath();
    ctx.globalAlpha = 0.75;
    ctx.fill();
    ctx.globalAlpha = 1;

    // beat ripple ring
    if (anim === 'beat') {
      const k = (p.beat / Math.PI) % 1;
      ctx.strokeStyle = `rgba(255, 178, 36, ${0.55 * (1 - k)})`;
      ctx.lineWidth = 2.4;
      ell(ctx, bx, by, 20 + k * 22, 20 + k * 22);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawScarf(ctx, p, anim, t) {
    ctx.save();
    ctx.translate(0, p.bodyY * 0.7);
    // trailing end (behind the neck band, flows to one side)
    const dir = p.scarfDir >= 0 ? 1 : -1;
    const sx = dir > 0 ? 34 : -34;
    const sy = -104;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(dir * (0.25 + p.scarfDir * 0.55));
    const len = 46;
    for (let seg = 0; seg < 3; seg++) {
      const w1 = 15 - seg * 2;
      const x0 = seg * (len / 3);
      const x1 = x0 + len / 3 + 4;
      const wave = Math.sin(t * p.scarfSpeed - seg * 1.1) * p.scarfAmp * 0.55;
      const y0 = Math.sin(t * p.scarfSpeed - seg * 1.1 + 0.6) * p.scarfAmp * 0.35;
      const y1 = Math.sin(t * p.scarfSpeed - (seg + 1) * 1.1) * p.scarfAmp * 0.55;
      ctx.beginPath();
      ctx.moveTo(x0, y0 - w1 / 2);
      ctx.quadraticCurveTo((x0 + x1) / 2, (y0 + y1) / 2 - w1 / 2 + wave * 0.3, x1, y1 - (w1 - 2) / 2);
      ctx.lineTo(x1, y1 + (w1 - 2) / 2);
      ctx.quadraticCurveTo((x0 + x1) / 2, (y0 + y1) / 2 + w1 / 2 + wave * 0.3, x0, y0 + w1 / 2);
      ctx.closePath();
      ctx.fillStyle = seg === 0 ? C.tomato : seg === 1 ? '#E04430' : C.tomatoDark;
      ctx.fill();
    }
    // fringe
    ctx.strokeStyle = C.tomatoDark;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    for (let i = -2; i <= 2; i++) {
      const fx = len + 4;
      const fy = i * 2.6 + Math.sin(t * p.scarfSpeed - 3.2) * p.scarfAmp * 0.5;
      ctx.beginPath();
      ctx.moveTo(fx, fy);
      ctx.lineTo(fx + 7, fy + i * 0.6);
      ctx.stroke();
    }
    ctx.restore();

    // neck band
    ctx.save();
    ctx.translate(0, -106);
    ctx.beginPath();
    ctx.moveTo(-46, -6);
    ctx.quadraticCurveTo(0, 14, 46, -6);
    ctx.lineTo(45, 8);
    ctx.quadraticCurveTo(0, 26, -45, 8);
    ctx.closePath();
    const g = ctx.createLinearGradient(0, -10, 0, 24);
    g.addColorStop(0, C.tomatoHi);
    g.addColorStop(0.35, C.tomato);
    g.addColorStop(1, C.tomatoDark);
    ctx.fillStyle = g;
    ctx.fill();
    // fold line
    ctx.strokeStyle = 'rgba(120, 30, 20, 0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-30, 3);
    ctx.quadraticCurveTo(0, 16, 32, 2);
    ctx.stroke();
    // knot
    ctx.fillStyle = C.tomatoDark;
    ell(ctx, dir * 36, 2, 9, 8);
    ctx.fill();
    ctx.fillStyle = C.tomato;
    ell(ctx, dir * 36, 0, 7, 6);
    ctx.fill();
    ctx.restore();
    ctx.restore();
  }

  drawEar(ctx, side, rot) {
    // local: origin at ear base on the head rim
    ctx.save();
    ctx.translate(side * 42, -36);
    ctx.rotate(rot * side + side * 0.14);
    const cx = side * 6;
    const cy = -20;
    // disc
    ctx.fillStyle = C.cocoaDark;
    ell(ctx, cx, cy + 2, 28, 28);
    ctx.fill();
    ctx.fillStyle = C.cocoa;
    ell(ctx, cx, cy, 26.5, 26.5);
    ctx.fill();
    // ring highlight
    ctx.strokeStyle = C.cocoaMid;
    ctx.lineWidth = 2.6;
    ell(ctx, cx, cy, 21.5, 21.5);
    ctx.stroke();
    // centre hub + spokes
    ctx.fillStyle = C.cocoaMid;
    for (let i = 0; i < 5; i++) {
      const a = -Math.PI / 2 + (i * TAU) / 5 + 0.25 * side;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a - 0.16) * 13, cy + Math.sin(a - 0.16) * 13);
      ctx.lineTo(cx + Math.cos(a + 0.16) * 13, cy + Math.sin(a + 0.16) * 13);
      ctx.lineTo(cx + Math.cos(a + 0.12) * 7, cy + Math.sin(a + 0.12) * 7);
      ctx.lineTo(cx + Math.cos(a - 0.12) * 7, cy + Math.sin(a - 0.12) * 7);
      ctx.closePath();
      ctx.fill();
    }
    // reel holes (transparent)
    this.holeFill(ctx);
    for (let i = 0; i < 5; i++) {
      const a = -Math.PI / 2 + (i * TAU) / 5 + 0.25 * side;
      ell(ctx, cx + Math.cos(a) * 15, cy + Math.sin(a) * 15, 4.6, 4.6);
      ctx.fill();
    }
    ell(ctx, cx, cy, 4.2, 4.2);
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
    ctx.restore();
  }

  drawHead(ctx, p, anim, t) {
    ctx.save();
    // head pivot at the neck
    ctx.translate(0, p.bodyY * 0.85 + p.headY);
    ctx.translate(p.headX, -124);
    ctx.rotate(p.headTilt);
    ctx.translate(0, 124);

    // ears behind head
    this.drawEar(ctx, -1, p.earL);
    this.drawEar(ctx, 1, p.earR);

    // head shape
    const g = ctx.createRadialGradient(-16, -156, 6, 0, -134, 62);
    g.addColorStop(0, C.creamHi);
    g.addColorStop(0.55, C.cream);
    g.addColorStop(1, C.creamShade);
    ctx.fillStyle = g;
    ell(ctx, 0, -136, 53, 50);
    ctx.fill();
    // cheek fluff
    ctx.fillStyle = C.cream;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * 46, -124);
      ctx.quadraticCurveTo(side * 64, -116, side * 50, -106);
      ctx.quadraticCurveTo(side * 58, -100, side * 42, -96);
      ctx.closePath();
      ctx.fill();
    }

    this.drawFace(ctx, p, anim, t);
    this.drawBeret(ctx, p, t);
    ctx.restore();
  }

  drawFace(ctx, p, anim, t) {
    const blink = clamp(p.blink, 0, 1);
    const eyeY = -138;
    const eyeX = 21;

    // blush
    ctx.save();
    ctx.fillStyle = 'rgba(245, 141, 120, 0.55)';
    ell(ctx, -38, -118, 9.5, 5.4);
    ctx.fill();
    ell(ctx, 38, -118, 9.5, 5.4);
    ctx.fill();
    ctx.restore();

    // eyes
    for (const side of [-1, 1]) {
      const ex = side * eyeX;
      ctx.save();
      ctx.translate(ex, eyeY);
      if (p.eye === 'happy') {
        ctx.strokeStyle = C.eyeDark;
        ctx.lineWidth = 4.2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(0, 4, 9.5, Math.PI * 1.12, Math.PI * 1.88);
        ctx.stroke();
      } else if (p.eye === 'closed') {
        ctx.strokeStyle = C.eyeDark;
        ctx.lineWidth = 3.8;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(0, -3, 9.5, Math.PI * 0.14, Math.PI * 0.86);
        ctx.stroke();
        // tiny lashes
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(side * 9, 0);
        ctx.lineTo(side * 12, 2);
        ctx.stroke();
      } else {
        const wide = p.eye === 'wide' ? 1.12 : 1;
        const focus = p.eye === 'focus' ? 0.88 : 1;
        const rx = 10.6 * wide;
        const ry = 13.2 * wide * focus * (1 - blink * 0.94);
        // eye white glint rim
        ell(ctx, 0, 0, rx + 1.2, ry + 1.2);
        ctx.fillStyle = 'rgba(255, 248, 236, 0.55)';
        ctx.fill();
        const eg = ctx.createLinearGradient(0, -ry, 0, ry);
        eg.addColorStop(0, C.eyeDark);
        eg.addColorStop(0.58, C.eyeDark);
        eg.addColorStop(1, C.eyeMid);
        ctx.fillStyle = eg;
        ell(ctx, 0, 0, rx, ry);
        ctx.fill();
        if (ry > 4) {
          // amber iris glow at the bottom
          ctx.save();
          ell(ctx, 0, 0, rx, ry);
          ctx.clip();
          const ig = ctx.createRadialGradient(p.pupilX * 0.4, ry * 0.55, 1, p.pupilX * 0.4, ry * 0.55, rx * 1.3);
          ig.addColorStop(0, 'rgba(255, 178, 36, 0.95)');
          ig.addColorStop(1, 'rgba(255, 178, 36, 0)');
          ctx.fillStyle = ig;
          ctx.fillRect(-rx, -ry, rx * 2, ry * 2);
          // pupil
          ctx.fillStyle = 'rgba(20, 8, 24, 0.72)';
          ell(ctx, p.pupilX, p.pupilY + 1, rx * 0.46, ry * 0.46);
          ctx.fill();
          ctx.restore();
          // highlights
          ctx.fillStyle = C.white;
          ell(ctx, p.pupilX * 0.3 - 3.6, p.pupilY * 0.3 - ry * 0.36, 3.3 * wide, 3.9 * wide);
          ctx.fill();
          ctx.fillStyle = 'rgba(255, 248, 236, 0.85)';
          ell(ctx, p.pupilX * 0.3 + 3.8, p.pupilY * 0.3 + ry * 0.28, 1.7, 1.9);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    // mouth
    ctx.save();
    ctx.translate(0, -120);
    ctx.strokeStyle = C.mouth;
    ctx.fillStyle = C.mouth;
    ctx.lineWidth = 2.8;
    ctx.lineCap = 'round';
    if (p.mouth === 'w') {
      ctx.beginPath();
      ctx.arc(-4, -1, 4.2, 0.15, Math.PI - 0.35);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(4, -1, 4.2, 0.35, Math.PI - 0.15);
      ctx.stroke();
    } else if (p.mouth === 'smile') {
      ctx.beginPath();
      ctx.arc(0, -4, 7.5, 0.28, Math.PI - 0.28);
      ctx.stroke();
    } else if (p.mouth === 'open') {
      ctx.beginPath();
      ctx.moveTo(-8, -2);
      ctx.quadraticCurveTo(0, 2, 8, -2);
      ctx.quadraticCurveTo(6, 10, 0, 10.5);
      ctx.quadraticCurveTo(-6, 10, -8, -2);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = C.tongue;
      ctx.beginPath();
      ctx.ellipse(0, 6.2, 4.6, 3.2, 0, Math.PI, TAU);
      ctx.fill();
    } else if (p.mouth === 'o') {
      ell(ctx, 0, 3, 3.6, 4.6);
      ctx.fill();
    } else if (p.mouth === 'sleep') {
      ctx.beginPath();
      ctx.ellipse(0, 2, 3.4, 2.4, 0, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  drawBeret(ctx, p, t) {
    ctx.save();
    ctx.translate(6, -168);
    ctx.rotate(-0.16 + Math.sin(t * 1.6) * 0.015);
    // underside rim
    ctx.fillStyle = C.tomatoDark;
    ell(ctx, 0, 4, 38, 12.5);
    ctx.fill();
    // dome
    const g = ctx.createLinearGradient(-20, -18, 22, 12);
    g.addColorStop(0, C.tomatoHi);
    g.addColorStop(0.45, C.tomato);
    g.addColorStop(1, C.tomatoDark);
    ctx.fillStyle = g;
    ell(ctx, 0, -2, 36, 18.5, -0.06);
    ctx.fill();
    // soft crease
    ctx.strokeStyle = 'rgba(120, 30, 20, 0.5)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-18, -6);
    ctx.quadraticCurveTo(0, -15, 20, -5);
    ctx.stroke();
    // stem
    ctx.fillStyle = C.tomatoDark;
    rr(ctx, 3, -25, 4.2, 9, 2);
    ctx.fill();
    // paw badge
    ctx.save();
    ctx.translate(18, -8);
    ctx.rotate(0.15);
    ctx.fillStyle = C.cream;
    ell(ctx, 0, 0, 7.6, 7);
    ctx.fill();
    ctx.fillStyle = C.amber;
    ell(ctx, 0, 2, 3.4, 2.7);
    ctx.fill();
    for (let i = -1; i <= 1; i++) {
      ell(ctx, i * 3.4, -2.6 + Math.abs(i) * 1.1, 1.5, 1.9);
      ctx.fill();
    }
    ctx.restore();
    ctx.restore();
  }

  drawArmsBehind(ctx, p) {
    // no-op placeholder kept for draw-order clarity
  }

  drawArm(ctx, side, mode, p, anim, t) {
    // Shoulder in body space
    const shoulder = { x: side * 44, y: -86 + p.bodyY };
    let hand = { x: side * 58, y: -48 + p.bodyY };
    let bend = { x: side * 60, y: -66 + p.bodyY };

    if (mode === 'down') {
      hand = { x: side * 57, y: -46 + p.bodyY };
      bend = { x: side * 62, y: -66 + p.bodyY };
    } else if (mode === 'tuck') {
      hand = { x: side * 34, y: -44 + p.bodyY };
      bend = { x: side * 54, y: -58 + p.bodyY };
    } else if (mode === 'swing') {
      const sw = Math.sin(p.armPhase + (side > 0 ? Math.PI : 0));
      const sw2 = Math.cos(p.armPhase + (side > 0 ? Math.PI : 0));
      hand = { x: side * 46 + sw * 10, y: -72 + p.bodyY - sw2 * 12 };
      bend = { x: side * 60, y: -78 + p.bodyY };
    } else if (mode === 'hold') {
      hand = { x: side * 24, y: -58 + p.bodyY };
      bend = { x: side * 52, y: -62 + p.bodyY };
    } else if (mode === 'up') {
      hand = { x: side * 60, y: -128 + p.bodyY + Math.sin(t * 12 + side) * 4 };
      bend = { x: side * 64, y: -104 + p.bodyY };
    } else if (mode === 'wave') {
      const k = p.armWave ?? Math.sin(t * 12);
      hand = { x: side * 62 + k * 10, y: -132 + p.bodyY };
      bend = { x: side * 66, y: -106 + p.bodyY };
    } else if (mode === 'scratch') {
      hand = { x: side * 36, y: -134 + p.bodyY + Math.sin(t * 9) * 3 };
      bend = { x: side * 64, y: -112 + p.bodyY };
    } else if (mode === 'flag') {
      hand = { x: side * 56, y: -118 + p.bodyY };
      bend = { x: side * 64, y: -98 + p.bodyY };
    } else if (mode === 'beatL' || mode === 'beatR') {
      const k = Math.abs(Math.sin(p.beat));
      const tap = 1 - k;
      hand = { x: side * 30 - side * tap * 6, y: -62 + p.bodyY - (1 - tap) * 8 };
      bend = { x: side * 56, y: -74 + p.bodyY };
    }

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // limb capsule
    const drawLimb = (w, color) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(shoulder.x, shoulder.y);
      ctx.quadraticCurveTo(bend.x, bend.y, hand.x, hand.y);
      ctx.stroke();
    };
    drawLimb(19, C.creamDeep);
    drawLimb(16.5, C.cream);
    // paw
    const gx = hand.x;
    const gy = hand.y;
    ctx.fillStyle = C.cocoaDark;
    ell(ctx, gx, gy + 1.2, 11.5, 11);
    ctx.fill();
    ctx.fillStyle = C.cocoa;
    ell(ctx, gx, gy, 10.6, 10);
    ctx.fill();
    // paw pad
    ctx.fillStyle = C.creamDeep;
    ell(ctx, gx, gy + 1.8, 4.6, 3.8);
    ctx.fill();
    for (let i = -1; i <= 1; i++) {
      ell(ctx, gx + i * 4.4, gy - 3.4 + Math.abs(i) * 1.4, 1.9, 2.3);
      ctx.fill();
    }
    ctx.restore();
  }

  drawArmsFront(ctx, p, anim, t) {
    this.drawArm(ctx, -1, p.armL, p, anim, t);
    this.drawArm(ctx, 1, p.armR, p, anim, t);
  }

  drawProp(ctx, p, anim, t) {
    ctx.save();
    ctx.translate(0, p.bodyY);
    if (p.armR === 'flag') {
      // little amber play-flag
      ctx.save();
      ctx.translate(58, -120);
      ctx.rotate(0.16 + Math.sin(p.flagWave) * 0.12);
      ctx.strokeStyle = C.cream;
      ctx.lineWidth = 3.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0, 14);
      ctx.lineTo(0, -62);
      ctx.stroke();
      ctx.fillStyle = C.amber;
      ctx.beginPath();
      ctx.moveTo(2, -60);
      ctx.quadraticCurveTo(24, -58 + Math.sin(p.flagWave * 2) * 4, 44, -50 + Math.sin(p.flagWave * 2 + 1) * 4);
      ctx.quadraticCurveTo(26, -40, 2, -34);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = C.ink;
      ctx.beginPath();
      ctx.moveTo(12, -53);
      ctx.lineTo(26, -47);
      ctx.lineTo(12, -41);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    if (anim === 'reel') {
      // spinning film reel above the head
      ctx.save();
      ctx.translate(-2, -206 + Math.sin(t * 3.2) * 3);
      ctx.rotate(p.reelSpin);
      ctx.fillStyle = C.cocoaDark;
      ell(ctx, 0, 0, 21, 21);
      ctx.fill();
      ctx.fillStyle = C.cocoa;
      ell(ctx, 0, 0, 19, 19);
      ctx.fill();
      ctx.strokeStyle = C.cocoaMid;
      ctx.lineWidth = 2;
      ell(ctx, 0, 0, 14, 14);
      ctx.stroke();
      this.holeFill(ctx);
      for (let i = 0; i < 5; i++) {
        const a = (i * TAU) / 5;
        ell(ctx, Math.cos(a) * 10, Math.sin(a) * 10, 3.6, 3.6);
        ctx.fill();
      }
      ell(ctx, 0, 0, 3.2, 3.2);
      ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
      ctx.restore();
    }
    if (anim === 'beat') {
      // two little drumsticks in the paws
      const drawStick = (side) => {
        const k = 1 - Math.abs(Math.sin(p.beat));
        const hx = side * 30 - side * (1 - k) * 6;
        const hy = -62 - (1 - (1 - k)) * 0;
        ctx.save();
        ctx.translate(hx, hy + k * 4);
        ctx.rotate(side * (0.55 - k * 0.35));
        ctx.strokeStyle = C.creamDeep;
        ctx.lineWidth = 3.4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(-side * 16, 16);
        ctx.stroke();
        ctx.fillStyle = C.amber;
        ell(ctx, -side * 17, 17, 4.4, 4.4);
        ctx.fill();
        ctx.restore();
      };
      drawStick(-1);
      drawStick(1);
    }
    ctx.restore();
  }

  drawFxFront(ctx, p, anim, t) {
    if (p.sweat) {
      ctx.save();
      ctx.translate(46, -150 + Math.sin(t * 5) * 2);
      ctx.fillStyle = C.sweat;
      ctx.beginPath();
      ctx.moveTo(0, -7);
      ctx.quadraticCurveTo(6, 1, 0, 6);
      ctx.quadraticCurveTo(-6, 1, 0, -7);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ell(ctx, -1.4, 1.4, 1.5, 2);
      ctx.fill();
      ctx.restore();
    }
    if (p.showZzz) {
      ctx.save();
      ctx.fillStyle = C.cream;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = 0; i < 3; i++) {
        const life = (t * 0.45 + i * 0.33) % 1;
        const alpha = Math.sin(life * Math.PI) * 0.9;
        const x = 40 + life * 30 + Math.sin(life * 6 + i) * 4;
        const y = -152 - life * 46;
        const size = 12 + life * 10 + i * 2;
        ctx.globalAlpha = alpha;
        ctx.font = `700 ${size}px "JetBrains Mono", monospace`;
        ctx.fillText('z', x, y);
      }
      ctx.restore();
    }
  }

  drawParticles(ctx) {
    for (const pt of this.particles) {
      const k = pt.age / pt.life;
      const alpha = k < 0.7 ? 1 : Math.max(0, 1 - (k - 0.7) / 0.3);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(pt.x, pt.y);
      ctx.rotate(pt.rot);
      if (pt.kind === 'confetti') {
        ctx.fillStyle = pt.color;
        rr(ctx, -pt.size / 2, -pt.size / 4, pt.size, pt.size * 0.55, 1.2);
        ctx.fill();
      } else if (pt.kind === 'star') {
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        for (let i = 0; i < 5; i++) {
          const a = -Math.PI / 2 + (i * TAU) / 5;
          const r1 = pt.size;
          const r2 = pt.size * 0.45;
          ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
          ctx.lineTo(Math.cos(a + TAU / 10) * r2, Math.sin(a + TAU / 10) * r2);
        }
        ctx.closePath();
        ctx.fill();
      } else if (pt.kind === 'dust') {
        ctx.fillStyle = pt.color;
        ctx.globalAlpha = alpha * 0.55;
        ell(ctx, 0, 0, pt.size * (0.6 + k), pt.size * (0.5 + k * 0.7));
        ctx.fill();
      } else if (pt.kind === 'drop') {
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.moveTo(0, -pt.size);
        ctx.quadraticCurveTo(pt.size, 0, 0, pt.size);
        ctx.quadraticCurveTo(-pt.size, 0, 0, -pt.size);
        ctx.fill();
      } else if (pt.kind === 'note') {
        ctx.fillStyle = pt.color;
        ctx.font = `700 ${pt.size}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('♪', 0, 0);
      }
      ctx.restore();
    }
  }
}