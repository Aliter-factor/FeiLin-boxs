// Fill Node globals that the reused main-process services (cheerio/http/Buffer) expect.
import { Buffer as NodeBuffer } from 'buffer';

// 旧版 Android System WebView（Chrome 49~70）缺少的少量现代 API，兜底后再加载业务代码
if (typeof Array.prototype.flat !== 'function') {
  Object.defineProperty(Array.prototype, 'flat', {
    configurable: true,
    writable: true,
    value(depth) {
      const d = depth === undefined ? 1 : Number(depth) || 0;
      const out = [];
      const walk = (arr, left) => {
        for (let i = 0; i < arr.length; i++) {
          const v = arr[i];
          if (left > 0 && Array.isArray(v)) walk(v, left - 1);
          else out.push(v);
        }
      };
      walk(this, d > 0 ? d : 0);
      return out;
    },
  });
}
if (typeof Array.prototype.flatMap !== 'function') {
  Object.defineProperty(Array.prototype, 'flatMap', {
    configurable: true,
    writable: true,
    value(fn, thisArg) {
      return this.map((v, i) => fn.call(thisArg, v, i, this)).flat(1);
    },
  });
}
if (typeof Object.fromEntries !== 'function') {
  Object.fromEntries = (iterable) => {
    const out = {};
    if (!iterable) return out;
    if (typeof iterable[Symbol.iterator] === 'function') {
      for (const pair of iterable) {
        if (pair && pair.length >= 2) out[pair[0]] = pair[1];
      }
    } else {
      Object.keys(iterable).forEach((k) => {
        out[k] = iterable[k];
      });
    }
    return out;
  };
}
if (typeof String.prototype.matchAll !== 'function') {
  Object.defineProperty(String.prototype, 'matchAll', {
    configurable: true,
    writable: true,
    value(re) {
      const src = this;
      const flags = re.flags.includes('g') ? re.flags : re.flags + 'g';
      const rx = new RegExp(re.source, flags);
      const out = [];
      let m;
      while ((m = rx.exec(src))) {
        out.push(m);
        if (m[0] === '') rx.lastIndex++;
      }
      return out[Symbol.iterator]();
    },
  });
}
if (typeof Promise.allSettled !== 'function') {
  Promise.allSettled = (list) =>
    Promise.all(
      Array.from(list || []).map((p) =>
        Promise.resolve(p).then(
          (value) => ({ status: 'fulfilled', value }),
          (reason) => ({ status: 'rejected', reason })
        )
      )
    );
}

if (typeof globalThis === 'undefined' && typeof window !== 'undefined') {
  try {
    window.globalThis = window;
  } catch {
    /* ignore */
  }
}
const global = typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : self;
const process = {
  env: { NODE_ENV: 'production' },
  platform: 'android',
  version: '',
  versions: {},
  cwd: () => '/',
  nextTick: (fn, ...args) => Promise.resolve().then(() => fn(...args)),
};

export { NodeBuffer as Buffer, global, process };