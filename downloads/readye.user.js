// ==UserScript==
// @name         readye · 阅染
// @namespace    https://github.com/n063h/readye
// @version      0.7.0
// @updateURL    https://n063h.github.io/readye-releases/downloads/readye.meta.js
// @downloadURL  https://n063h.github.io/readye-releases/downloads/readye.user.js
// @description  已读链接标记与加密同步。打开 https://example.com/#readye 设置。
// @match        https://*/*
// @noframes
// @run-at       document-end
// @inject-into  content
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.deleteValue
// @grant        GM.listValues
// @grant        GM.xmlHttpRequest
// @grant        GM.openInTab
// @grant        GM_registerMenuCommand
// @connect      dav.jianguoyun.com
// @connect      *
// ==/UserScript==
/*!
MIT License

Copyright (c) 2023 Arjun Barrett

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
(() => {
  // userscript/profile.js
  var prefix = "readye:";
  var main = "profile";
  var copy = "profile-copy";
  var fields = ["cfg", "secret", "wrappingKey", "fallback", "rules", "shared", "policyEdit"];
  var isProfile = (k) => fields.includes(k);
  var wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  var read = (k) => GM.getValue(prefix + k, null);
  var bad = () => Error("Userscripts \u672C\u673A\u5B58\u50A8\u8BFB\u53D6\u5F02\u5E38\u3002\u8BF7\u91CD\u8BD5\uFF0C\u52FF\u6E05\u7A7A\u6570\u636E\u6216\u5220\u9664\u4E91\u7AEF\u5E93\u3002");
  function decode(raw) {
    if (typeof raw !== "string") return null;
    try {
      const p = JSON.parse(raw);
      if (!p.id || !p.data || !Array.isArray(p.data.rules) || !["deny", "allow"].includes(p.data.fallback)) return null;
      if (p.data.secret && (!Array.isArray(p.data.secret) || p.data.wrappingKey?.length !== 32 || !p.data.cfg)) return null;
      return p;
    } catch {
      return null;
    }
  }
  async function verified(k, value) {
    await GM.setValue(prefix + k, value);
    if (await read(k) !== value) throw Error("Userscripts \u672A\u80FD\u4FDD\u5B58\u8BBE\u7F6E\u3002\u8BF7\u68C0\u67E5\u811A\u672C\u6743\u9650\u53CA\u8BBE\u5907\u5B58\u50A8\u540E\u91CD\u8BD5\u3002");
  }
  var opened = false;
  var known = false;
  var chain = Promise.resolve();
  async function readProfile() {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const raw = await read(main), primary = decode(raw);
        if (primary) {
          known = true;
          opened = true;
          return primary.data;
        }
        if (attempt < 2 && (!opened || known || raw != null)) {
          await wait(attempt ? 320 : 100);
          continue;
        }
        const mirror = await read(copy), backup = decode(mirror);
        if (backup) {
          known = true;
          opened = true;
          return backup.data;
        }
        if (raw != null || mirror != null || known) throw bad();
        const values = await Promise.all(fields.map(read));
        const data = Object.fromEntries(fields.map((k, i) => [k, values[i]]).filter(([, v]) => v != null));
        if (data.secret && !data.cfg) data.cfg = { minutes: 5 };
        if (!data.secret) delete data.cfg;
        opened = true;
        return data;
      } catch (e) {
        if (attempt === 2) throw bad();
        await wait(150);
      }
    }
  }
  function writeProfile(patch, remove = []) {
    const fn = async () => {
      const prev = await readProfile();
      const data = { rules: [], fallback: "deny", ...prev, ...patch };
      for (const k of remove) delete data[k];
      if (remove.includes("secret")) delete data.wrappingKey;
      const raw = JSON.stringify({ id: crypto.randomUUID(), data });
      if (!decode(raw)) throw bad();
      if (remove.includes("secret")) await GM.deleteValue(prefix + copy);
      await verified(main, raw);
      known = true;
      await verified(copy, raw);
      for (const k of fields) if (await read(k) != null) await GM.deleteValue(prefix + k);
    };
    const task = chain.then(fn);
    chain = task.catch(() => {
    });
    return task;
  }
  async function verifyProfile() {
    const data = await readProfile();
    if (!data.secret && !data.rules?.length && !data.fallback) return false;
    const raw = await read(main);
    if (!decode(raw) || raw !== await read(copy)) await writeProfile({});
    return true;
  }

  // userscript/platform.js
  var prefix2 = "readye:";
  var get = (k) => GM.getValue(prefix2 + k, null);
  var set = (k, v) => GM.setValue(prefix2 + k, v);
  var del = (k) => GM.deleteValue(prefix2 + k);
  var bucket = (k) => /^r:[0-9a-f]{32}$/.test(k) ? "links:" + k.slice(2, 4) : k;
  function groups(keys) {
    const map = /* @__PURE__ */ new Map();
    for (const k of keys) {
      const b = bucket(k);
      if (!map.has(b)) map.set(b, []);
      map.get(b).push(k);
    }
    return map;
  }
  async function each(items, fn) {
    for (let i = 0; i < items.length; i += 12) await Promise.all(items.slice(i, i + 12).map(fn));
  }
  var storage = {
    async get(keys) {
      const output = {}, defaults2 = typeof keys === "object" && !Array.isArray(keys) ? keys : {};
      const list = typeof keys === "string" ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
      if (list.some(isProfile)) {
        const data = await readProfile();
        for (const k of list.filter(isProfile)) {
          if (k in data) output[k] = data[k];
          else if (k in defaults2) output[k] = defaults2[k];
        }
      }
      await each([...groups(list.filter((k) => !isProfile(k)))], async ([id, ks]) => {
        const entry = await get(id);
        for (const k of ks) {
          const v = id === k ? entry : entry?.[k];
          if (v != null) output[k] = v;
          else if (k in defaults2) output[k] = defaults2[k];
        }
      });
      return output;
    },
    async set(patch) {
      const keys = Object.keys(patch), profile = keys.filter(isProfile);
      if (profile.length) await writeProfile(Object.fromEntries(profile.map((k) => [k, patch[k]])));
      await each([...groups(keys.filter((k) => !isProfile(k)))], async ([id, ks]) => {
        if (!id.startsWith("links:")) return set(id, patch[id]);
        const rows = await get(id) || {};
        for (const k of ks) rows[k] = patch[k];
        await set(id, rows);
      });
    },
    async remove(keys) {
      const list = typeof keys === "string" ? [keys] : keys;
      if (list.some(isProfile)) await writeProfile({}, list.filter(isProfile));
      await each(list.filter((k) => !isProfile(k)), del);
    },
    async getKeys() {
      const keys = (await GM.listValues()).filter((k) => k.startsWith(prefix2)).map((k) => k.slice(prefix2.length));
      const result2 = keys.filter((k) => !k.startsWith("links:"));
      if (!(await get("cursor"))?.scope) await each(keys.filter((k) => k.startsWith("links:")), async (k) => result2.push(...Object.keys(await get(k) || {})));
      return result2;
    }
  };
  async function scriptKey(create2) {
    let raw = (await readProfile()).wrappingKey;
    if (!raw && create2) {
      raw = Array.from(crypto.getRandomValues(new Uint8Array(32)));
      await writeProfile({ wrappingKey: raw });
    }
    if (!raw) throw Error("\u811A\u672C\u672C\u673A\u5BC6\u94A5\u7F3A\u5931\uFF0C\u8BF7\u91CD\u65B0\u8FDE\u63A5");
    return new Uint8Array(raw);
  }
  function transport(url, options) {
    return new Promise((resolve, reject) => {
      const fail = () => reject(Error(options.method + " \u8BF7\u6C42\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5 Safari \u7684\u7F51\u7AD9\u8BBF\u95EE\u6743\u9650\u548C WebDAV \u5730\u5740"));
      const request = GM.xmlHttpRequest({
        url,
        method: options.method,
        headers: options.headers,
        timeout: 18e3,
        ...options.body ? { data: options.body.slice().buffer } : {},
        responseType: "arraybuffer",
        anonymous: true,
        onerror: fail,
        ontimeout: fail,
        onabort: fail,
        onload: (r) => {
          try {
            if (!r.status) throw Error("\u65E0\u6CD5\u83B7\u53D6 WebDAV \u72B6\u6001");
            const final = r.finalUrl || r.responseURL;
            if (final && new URL(final).origin !== new URL(url).origin) throw Error("\u8BF7\u4F7F\u7528 WebDAV \u6700\u7EC8\u5730\u5740");
            const headers = new Headers();
            for (const line of (r.responseHeaders || "").split(/\r?\n/)) {
              const pos = line.indexOf(":");
              if (pos > 0 && /^(etag|lock-token)$/i.test(line.slice(0, pos))) headers.set(line.slice(0, pos), line.slice(pos + 1).trim());
            }
            resolve({ status: r.status, ok: r.status >= 200 && r.status < 300, headers, arrayBuffer: async () => r.response });
          } catch (e) {
            reject(e);
          }
        }
      });
      request?.catch?.(fail);
    });
  }
  var records = {
    async addMissing(rows) {
      const prior = await storage.get(rows.map((x) => "r:" + x.h)), patch = {};
      let count = 0;
      for (const x of rows) {
        const k = "r:" + x.h;
        if (prior[k] || patch[k]) continue;
        patch[k] = x;
        patch["q:" + x.h] = x;
        count++;
      }
      await storage.set(patch);
      return count;
    },
    async change(h, fn) {
      const k = "r:" + h, x = fn((await storage.get(k))[k]);
      if (!x) return false;
      await storage.set({ [k]: x, ["q:" + h]: x });
      return true;
    },
    async read(hashes) {
      const rows = await storage.get(hashes.filter(Boolean).map((h) => "r:" + h));
      return hashes.map((h) => !!rows["r:" + h]?.v);
    },
    async snapshot(cursor) {
      if (cursor?.scope !== "gm128") cursor = null;
      const keys = await storage.getKeys(), dirty = keys.filter((k) => /^q:[0-9a-f]{32}$/.test(k));
      const ids = cursor ? dirty : keys.filter((k) => /^r:[0-9a-f]{32}$/.test(k));
      const local = [];
      for (let i = 0; i < ids.length; i += 2e3) local.push(...Object.values(await storage.get(ids.slice(i, i + 2e3))));
      return { scope: "gm128", cursor, local, dirty };
    },
    async apply(remote, dirty, newer2) {
      const rows = [...remote.values()];
      let received = 0;
      for (let i = 0; i < rows.length; i += 2e3) {
        const batch = rows.slice(i, i + 2e3), patch = {};
        const old = await storage.get(batch.map((x) => "r:" + x.h));
        for (const x of batch) if (newer2(x, old["r:" + x.h])) {
          patch["r:" + x.h] = x;
          received++;
        }
        if (Object.keys(patch).length) await storage.set(patch);
      }
      if (dirty.length) await storage.remove(dirty);
      return received;
    }
  };

  // policy.js
  var all = ["https://*/*", "http://*/*"];
  var labels = { allow: "\u5141\u8BB8", record: "\u4EC5\u8BB0\u5F55", deny: "\u6392\u9664" };
  var defaults = (origin2) => ({ origin: origin2, path: "/*", action: "allow", selector: "", mode: "color", color: "#174c46", autoColor: true, opacity: 55 });
  var key = (r) => r.origin + r.path;
  function parseOrigin(input) {
    const u = new URL(input.includes("://") ? input : "https://" + input);
    if (!/^https?:$/.test(u.protocol) || u.username || u.password || !/^(\*\.)?[^*]+$/.test(u.hostname)) throw Error("\u8BF7\u586B\u5199\u57DF\u540D\u6216 *.example.com");
    return u.origin;
  }
  var pattern = (origin2) => {
    const u = new URL(origin2);
    return u.protocol + "//" + u.hostname + "/*";
  };
  function permissions({ fallback, rules }) {
    const hosts = rules.filter((r) => r.action !== "deny").map((r) => pattern(r.origin));
    return [...new Set(fallback === "allow" ? [...all, ...hosts] : hosts)];
  }
  function policy({ fallback = "deny", rules = [] }) {
    if (!["deny", "allow"].includes(fallback) || !Array.isArray(rules)) throw Error("\u65E0\u6548\u7684\u9ED8\u8BA4\u7B56\u7565");
    return { fallback, rules: rules.map((r) => {
      const { origin: origin2, path, mode, selector, opacity, color, action = "allow" } = r;
      if (parseOrigin(origin2) !== origin2 || typeof path !== "string" || !path.startsWith("/") || path.length > 2048 || !["allow", "record", "deny"].includes(action) || !["color", "fade", "tick", "line", "fill"].includes(mode) || typeof selector !== "string" || !Number.isInteger(opacity) || opacity < 15 || opacity > 90 || !/^#[a-f0-9]{6}$/i.test(color)) throw Error("\u89C4\u5219\u683C\u5F0F\u5F02\u5E38");
      return { origin: origin2, path, mode, selector, opacity, color, action, autoColor: r.autoColor === true };
    }) };
  }
  function glob(mask, s) {
    if (!mask.includes("*")) return mask === s;
    const parts = mask.split("*"), start2 = parts.shift(), end = parts.pop();
    if (!s.startsWith(start2) || !s.endsWith(end)) return false;
    let at = start2.length;
    for (const part of parts) {
      const i = s.indexOf(part, at);
      if (i < 0) return false;
      at = i + part.length;
    }
    return at <= s.length - end.length;
  }
  function score(r) {
    const exact = !r.origin.includes("*");
    const kind = r.path === "/*" ? exact ? 2 : 1 : exact && !r.path.includes("*") ? 4 : 3;
    return [kind, +exact, r.origin.length, r.path.replaceAll("*", "").length, { allow: 0, record: 1, deny: 2 }[r.action]];
  }
  function compile({ fallback, rules }) {
    const sorted = rules.map((r) => ({ r, rank: score(r), host: new URL(r.origin) })).sort((a, b) => {
      for (let i = 0; i < a.rank.length; i++) if (a.rank[i] !== b.rank[i]) return b.rank[i] - a.rank[i];
      return key(a.r).localeCompare(key(b.r));
    });
    return (raw) => {
      const u = new URL(raw);
      if (!/^https?:$/.test(u.protocol) || u.username || u.password) return { action: "deny" };
      let listing;
      for (const { r, host } of sorted) {
        const suffix = host.hostname.slice(2);
        if (host.hostname.startsWith("*.") ? host.protocol !== u.protocol || host.port !== u.port || !(u.hostname === suffix || u.hostname.endsWith("." + suffix)) : host.origin !== u.origin) continue;
        if (glob(r.path, u.pathname + (r.path.includes("?") ? u.search : "") + (r.path.includes("#") ? u.hash : ""))) return r;
        if (r.action === "allow") listing ??= r;
      }
      if (fallback === "deny" && listing) return { ...listing, action: "list", implicit: true };
      return { ...defaults(u.origin), action: fallback, implicit: true };
    };
  }

  // core.js
  var db = storage;
  var prefs = async () => policy(await db.get({ rules: [], fallback: "deny" }));
  function normalize(raw, resolve) {
    try {
      const u = new URL(raw);
      if (!["allow", "record"].includes(resolve(raw).action)) return;
      if (!/^#(?:\/|!)/.test(u.hash)) u.hash = "";
      for (const key2 of [...u.searchParams.keys()]) if (/^(utm_.*|fbclid|gclid|msclkid)$/i.test(key2)) u.searchParams.delete(key2);
      return u.href;
    } catch {
    }
  }
  async function hash(s) {
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
    return Array.from(bytes.subarray(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
  }

  // shared-policy.js
  function settings(value, minutes = 5) {
    if (!value || !Array.isArray(value.rules) || !["allow", "deny"].includes(value.fallback)) throw Error("\u540C\u6B65\u914D\u7F6E\u4E0D\u5B8C\u6574\uFF0C\u5DF2\u4FDD\u7559\u5F53\u524D\u8BBE\u7F6E");
    const interval = value.minutes ?? minutes;
    if (![0, 1, 5, 15, 60].includes(interval)) throw Error("\u540C\u6B65\u9891\u7387\u65E0\u6548");
    const result2 = policy(value);
    if (new Set(result2.rules.map(key)).size !== result2.rules.length) throw Error("\u4E91\u7AEF\u6709\u91CD\u590D\u89C4\u5219\uFF0C\u8BF7\u68C0\u67E5\u914D\u7F6E");
    return { ...result2, minutes: interval };
  }
  var equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  var index = (rules) => new Map(rules.map((r) => [key(r), r]));
  function reconcile(base, local, cloud) {
    if (!cloud) return local;
    if (!base) return cloud;
    const before = index(base.rules), now = index(local.rules), out = index(cloud.rules);
    for (const k of before.keys()) if (!now.has(k)) out.delete(k);
    for (const [k, r] of now) if (!equal(r, before.get(k))) out.set(k, r);
    return {
      fallback: base.fallback === local.fallback ? cloud.fallback : local.fallback,
      rules: [...out.values()],
      minutes: base.minutes === local.minutes ? cloud.minutes : local.minutes
    };
  }

  // node_modules/fflate/esm/browser.js
  var u8 = Uint8Array;
  var u16 = Uint16Array;
  var i32 = Int32Array;
  var fleb = new u8([
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    1,
    1,
    1,
    1,
    2,
    2,
    2,
    2,
    3,
    3,
    3,
    3,
    4,
    4,
    4,
    4,
    5,
    5,
    5,
    5,
    0,
    /* unused */
    0,
    0,
    /* impossible */
    0
  ]);
  var fdeb = new u8([
    0,
    0,
    0,
    0,
    1,
    1,
    2,
    2,
    3,
    3,
    4,
    4,
    5,
    5,
    6,
    6,
    7,
    7,
    8,
    8,
    9,
    9,
    10,
    10,
    11,
    11,
    12,
    12,
    13,
    13,
    /* unused */
    0,
    0
  ]);
  var clim = new u8([16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]);
  var freb = function(eb, start2) {
    var b = new u16(31);
    for (var i = 0; i < 31; ++i) {
      b[i] = start2 += 1 << eb[i - 1];
    }
    var r = new i32(b[30]);
    for (var i = 1; i < 30; ++i) {
      for (var j = b[i]; j < b[i + 1]; ++j) {
        r[j] = j - b[i] << 5 | i;
      }
    }
    return { b, r };
  };
  var _a = freb(fleb, 2);
  var fl = _a.b;
  var revfl = _a.r;
  fl[28] = 258, revfl[258] = 28;
  var _b = freb(fdeb, 0);
  var fd = _b.b;
  var revfd = _b.r;
  var rev = new u16(32768);
  for (i = 0; i < 32768; ++i) {
    x = (i & 43690) >> 1 | (i & 21845) << 1;
    x = (x & 52428) >> 2 | (x & 13107) << 2;
    x = (x & 61680) >> 4 | (x & 3855) << 4;
    rev[i] = ((x & 65280) >> 8 | (x & 255) << 8) >> 1;
  }
  var x;
  var i;
  var hMap = (function(cd, mb, r) {
    var s = cd.length;
    var i = 0;
    var l = new u16(mb);
    for (; i < s; ++i) {
      if (cd[i])
        ++l[cd[i] - 1];
    }
    var le = new u16(mb);
    for (i = 1; i < mb; ++i) {
      le[i] = le[i - 1] + l[i - 1] << 1;
    }
    var co;
    if (r) {
      co = new u16(1 << mb);
      var rvb = 15 - mb;
      for (i = 0; i < s; ++i) {
        if (cd[i]) {
          var sv = i << 4 | cd[i];
          var r_1 = mb - cd[i];
          var v = le[cd[i] - 1]++ << r_1;
          for (var m = v | (1 << r_1) - 1; v <= m; ++v) {
            co[rev[v] >> rvb] = sv;
          }
        }
      }
    } else {
      co = new u16(s);
      for (i = 0; i < s; ++i) {
        if (cd[i]) {
          co[i] = rev[le[cd[i] - 1]++] >> 15 - cd[i];
        }
      }
    }
    return co;
  });
  var flt = new u8(288);
  for (i = 0; i < 144; ++i)
    flt[i] = 8;
  var i;
  for (i = 144; i < 256; ++i)
    flt[i] = 9;
  var i;
  for (i = 256; i < 280; ++i)
    flt[i] = 7;
  var i;
  for (i = 280; i < 288; ++i)
    flt[i] = 8;
  var i;
  var fdt = new u8(32);
  for (i = 0; i < 32; ++i)
    fdt[i] = 5;
  var i;
  var flm = /* @__PURE__ */ hMap(flt, 9, 0);
  var flrm = /* @__PURE__ */ hMap(flt, 9, 1);
  var fdm = /* @__PURE__ */ hMap(fdt, 5, 0);
  var fdrm = /* @__PURE__ */ hMap(fdt, 5, 1);
  var max = function(a) {
    var m = a[0];
    for (var i = 1; i < a.length; ++i) {
      if (a[i] > m)
        m = a[i];
    }
    return m;
  };
  var bits = function(d, p, m) {
    var o = p / 8 | 0;
    return (d[o] | d[o + 1] << 8) >> (p & 7) & m;
  };
  var bits16 = function(d, p) {
    var o = p / 8 | 0;
    return (d[o] | d[o + 1] << 8 | d[o + 2] << 16) >> (p & 7);
  };
  var shft = function(p) {
    return (p + 7) / 8 | 0;
  };
  var slc = function(v, s, e) {
    if (s == null || s < 0)
      s = 0;
    if (e == null || e > v.length)
      e = v.length;
    return new u8(v.subarray(s, e));
  };
  var ec = [
    "unexpected EOF",
    "invalid block type",
    "invalid length/literal",
    "invalid distance",
    "stream finished",
    "no stream handler",
    ,
    "no callback",
    "invalid UTF-8 data",
    "extra field too long",
    "date not in range 1980-2099",
    "filename too long",
    "stream finishing",
    "invalid zip data"
    // determined by unknown compression method
  ];
  var err = function(ind, msg, nt) {
    var e = new Error(msg || ec[ind]);
    e.code = ind;
    if (Error.captureStackTrace)
      Error.captureStackTrace(e, err);
    if (!nt)
      throw e;
    return e;
  };
  var inflt = function(dat, st, buf, dict) {
    var sl = dat.length, dl = dict ? dict.length : 0;
    if (!sl || st.f && !st.l)
      return buf || new u8(0);
    var noBuf = !buf;
    var resize = noBuf || st.i != 2;
    var noSt = st.i;
    if (noBuf)
      buf = new u8(sl * 3);
    var cbuf = function(l2) {
      var bl = buf.length;
      if (l2 > bl) {
        var nbuf = new u8(Math.max(bl * 2, l2));
        nbuf.set(buf);
        buf = nbuf;
      }
    };
    var final = st.f || 0, pos = st.p || 0, bt = st.b || 0, lm = st.l, dm = st.d, lbt = st.m, dbt = st.n;
    var tbts = sl * 8;
    do {
      if (!lm) {
        final = bits(dat, pos, 1);
        var type = bits(dat, pos + 1, 3);
        pos += 3;
        if (!type) {
          var s = shft(pos) + 4, l = dat[s - 4] | dat[s - 3] << 8, t = s + l;
          if (t > sl) {
            if (noSt)
              err(0);
            break;
          }
          if (resize)
            cbuf(bt + l);
          buf.set(dat.subarray(s, t), bt);
          st.b = bt += l, st.p = pos = t * 8, st.f = final;
          continue;
        } else if (type == 1)
          lm = flrm, dm = fdrm, lbt = 9, dbt = 5;
        else if (type == 2) {
          var hLit = bits(dat, pos, 31) + 257, hcLen = bits(dat, pos + 10, 15) + 4;
          var tl = hLit + bits(dat, pos + 5, 31) + 1;
          pos += 14;
          var ldt = new u8(tl);
          var clt = new u8(19);
          for (var i = 0; i < hcLen; ++i) {
            clt[clim[i]] = bits(dat, pos + i * 3, 7);
          }
          pos += hcLen * 3;
          var clb = max(clt), clbmsk = (1 << clb) - 1;
          var clm = hMap(clt, clb, 1);
          for (var i = 0; i < tl; ) {
            var r = clm[bits(dat, pos, clbmsk)];
            pos += r & 15;
            var s = r >> 4;
            if (s < 16) {
              ldt[i++] = s;
            } else {
              var c = 0, n = 0;
              if (s == 16)
                n = 3 + bits(dat, pos, 3), pos += 2, c = ldt[i - 1];
              else if (s == 17)
                n = 3 + bits(dat, pos, 7), pos += 3;
              else if (s == 18)
                n = 11 + bits(dat, pos, 127), pos += 7;
              while (n--)
                ldt[i++] = c;
            }
          }
          var lt = ldt.subarray(0, hLit), dt = ldt.subarray(hLit);
          lbt = max(lt);
          dbt = max(dt);
          lm = hMap(lt, lbt, 1);
          dm = hMap(dt, dbt, 1);
        } else
          err(1);
        if (pos > tbts) {
          if (noSt)
            err(0);
          break;
        }
      }
      if (resize)
        cbuf(bt + 131072);
      var lms = (1 << lbt) - 1, dms = (1 << dbt) - 1;
      var lpos = pos;
      for (; ; lpos = pos) {
        var c = lm[bits16(dat, pos) & lms], sym = c >> 4;
        pos += c & 15;
        if (pos > tbts) {
          if (noSt)
            err(0);
          break;
        }
        if (!c)
          err(2);
        if (sym < 256)
          buf[bt++] = sym;
        else if (sym == 256) {
          lpos = pos, lm = null;
          break;
        } else {
          var add = sym - 254;
          if (sym > 264) {
            var i = sym - 257, b = fleb[i];
            add = bits(dat, pos, (1 << b) - 1) + fl[i];
            pos += b;
          }
          var d = dm[bits16(dat, pos) & dms], dsym = d >> 4;
          if (!d)
            err(3);
          pos += d & 15;
          var dt = fd[dsym];
          if (dsym > 3) {
            var b = fdeb[dsym];
            dt += bits16(dat, pos) & (1 << b) - 1, pos += b;
          }
          if (pos > tbts) {
            if (noSt)
              err(0);
            break;
          }
          if (resize)
            cbuf(bt + 131072);
          var end = bt + add;
          if (bt < dt) {
            var shift = dl - dt, dend = Math.min(dt, end);
            if (shift + bt < 0)
              err(3);
            for (; bt < dend; ++bt)
              buf[bt] = dict[shift + bt];
          }
          for (; bt < end; ++bt)
            buf[bt] = buf[bt - dt];
        }
      }
      st.l = lm, st.p = lpos, st.b = bt, st.f = final;
      if (lm)
        final = 1, st.m = lbt, st.d = dm, st.n = dbt;
    } while (!final);
    return bt != buf.length && noBuf ? slc(buf, 0, bt) : buf.subarray(0, bt);
  };
  var wbits = function(d, p, v) {
    v <<= p & 7;
    var o = p / 8 | 0;
    d[o] |= v;
    d[o + 1] |= v >> 8;
  };
  var wbits16 = function(d, p, v) {
    v <<= p & 7;
    var o = p / 8 | 0;
    d[o] |= v;
    d[o + 1] |= v >> 8;
    d[o + 2] |= v >> 16;
  };
  var hTree = function(d, mb) {
    var t = [];
    for (var i = 0; i < d.length; ++i) {
      if (d[i])
        t.push({ s: i, f: d[i] });
    }
    var s = t.length;
    var t2 = t.slice();
    if (!s)
      return { t: et, l: 0 };
    if (s == 1) {
      var v = new u8(t[0].s + 1);
      v[t[0].s] = 1;
      return { t: v, l: 1 };
    }
    t.sort(function(a, b) {
      return a.f - b.f;
    });
    t.push({ s: -1, f: 25001 });
    var l = t[0], r = t[1], i0 = 0, i1 = 1, i2 = 2;
    t[0] = { s: -1, f: l.f + r.f, l, r };
    while (i1 != s - 1) {
      l = t[t[i0].f < t[i2].f ? i0++ : i2++];
      r = t[i0 != i1 && t[i0].f < t[i2].f ? i0++ : i2++];
      t[i1++] = { s: -1, f: l.f + r.f, l, r };
    }
    var maxSym = t2[0].s;
    for (var i = 1; i < s; ++i) {
      if (t2[i].s > maxSym)
        maxSym = t2[i].s;
    }
    var tr = new u16(maxSym + 1);
    var mbt = ln(t[i1 - 1], tr, 0);
    if (mbt > mb) {
      var i = 0, dt = 0;
      var lft = mbt - mb, cst = 1 << lft;
      t2.sort(function(a, b) {
        return tr[b.s] - tr[a.s] || a.f - b.f;
      });
      for (; i < s; ++i) {
        var i2_1 = t2[i].s;
        if (tr[i2_1] > mb) {
          dt += cst - (1 << mbt - tr[i2_1]);
          tr[i2_1] = mb;
        } else
          break;
      }
      dt >>= lft;
      while (dt > 0) {
        var i2_2 = t2[i].s;
        if (tr[i2_2] < mb)
          dt -= 1 << mb - tr[i2_2]++ - 1;
        else
          ++i;
      }
      for (; i >= 0 && dt; --i) {
        var i2_3 = t2[i].s;
        if (tr[i2_3] == mb) {
          --tr[i2_3];
          ++dt;
        }
      }
      mbt = mb;
    }
    return { t: new u8(tr), l: mbt };
  };
  var ln = function(n, l, d) {
    return n.s == -1 ? Math.max(ln(n.l, l, d + 1), ln(n.r, l, d + 1)) : l[n.s] = d;
  };
  var lc = function(c) {
    var s = c.length;
    while (s && !c[--s])
      ;
    var cl = new u16(++s);
    var cli = 0, cln = c[0], cls = 1;
    var w = function(v) {
      cl[cli++] = v;
    };
    for (var i = 1; i <= s; ++i) {
      if (c[i] == cln && i != s)
        ++cls;
      else {
        if (!cln && cls > 2) {
          for (; cls > 138; cls -= 138)
            w(32754);
          if (cls > 2) {
            w(cls > 10 ? cls - 11 << 5 | 28690 : cls - 3 << 5 | 12305);
            cls = 0;
          }
        } else if (cls > 3) {
          w(cln), --cls;
          for (; cls > 6; cls -= 6)
            w(8304);
          if (cls > 2)
            w(cls - 3 << 5 | 8208), cls = 0;
        }
        while (cls--)
          w(cln);
        cls = 1;
        cln = c[i];
      }
    }
    return { c: cl.subarray(0, cli), n: s };
  };
  var clen = function(cf, cl) {
    var l = 0;
    for (var i = 0; i < cl.length; ++i)
      l += cf[i] * cl[i];
    return l;
  };
  var wfblk = function(out, pos, dat) {
    var s = dat.length;
    var o = shft(pos + 2);
    out[o] = s & 255;
    out[o + 1] = s >> 8;
    out[o + 2] = out[o] ^ 255;
    out[o + 3] = out[o + 1] ^ 255;
    for (var i = 0; i < s; ++i)
      out[o + i + 4] = dat[i];
    return (o + 4 + s) * 8;
  };
  var wblk = function(dat, out, final, syms, lf, df, eb, li, bs, bl, p) {
    wbits(out, p++, final);
    ++lf[256];
    var _a2 = hTree(lf, 15), dlt = _a2.t, mlb = _a2.l;
    var _b2 = hTree(df, 15), ddt = _b2.t, mdb = _b2.l;
    var _c = lc(dlt), lclt = _c.c, nlc = _c.n;
    var _d = lc(ddt), lcdt = _d.c, ndc = _d.n;
    var lcfreq = new u16(19);
    for (var i = 0; i < lclt.length; ++i)
      ++lcfreq[lclt[i] & 31];
    for (var i = 0; i < lcdt.length; ++i)
      ++lcfreq[lcdt[i] & 31];
    var _e = hTree(lcfreq, 7), lct = _e.t, mlcb = _e.l;
    var nlcc = 19;
    for (; nlcc > 4 && !lct[clim[nlcc - 1]]; --nlcc)
      ;
    var flen = bl + 5 << 3;
    var ftlen = clen(lf, flt) + clen(df, fdt) + eb;
    var dtlen = clen(lf, dlt) + clen(df, ddt) + eb + 14 + 3 * nlcc + clen(lcfreq, lct) + 2 * lcfreq[16] + 3 * lcfreq[17] + 7 * lcfreq[18];
    if (bs >= 0 && flen <= ftlen && flen <= dtlen)
      return wfblk(out, p, dat.subarray(bs, bs + bl));
    var lm, ll, dm, dl;
    wbits(out, p, 1 + (dtlen < ftlen)), p += 2;
    if (dtlen < ftlen) {
      lm = hMap(dlt, mlb, 0), ll = dlt, dm = hMap(ddt, mdb, 0), dl = ddt;
      var llm = hMap(lct, mlcb, 0);
      wbits(out, p, nlc - 257);
      wbits(out, p + 5, ndc - 1);
      wbits(out, p + 10, nlcc - 4);
      p += 14;
      for (var i = 0; i < nlcc; ++i)
        wbits(out, p + 3 * i, lct[clim[i]]);
      p += 3 * nlcc;
      var lcts = [lclt, lcdt];
      for (var it = 0; it < 2; ++it) {
        var clct = lcts[it];
        for (var i = 0; i < clct.length; ++i) {
          var len = clct[i] & 31;
          wbits(out, p, llm[len]), p += lct[len];
          if (len > 15)
            wbits(out, p, clct[i] >> 5 & 127), p += clct[i] >> 12;
        }
      }
    } else {
      lm = flm, ll = flt, dm = fdm, dl = fdt;
    }
    for (var i = 0; i < li; ++i) {
      var sym = syms[i];
      if (sym > 255) {
        var len = sym >> 18 & 31;
        wbits16(out, p, lm[len + 257]), p += ll[len + 257];
        if (len > 7)
          wbits(out, p, sym >> 23 & 31), p += fleb[len];
        var dst = sym & 31;
        wbits16(out, p, dm[dst]), p += dl[dst];
        if (dst > 3)
          wbits16(out, p, sym >> 5 & 8191), p += fdeb[dst];
      } else {
        wbits16(out, p, lm[sym]), p += ll[sym];
      }
    }
    wbits16(out, p, lm[256]);
    return p + ll[256];
  };
  var deo = /* @__PURE__ */ new i32([65540, 131080, 131088, 131104, 262176, 1048704, 1048832, 2114560, 2117632]);
  var et = /* @__PURE__ */ new u8(0);
  var dflt = function(dat, lvl, plvl, pre, post, st) {
    var s = st.z || dat.length;
    var o = new u8(pre + s + 5 * (1 + Math.ceil(s / 7e3)) + post);
    var w = o.subarray(pre, o.length - post);
    var lst = st.l;
    var pos = (st.r || 0) & 7;
    if (lvl) {
      if (pos)
        w[0] = st.r >> 3;
      var opt = deo[lvl - 1];
      var n = opt >> 13, c = opt & 8191;
      var msk_1 = (1 << plvl) - 1;
      var prev = st.p || new u16(32768), head = st.h || new u16(msk_1 + 1);
      var bs1_1 = Math.ceil(plvl / 3), bs2_1 = 2 * bs1_1;
      var hsh = function(i2) {
        return (dat[i2] ^ dat[i2 + 1] << bs1_1 ^ dat[i2 + 2] << bs2_1) & msk_1;
      };
      var syms = new i32(25e3);
      var lf = new u16(288), df = new u16(32);
      var lc_1 = 0, eb = 0, i = st.i || 0, li = 0, wi = st.w || 0, bs = 0;
      for (; i + 2 < s; ++i) {
        var hv = hsh(i);
        var imod = i & 32767, pimod = head[hv];
        prev[imod] = pimod;
        head[hv] = imod;
        if (wi <= i) {
          var rem = s - i;
          if ((lc_1 > 7e3 || li > 24576) && (rem > 423 || !lst)) {
            pos = wblk(dat, w, 0, syms, lf, df, eb, li, bs, i - bs, pos);
            li = lc_1 = eb = 0, bs = i;
            for (var j = 0; j < 286; ++j)
              lf[j] = 0;
            for (var j = 0; j < 30; ++j)
              df[j] = 0;
          }
          var l = 2, d = 0, ch_1 = c, dif = imod - pimod & 32767;
          if (rem > 2 && hv == hsh(i - dif)) {
            var maxn = Math.min(n, rem) - 1;
            var maxd = Math.min(32767, i);
            var ml = Math.min(258, rem);
            while (dif <= maxd && --ch_1 && imod != pimod) {
              if (dat[i + l] == dat[i + l - dif]) {
                var nl = 0;
                for (; nl < ml && dat[i + nl] == dat[i + nl - dif]; ++nl)
                  ;
                if (nl > l) {
                  l = nl, d = dif;
                  if (nl > maxn)
                    break;
                  var mmd = Math.min(dif, nl - 2);
                  var md = 0;
                  for (var j = 0; j < mmd; ++j) {
                    var ti = i - dif + j & 32767;
                    var pti = prev[ti];
                    var cd = ti - pti & 32767;
                    if (cd > md)
                      md = cd, pimod = ti;
                  }
                }
              }
              imod = pimod, pimod = prev[imod];
              dif += imod - pimod & 32767;
            }
          }
          if (d) {
            syms[li++] = 268435456 | revfl[l] << 18 | revfd[d];
            var lin = revfl[l] & 31, din = revfd[d] & 31;
            eb += fleb[lin] + fdeb[din];
            ++lf[257 + lin];
            ++df[din];
            wi = i + l;
            ++lc_1;
          } else {
            syms[li++] = dat[i];
            ++lf[dat[i]];
          }
        }
      }
      for (i = Math.max(i, wi); i < s; ++i) {
        syms[li++] = dat[i];
        ++lf[dat[i]];
      }
      pos = wblk(dat, w, lst, syms, lf, df, eb, li, bs, i - bs, pos);
      if (!lst) {
        st.r = pos & 7 | w[pos / 8 | 0] << 3;
        pos -= 7;
        st.h = head, st.p = prev, st.i = i, st.w = wi;
      }
    } else {
      for (var i = st.w || 0; i < s + lst; i += 65535) {
        var e = i + 65535;
        if (e >= s) {
          w[pos / 8 | 0] = lst;
          e = s;
        }
        pos = wfblk(w, pos + 1, dat.subarray(i, e));
      }
      st.i = s;
    }
    return slc(o, 0, pre + shft(pos) + post);
  };
  var crct = /* @__PURE__ */ (function() {
    var t = new Int32Array(256);
    for (var i = 0; i < 256; ++i) {
      var c = i, k = 9;
      while (--k)
        c = (c & 1 && -306674912) ^ c >>> 1;
      t[i] = c;
    }
    return t;
  })();
  var crc = function() {
    var c = -1;
    return {
      p: function(d) {
        var cr = c;
        for (var i = 0; i < d.length; ++i)
          cr = crct[cr & 255 ^ d[i]] ^ cr >>> 8;
        c = cr;
      },
      d: function() {
        return ~c;
      }
    };
  };
  var dopt = function(dat, opt, pre, post, st) {
    if (!st) {
      st = { l: 1 };
      if (opt.dictionary) {
        var dict = opt.dictionary.subarray(-32768);
        var newDat = new u8(dict.length + dat.length);
        newDat.set(dict);
        newDat.set(dat, dict.length);
        dat = newDat;
        st.w = dict.length;
      }
    }
    return dflt(dat, opt.level == null ? 6 : opt.level, opt.mem == null ? st.l ? Math.ceil(Math.max(8, Math.min(13, Math.log(dat.length))) * 1.5) : 20 : 12 + opt.mem, pre, post, st);
  };
  var wbytes = function(d, b, v) {
    for (; v; ++b)
      d[b] = v, v >>>= 8;
  };
  var gzh = function(c, o) {
    var fn = o.filename;
    c[0] = 31, c[1] = 139, c[2] = 8, c[8] = o.level < 2 ? 4 : o.level == 9 ? 2 : 0, c[9] = 3;
    if (o.mtime != 0)
      wbytes(c, 4, Math.floor(new Date(o.mtime || Date.now()) / 1e3));
    if (fn) {
      c[3] = 8;
      for (var i = 0; i <= fn.length; ++i)
        c[i + 10] = fn.charCodeAt(i);
    }
  };
  var gzs = function(d) {
    if (d[0] != 31 || d[1] != 139 || d[2] != 8)
      err(6, "invalid gzip data");
    var flg = d[3];
    var st = 10;
    if (flg & 4)
      st += (d[10] | d[11] << 8) + 2;
    for (var zs = (flg >> 3 & 1) + (flg >> 4 & 1); zs > 0; zs -= !d[st++])
      ;
    return st + (flg & 2);
  };
  var gzl = function(d) {
    var l = d.length;
    return (d[l - 4] | d[l - 3] << 8 | d[l - 2] << 16 | d[l - 1] << 24) >>> 0;
  };
  var gzhl = function(o) {
    return 10 + (o.filename ? o.filename.length + 1 : 0);
  };
  function gzipSync(data, opts) {
    if (!opts)
      opts = {};
    var c = crc(), l = data.length;
    c.p(data);
    var d = dopt(data, opts, gzhl(opts), 8), s = d.length;
    return gzh(d, opts), wbytes(d, s - 8, c.d()), wbytes(d, s - 4, l), d;
  }
  function gunzipSync(data, opts) {
    var st = gzs(data);
    if (st + 8 > data.length)
      err(6, "invalid gzip data");
    return inflt(data.subarray(st, -8), { i: 2 }, opts && opts.out || new u8(gzl(data)), opts && opts.dictionary);
  }
  var td = typeof TextDecoder != "undefined" && /* @__PURE__ */ new TextDecoder();
  var tds = 0;
  try {
    td.decode(et, { stream: true });
    tds = 1;
  } catch (e) {
  }

  // userscript/gzip.js
  async function gzip(bytes, decode2) {
    return decode2 ? gunzipSync(bytes) : gzipSync(bytes, { mtime: 0 });
  }

  // codec.js
  function stamp(x) {
    if (!Number.isSafeInteger(x.t) || x.t < 0 || x.t >= 2 ** 47 || typeof x.v !== "boolean") throw Error("\u8BB0\u5F55\u65F6\u95F4\u6216\u72B6\u6001\u65E0\u6548");
    return 2 * x.t + Number(!x.v);
  }
  var expand = (h, s) => ({ h, t: Math.floor(s / 2), v: s % 2 === 0 });
  var table = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));
  function hex(bytes) {
    let out = "";
    for (const b of new Uint8Array(bytes)) out += table[b];
    return out;
  }
  function binary(h) {
    if (!/^[0-9a-f]{32}$/.test(h)) throw Error("\u7F51\u5740\u6807\u8BC6\u65E0\u6548");
    const out = new Uint8Array(16);
    for (let i = 0; i < 16; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
    return out.buffer;
  }
  async function encodeRows(obj) {
    const chunk = Array.isArray(obj), rows = chunk ? obj : obj.rows, n = rows.length;
    const meta = chunk ? new Uint8Array() : new TextEncoder().encode(JSON.stringify({ day: obj.day, blocks: obj.blocks }));
    const times = new Uint8Array(n * 6);
    for (let i = 0; i < n; i++) {
      let s = stamp(rows[i]);
      for (let j = 0; j < 6; j++) {
        times[i + n * j] = s % 256;
        s = Math.floor(s / 256);
      }
    }
    const packed = n >= 64 ? await gzip(times, false) : times;
    const compressed = packed.length < times.length;
    const column = compressed ? packed : times;
    const out = new Uint8Array(12 + meta.length + n * 16 + column.length);
    out.set([82, 68, 1, Number(compressed)]);
    const view = new DataView(out.buffer);
    view.setUint32(4, n);
    view.setUint32(8, meta.length);
    out.set(meta, 12);
    for (let i = 0; i < n; i++) out.set(new Uint8Array(binary(rows[i].h)), 12 + meta.length + i * 16);
    out.set(column, 12 + meta.length + n * 16);
    return out;
  }
  async function decodeRows(bytes, chunk) {
    const invalid = () => {
      throw Error("\u65E0\u6CD5\u8BC6\u522B\u7684\u5386\u53F2\u6587\u4EF6");
    };
    if (bytes.length < 12 || bytes[0] !== 82 || bytes[1] !== 68 || bytes[2] !== 1 || bytes[3] > 1) invalid();
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const n = view.getUint32(4), offset = 12 + view.getUint32(8), end = offset + n * 16;
    if (end > bytes.length || chunk !== (offset === 12)) invalid();
    const times = bytes[3] ? await gzip(bytes.subarray(end), true) : bytes.subarray(end);
    if (times.length !== n * 6) invalid();
    const rows = [];
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let j = 5; j >= 0; j--) s = 256 * s + times[i + n * j];
      rows.push(expand(hex(bytes.subarray(offset + 16 * i, offset + 16 * i + 16)), s));
    }
    if (chunk) return rows;
    const { day, blocks } = JSON.parse(new TextDecoder().decode(bytes.subarray(12, offset)));
    if (!Array.isArray(blocks) || !/^\d{4}-\d\d-\d\d$/.test(day)) invalid();
    return { day, blocks, rows };
  }

  // vault.js
  var enc = new TextEncoder();
  var dec = new TextDecoder();
  var random = (n) => crypto.getRandomValues(new Uint8Array(n));
  var aes = { name: "AES-GCM", length: 256 };
  var uses = ["encrypt", "decrypt"];
  var importKey = (bytes) => crypto.subtle.importKey("raw", bytes, aes, false, uses);
  var dataKey = (raw) => importKey(new Uint8Array(raw));
  async function protect(key2, label, bytes) {
    const iv = random(12);
    const result2 = await crypto.subtle.encrypt({ name: aes.name, iv, additionalData: enc.encode("ReadDye/2/" + label) }, key2, bytes);
    const blob = new Uint8Array(12 + result2.byteLength);
    blob.set(iv);
    blob.set(new Uint8Array(result2), 12);
    return blob;
  }
  async function decrypt(key2, label, blob) {
    try {
      return new Uint8Array(await crypto.subtle.decrypt({ name: aes.name, iv: blob.slice(0, 12), additionalData: enc.encode("ReadDye/2/" + label) }, key2, blob.slice(12)));
    } catch {
      throw Error("\u89E3\u5BC6\u5931\u8D25\uFF0C\u8BF7\u6838\u5BF9\u540C\u6B65\u53E3\u4EE4\u548C\u76EE\u5F55\uFF0C\u6216\u68C0\u67E5\u6587\u4EF6\u662F\u5426\u635F\u574F");
    }
  }
  async function derive(pass, salt) {
    const k = await crypto.subtle.importKey("raw", enc.encode(pass.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", salt, hash: "SHA-256", iterations: 6e5 }, k, aes, false, uses);
  }
  async function initialize(pass) {
    const salt = random(16), raw = random(32);
    const wrapped = await protect(await derive(pass, salt), "vault", raw);
    return { raw: [...raw], header: new Uint8Array([...salt, ...wrapped]) };
  }
  async function unlock(pass, header) {
    if (header.length !== 76) throw Error("\u4E0D\u652F\u6301\u7684\u5BC6\u94A5\u6587\u4EF6");
    return [...await decrypt(await derive(pass, header.slice(0, 16)), "vault", header.slice(16))];
  }
  async function pack(key2, name, obj) {
    if (name === "visits.enc" || name.startsWith("chunk-")) return protect(key2, name, await encodeRows(obj));
    return protect(key2, name, await gzip(enc.encode(JSON.stringify(obj)), false));
  }
  async function unpack(key2, name, bytes) {
    const zip = await decrypt(key2, name, bytes);
    if (name === "visits.enc" || name.startsWith("chunk-")) return decodeRows(zip, name.startsWith("chunk-"));
    return JSON.parse(dec.decode(await gzip(zip, true)));
  }
  function result(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function localKey(create2) {
    if (scriptKey) return importKey(await scriptKey(create2));
    const req = indexedDB.open("ReadDye-local", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("keys");
    const db2 = await result(req);
    try {
      const key2 = await result(db2.transaction("keys").objectStore("keys").get("local"));
      if (key2) return key2;
      if (!create2) throw Error("\u672C\u673A\u5BC6\u94A5\u4E22\u5931\uFF0C\u8BF7\u91CD\u65B0\u914D\u7F6E\u8FDE\u63A5");
      const fresh = await crypto.subtle.generateKey(aes, false, uses);
      await result(db2.transaction("keys", "readwrite").objectStore("keys").add(fresh, "local"));
      return fresh;
    } finally {
      db2.close();
    }
  }
  async function sealLocal(obj) {
    return [...await protect(await localKey(true), "local", enc.encode(JSON.stringify(obj)))];
  }
  async function unsealLocal(blob) {
    return JSON.parse(dec.decode(await decrypt(await localKey(false), "local", new Uint8Array(blob))));
  }

  // sync.js
  var newID = () => crypto.randomUUID().replaceAll("-", "");
  var DAILY = "visits.enc";
  var VAULT = "vault.bin";
  var LIMIT = 5 * 1024 * 1024;
  function davBase(raw) {
    const u = new URL(raw);
    if (u.search || u.hash || u.username || u.password || !(u.protocol === "https:" || u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname))) throw Error("\u8BF7\u4F7F\u7528 HTTPS \u76EE\u5F55\u5730\u5740\uFF0C\u672C\u673A\u6D4B\u8BD5\u53EF\u7528 HTTP");
    return u.href.replace(/\/+$/, "").replace(/\/readye$/i, "") + "/readye/";
  }
  function readTag(url, raw) {
    const value = raw?.trim();
    if (!value || /^W\//i.test(value)) return null;
    if (/^"[^"\r\n]+"$/.test(value)) return value;
    const u = new URL(url);
    if (u.origin === "https://dav.jianguoyun.com" && /^[a-zA-Z0-9+/_=-]{1,200}$/.test(value)) return value;
    return null;
  }
  async function dav(c, method, file = "", body, conditions = {}) {
    const headers = { ...conditions };
    if (c.user) headers.Authorization = "Basic " + btoa(String.fromCharCode(...new TextEncoder().encode(c.user + ":" + c.password)));
    if (body) headers["Content-Type"] = method === "LOCK" ? "application/xml" : "application/octet-stream";
    const r = await transport(davBase(c.url) + file, {
      method,
      headers,
      body,
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(18e3)
    });
    if (method === "GET" && r.status === 409 && nutstore(c) && (file === VAULT || file === DAILY)) {
      const dir = await dav(c, "PROPFIND", "", void 0, { Depth: "0" });
      if (dir.code === 404) return { code: 404, missingFolder: true };
      if (dir.code === 409) throw Error("WebDAV \u7236\u76EE\u5F55\u4E0D\u5B58\u5728\uFF08409\uFF09\u3002\u8BF7\u586B\u5199\u5DF2\u5B58\u5728\u7684\u7236\u76EE\u5F55\uFF0C\u5982 https://dav.jianguoyun.com/dav/\uFF0C\u4E0D\u7528\u518D\u62FC\u63A5 readye/\u3002");
      throw Error("\u575A\u679C\u4E91\u76EE\u5F55\u5B58\u5728\u4F46\u8BFB\u53D6 " + file + " \u51B2\u7A81\uFF08409\uFF09\uFF0C\u672A\u8986\u76D6\u4E91\u7AEF\u3002\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002");
    }
    if (method === "PROPFIND" && (r.status === 404 || r.status === 409)) return { code: r.status };
    if (r.status === 412 || r.status === 304 || method === "GET" && r.status === 404 || method === "MKCOL" && r.status === 405) return { code: r.status };
    if (r.status === 403 && method === "GET" && conditions["If-None-Match"] && new URL(c.url).origin === "https://dav.jianguoyun.com") {
      return dav(c, method, file);
    }
    if (method === "MOVE" && r.status === 409 || method === "LOCK" && r.status === 423) return { code: r.status };
    if (r.status === 401) throw Error("WebDAV \u8BA4\u8BC1\u5931\u8D25\uFF08401\uFF09\uFF0C\u8BF7\u68C0\u67E5\u8D26\u53F7\u548C\u5E94\u7528\u5BC6\u7801\u3002\u65E0\u9700\u5220\u9664\u5B58\u50A8\u3002");
    if (r.status === 403) throw Error("WebDAV \u62D2\u7EDD\u8BBF\u95EE\uFF08403\uFF09\uFF0C\u8BF7\u68C0\u67E5\u76EE\u5F55\u3001\u8BFB\u5199\u6388\u6743\u548C\u670D\u52A1\u9650\u5236\u3002\u65E0\u9700\u5220\u9664\u5B58\u50A8\u3002");
    if (!r.ok) throw Error(method + " " + file + " \xB7 HTTP " + r.status);
    const tag = r.headers.get("etag");
    return {
      code: r.status,
      token: r.headers.get("lock-token"),
      tag: readTag(c.url, tag),
      tagIssue: !tag ? "\u7F3A\u5C11 ETag" : /^W\//i.test(tag) ? "\u4EC5\u8FD4\u56DE\u5F31 ETag" : "ETag \u683C\u5F0F\u4E0D\u53D7\u652F\u6301",
      bytes: method === "GET" ? new Uint8Array(await r.arrayBuffer()) : null
    };
  }
  var createOnly = { "If-None-Match": "*" };
  var nutstore = (c) => new URL(c.url).origin === "https://dav.jianguoyun.com";
  var lockBody = new TextEncoder().encode('<D:lockinfo xmlns:D="DAV:"><D:lockscope><D:exclusive/></D:lockscope><D:locktype><D:write/></D:locktype><D:owner>readye</D:owner></D:lockinfo>');
  async function create(c, name, bytes) {
    const tmp = "candidate-" + newID() + ".tmp";
    const stage = await dav(c, "PUT", tmp, bytes, createOnly);
    if (stage.code !== 201) throw Error("\u4E34\u65F6\u6587\u4EF6\u521B\u5EFA\u5931\u8D25 \xB7 HTTP " + stage.code);
    let moved = false;
    try {
      const r = await dav(c, "MOVE", tmp, void 0, { Destination: davBase(c.url) + name, Overwrite: "F" });
      if (r.code === 409 || r.code === 412) return { code: 412 };
      moved = true;
      if (r.code !== 201) throw Error("\u575A\u679C\u4E91\u672A\u786E\u8BA4\u7981\u6B62\u8986\u76D6 \xB7 HTTP " + r.code);
      return r;
    } finally {
      if (!moved) await dav(c, "DELETE", tmp);
    }
  }
  async function put(c, name, bytes, tag) {
    if (!nutstore(c)) return dav(c, "PUT", name, bytes, tag ? { "If-Match": tag } : createOnly);
    if (!tag) return create(c, name, bytes);
    const lock = await dav(c, "LOCK", name, lockBody, { Depth: "0", Timeout: "Second-60" });
    if (lock.code === 423) {
      await new Promise((resolve) => setTimeout(resolve, 400 + Math.random() * 800));
      return { code: 412, busy: true };
    }
    const token = lock.token;
    if (lock.code !== 200 || !/^<[^<>\s]+>$/.test(token || "")) throw Error("\u575A\u679C\u4E91\u672A\u8FD4\u56DE\u6709\u6548\u7684\u72EC\u5360\u9501\uFF0C\u8BF7\u7A0D\u540E\u518D\u8BD5");
    try {
      return await dav(c, "PUT", name, bytes, { "If-Match": tag, If: "(" + token + ")" });
    } finally {
      const release = await dav(c, "UNLOCK", name, void 0, { "Lock-Token": token });
      if (release.code !== 204) throw Error("\u65E0\u6CD5\u91CA\u653E\u575A\u679C\u4E91\u5199\u9501 \xB7 HTTP " + release.code);
    }
  }
  async function probe(c) {
    const path = "probe-" + newID() + ".tmp";
    const first = new Uint8Array([1]), second = new Uint8Array([2, 3]);
    const fail = (reason) => {
      throw Error("WebDAV \u68C0\u67E5\u672A\u901A\u8FC7 \xB7 " + reason + "\u3002\u5DF2\u505C\u6B62\u8FDE\u63A5\uFF0C\u672A\u6539\u5199\u5386\u53F2\u3002");
    };
    if ((await put(c, path, first)).code === 412) fail("\u65E0\u6CD5\u521B\u5EFA\u4E34\u65F6\u6587\u4EF6\uFF08HTTP 412\uFF09");
    try {
      const initial = await dav(c, "GET", path);
      if (!initial.tag) fail(initial.tagIssue || "\u4E34\u65F6\u6587\u4EF6\u65E0\u6CD5\u8BFB\u53D6");
      const duplicate = await put(c, path, second);
      if (duplicate.code !== 412) fail("\u670D\u52A1\u5668\u672A\u62D2\u7EDD\u91CD\u590D\u521B\u5EFA\uFF08HTTP " + duplicate.code + "\uFF09");
      const updated = await put(c, path, second, initial.tag);
      if (updated.code === 412) fail("\u670D\u52A1\u5668\u62D2\u7EDD\u5F53\u524D\u7248\u672C\uFF08If-Match\uFF0CHTTP 412\uFF09");
      const current = await dav(c, "GET", path);
      if (!current.tag || current.tag === initial.tag || current.bytes.length !== 2 || current.bytes[0] !== 2 || current.bytes[1] !== 3)
        fail("\u5199\u5165\u540E\u5185\u5BB9\u6216\u7248\u672C\u6807\u8BC6\u672A\u6B63\u786E\u66F4\u65B0");
      const stale = await put(c, path, first, initial.tag);
      if (stale.busy) fail("\u6D4B\u8BD5\u6587\u4EF6\u9501\u88AB\u5360\u7528");
      if (stale.code !== 412) fail("\u670D\u52A1\u5668\u5141\u8BB8\u65E7\u7248\u672C\u8986\u76D6\uFF08If-Match\uFF0CHTTP " + stale.code + "\uFF09");
    } finally {
      await dav(c, "DELETE", path);
    }
  }
  async function connection() {
    const { secret } = await db.get("secret");
    if (!secret) throw Error("\u8BF7\u5148\u8FDE\u63A5 WebDAV");
    return unsealLocal(secret);
  }
  function resetGuide(c) {
    return "\u4EC5\u5728\u786E\u8BA4\u5FD8\u8BB0\u540C\u6B65\u53E3\u4EE4\u540E\u91CD\u7F6E\uFF1A\u5148\u65AD\u5F00\u6240\u6709\u8BBE\u5907\uFF0C\u5728 WebDAV \u5907\u4EFD\u5E76\u79FB\u8D70\u6216\u5220\u9664\u6574\u4E2A " + davBase(c.url) + " \u76EE\u5F55\u3002\u4E0D\u8981\u53EA\u5220\u5BC6\u94A5\u6587\u4EF6\uFF0C\u4E5F\u4E0D\u8981\u5220\u9664\u4E0A\u7EA7\u76EE\u5F55\u3002\u518D\u4ECE\u672C\u5730\u5386\u53F2\u6700\u5B8C\u6574\u7684\u8BBE\u5907\u8BBE\u7F6E\u65B0\u53E3\u4EE4\u5E76\u540C\u6B65\u3002\u672A\u4FDD\u7559\u5728\u672C\u5730\u7684\u4E91\u7AEF\u8BB0\u5F55\u5C06\u65E0\u6CD5\u6062\u590D\u3002";
  }
  async function openVault(c, pass, bytes) {
    try {
      return await unlock(pass, bytes);
    } catch {
      throw Error("\u89E3\u5BC6\u5931\u8D25\uFF1A\u540C\u6B65\u53E3\u4EE4\u4E0E\u4E91\u7AEF\u4E0D\u5339\u914D\uFF0C\u6216\u5BC6\u94A5\u6587\u4EF6\u5DF2\u635F\u574F\u3002\u8BF7\u4F7F\u7528\u9996\u6B21\u521B\u5EFA\u65F6\u7684\u53E3\u4EE4\uFF0C\u4E91\u7AEF\u6570\u636E\u672A\u88AB\u8986\u76D6\u3002" + resetGuide(c));
    }
  }
  async function configure(cfg) {
    if (!cfg) {
      await db.remove(["secret", "cursor", "cfg", "status", "shared", "policyEdit", "policyError"]);
      return;
    }
    const { url, user, password, pass, minutes } = cfg;
    const c = { url, user, password };
    davBase(url);
    if (!pass) throw Error("\u8BF7\u586B\u5199\u540C\u6B65\u53E3\u4EE4");
    if (pass === password) throw Error("\u540C\u6B65\u53E3\u4EE4\u4E0D\u80FD\u4E0E\u7F51\u76D8\u5BC6\u7801\u76F8\u540C");
    let header = await dav(c, "GET", VAULT);
    if (header.code === 404) {
      if (!header.missingFolder && (await dav(c, "GET", DAILY)).code !== 404) throw Error("\u4E91\u7AEF\u7F3A\u5C11\u5BC6\u94A5\u6587\u4EF6\uFF0C\u5DF2\u505C\u6B62\u521D\u59CB\u5316\u3002" + resetGuide(c));
      await dav(c, "MKCOL");
      await probe(c);
      const fresh = await initialize(pass);
      await put(c, VAULT, fresh.header);
      header = await dav(c, "GET", VAULT);
    } else {
      c.raw = await openVault(c, pass, header.bytes);
      await probe(c);
    }
    c.raw ??= await openVault(c, pass, header.bytes);
    const key2 = await dataKey(c.raw);
    const daily = await dav(c, "GET", DAILY);
    if (daily.code === 404) {
      const init = { day: today(), blocks: [], rows: [] };
      if ((await put(c, DAILY, await pack(key2, DAILY, init))).code === 412)
        await unpack(key2, DAILY, (await dav(c, "GET", DAILY)).bytes);
    } else await unpack(key2, DAILY, daily.bytes);
    const secret = await sealLocal(c);
    await db.set({ cfg: { minutes }, secret, cursor: null, status: null, shared: null, policyError: null });
  }
  function today() {
    const d = /* @__PURE__ */ new Date();
    return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
  }
  function newer(a, b) {
    return !b || a.t > b.t || a.t === b.t && !a.v && b.v;
  }
  function merge(map, rows) {
    for (const x of rows) {
      if (!/^[a-f0-9]{32}$/.test(x.h) || !Number.isSafeInteger(x.t) || typeof x.v !== "boolean") throw Error("\u5386\u53F2\u8BB0\u5F55\u683C\u5F0F\u9519\u8BEF");
      if (newer(x, map.get(x.h))) map.set(x.h, x);
    }
  }
  async function block(c, key2, name) {
    if (!/^chunk-[a-f0-9]{32}\.enc$/.test(name)) throw Error("\u5386\u53F2\u7D22\u5F15\u5F02\u5E38");
    const r = await dav(c, "GET", name);
    if (r.code === 404) throw Error("\u5386\u53F2\u5757\u5DF2\u53D8\u5316\u6216\u7F3A\u5931\uFF0C\u8BF7\u91CD\u65B0\u540C\u6B65");
    return unpack(key2, name, r.bytes);
  }
  async function archive(c, key2, blocks, rows, cache, created) {
    const ids = blocks.slice(), tail2 = ids.pop(), map = /* @__PURE__ */ new Map();
    if (tail2) merge(map, cache.get(tail2) ?? await block(c, key2, tail2));
    const cap = Math.floor((LIMIT - 64) / 22);
    let old = tail2;
    if (tail2 && map.size >= cap) {
      ids.push(tail2);
      old = null;
      map.clear();
    }
    merge(map, rows);
    const all2 = [...map.values()];
    for (let i = 0; i < all2.length; i += cap) {
      const file = "chunk-" + newID() + ".enc";
      const buf = await pack(key2, file, all2.slice(i, i + cap));
      if ((await put(c, file, buf)).code === 412) throw Error("\u65B0\u5386\u53F2\u5757\u51B2\u7A81");
      created.push(file);
      ids.push(file);
    }
    return { ids, old };
  }
  async function sync() {
    const c = await connection(), key2 = await dataKey(c.raw);
    const { scope, cursor, local, dirty } = await records.snapshot((await db.get("cursor")).cursor);
    const cache = /* @__PURE__ */ new Map();
    for (let attempt = 0; attempt < 5; attempt++) {
      const cond = !attempt && !local.length && cursor?.tag ? { "If-None-Match": cursor.tag } : {};
      const r = await dav(c, "GET", DAILY, void 0, cond);
      if (r.code === 304 && cond["If-None-Match"] || !local.length && r.tag && cursor?.tag === r.tag) return "\u65E0\u53D8\u5316 \xB7 \u4E0A\u4F20 0 \u6761 \xB7 \u4E0B\u8F7D 0 \u6761";
      if (r.code === 404) throw Error("\u7F3A\u5C11\u65B0\u7248\u5386\u53F2\u5E93\uFF0C\u8BF7\u5728\u8BBE\u7F6E\u9875\u91CD\u65B0\u9A8C\u8BC1\u8FDE\u63A5\u4EE5\u521D\u59CB\u5316 visits.enc\u3002\u65E7\u6587\u4EF6\u4E0D\u4F1A\u88AB\u8986\u76D6\u3002");
      if (!r.tag) throw Error("\u5171\u4EAB\u6587\u4EF6\u4E22\u5931\u6216\u7F3A\u5C11\u5F3A ETag\uFF0C\u5DF2\u505C\u6B62\u5199\u5165");
      let daily;
      try {
        daily = await unpack(key2, DAILY, r.bytes);
      } catch {
        throw Error("\u4E91\u7AEF\u5386\u53F2\u89E3\u5BC6\u5931\u8D25\u3002\u8BF7\u68C0\u67E5\u540C\u6B65\u76EE\u5F55\u6216\u91CD\u65B0\u8FDE\u63A5\uFF0C\u786E\u8BA4\u662F\u5426\u5DF2\u5728\u53E6\u4E00\u7AEF\u91CD\u7F6E\u3002" + resetGuide(c));
      }
      const known2 = new Set(cursor?.blocks || []);
      const remote = /* @__PURE__ */ new Map();
      for (const file of daily.blocks) {
        if (known2.has(file)) continue;
        if (!cache.has(file)) cache.set(file, await block(c, key2, file));
        merge(remote, cache.get(file));
      }
      merge(remote, daily.rows);
      const push = local.filter((x) => newer(x, remote.get(x.h)));
      let tag = r.tag, retired = null;
      if (push.length) {
        const created = [], day = today();
        if (day > daily.day) {
          if (daily.rows.length) {
            const { ids, old } = await archive(c, key2, daily.blocks, daily.rows, cache, created);
            daily.blocks = ids;
            retired = old;
          }
          daily.rows = [];
          daily.day = day;
        }
        const map = /* @__PURE__ */ new Map();
        merge(map, daily.rows);
        merge(map, push);
        daily.rows = [...map.values()];
        const update = await put(c, DAILY, await pack(key2, DAILY, daily), r.tag);
        if (update.code === 412) {
          for (const id of created) await dav(c, "DELETE", id).catch(() => {
          });
          continue;
        }
        tag = update.tag;
      }
      const received = await records.apply(remote, dirty, newer);
      await db.set({ cursor: { tag, blocks: daily.blocks, ...scope ? { scope } : {} } });
      if (retired) await dav(c, "DELETE", retired).catch(() => {
      });
      return "\u4E0A\u4F20 " + push.length + " \u6761 \xB7 \u5408\u5165 " + received + " \u6761 \xB7 \u5386\u53F2 " + daily.blocks.length + " \u5757";
    }
    throw Error("\u591A\u7AEF\u8FDE\u7EED\u5199\u5165\uFF0C\u5DF2\u4FDD\u7559\u672C\u5730\u66F4\u6539\uFF0C\u7A0D\u540E\u91CD\u8BD5");
  }
  async function syncPolicy(guard = (fn) => fn()) {
    const c = await connection(), key2 = await dataKey(c.raw);
    const name = "policy.enc";
    for (let attempt = 0; attempt < 5; attempt++) {
      const { shared, secret, cfg, policyEdit } = await db.get(["shared", "secret", "cfg", "policyEdit"]);
      if (!cfg) return;
      const local = settings(await prefs(), cfg.minutes);
      const base = shared?.base ? settings(shared.base) : null;
      const conditional = !attempt && base && shared.tag && equal(local, base);
      const r = await dav(c, "GET", name, void 0, conditional ? { "If-None-Match": shared.tag } : {});
      if (r.code === 304 && conditional) return;
      if (r.code === 304) throw Error("\u914D\u7F6E\u8BF7\u6C42\u6CA1\u6709\u8FD4\u56DE\u6570\u636E\uFF0C\u8BF7\u91CD\u8BD5");
      if (r.code !== 404 && !r.tag) throw Error("\u7B56\u7565\u6587\u4EF6\u7F3A\u5C11\u5F3A ETag\uFF0C\u672A\u8986\u76D6\u4E91\u7AEF\u914D\u7F6E");
      const data = r.code === 404 ? null : await unpack(key2, name, r.bytes);
      const remote = data == null && r.code === 404 ? null : settings(data, local.minutes);
      const next = reconcile(base, local, remote);
      let tag = r.tag;
      if (r.code === 404 || data?.minutes == null || !equal(next, remote)) {
        const written = await put(c, name, await pack(key2, name, next), tag);
        if (written.code === 412) continue;
        tag = written.tag || null;
      }
      const result2 = await guard(async () => {
        const current = await db.get(["secret", "cfg", "policyEdit", "shared"]);
        if (!current.cfg || !equal(secret, current.secret)) return "disconnected";
        if (!equal(current.shared, shared)) return "retry";
        const latest = settings(await prefs(), current.cfg.minutes);
        const raced = current.policyEdit !== policyEdit || !equal(latest, local);
        const effective = raced ? reconcile(local, latest, next) : next;
        const changed = !equal(latest, effective);
        const patch = { shared: { base: next, tag } };
        if (changed) Object.assign(patch, policy(effective), { cfg: { minutes: effective.minutes } });
        await db.set(patch);
        return { changed, previous: latest, next: effective, again: !equal(next, effective) };
      });
      if (result2 === "retry") continue;
      if (result2 === "disconnected") return;
      return result2;
    }
    throw Error("\u914D\u7F6E\u5199\u5165\u51B2\u7A81\uFF0C\u672C\u673A\u66F4\u6539\u5DF2\u4FDD\u7559\uFF0C\u7A0D\u540E\u91CD\u8BD5");
  }
  async function exportConnection(pass) {
    const c = await connection();
    const { bytes } = await dav(c, "GET", VAULT);
    if (!bytes) throw Error("\u672A\u627E\u5230\u7F51\u76D8\u5BC6\u94A5\u6587\u4EF6");
    const raw = await unlock(pass, bytes);
    if (!equal(raw, c.raw)) throw Error("\u5F53\u524D\u7F51\u76D8\u4E0E\u5DF2\u4FDD\u5B58\u8FDE\u63A5\u4E0D\u5339\u914D");
    const payload = await pack(await dataKey(raw), "readye-recovery", { url: c.url, user: c.user, password: c.password });
    return new Uint8Array([...bytes, ...payload]);
  }
  async function openRecovery(pass, bytes) {
    if (bytes.length < 104 || bytes.length > 65536) throw Error("\u6062\u590D\u6587\u4EF6\u683C\u5F0F\u9519\u8BEF");
    const raw = await unlock(pass, bytes.slice(0, 76));
    const cfg = await unpack(await dataKey(raw), "readye-recovery", bytes.slice(76));
    if (typeof cfg.user !== "string" || typeof cfg.password !== "string" || !davBase(cfg.url).startsWith("https://")) throw Error("\u6062\u590D\u6587\u4EF6\u4E2D\u7684\u8FDE\u63A5\u65E0\u6548");
    return cfg;
  }

  // userscript/tools.js
  var origin = "https://n063h.github.io/readye-releases/downloads/readye.";
  function newerVersion(next, now) {
    const split = (v) => v.split(".").map(Number);
    const a = split(next), b = split(now);
    for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
    return false;
  }
  function tools(root, request, version) {
    const el = (k) => root.getElementById(k);
    const box = document.createElement("div");
    box.innerHTML = `<div class="bar"><button id="updateCheck" class="soft">\u68C0\u67E5\u66F4\u65B0</button><a hidden id="install" target="_blank" rel="noopener noreferrer">\u6253\u5F00\u65B0\u7248\u5B89\u88C5\u9875 \u2197</a></div><p id="updateStatus" role="status"></p>`;
    el("historyImport").append(box);
    const btn = el("updateCheck");
    btn.onclick = () => {
      btn.disabled = true;
      const link = el("install"), note = el("updateStatus");
      link.hidden = true;
      note.textContent = "\u6B63\u5728\u68C0\u67E5\u2026";
      const fail = () => {
        btn.disabled = false;
        note.textContent = "\u68C0\u67E5\u5931\u8D25\uFF0C\u8BF7\u5141\u8BB8 Userscripts \u8BBF\u95EE n063h.github.io \u540E\u91CD\u8BD5\u3002";
      };
      try {
        GM.xmlHttpRequest({
          method: "GET",
          url: origin + "meta.js?check=" + Date.now(),
          responseType: "text",
          timeout: 15e3,
          onerror: fail,
          onabort: fail,
          ontimeout: fail,
          onload: (r) => {
            const latest = /^\/\/\s*@version\s+(\d+\.\d+\.\d+)\s*$/m.exec(r.responseText || r.response || "")?.[1];
            if (r.status !== 200 || !latest) return fail();
            btn.disabled = false;
            const available = newerVersion(latest, version);
            note.textContent = available ? "\u53D1\u73B0 " + latest + "\u3002\u6253\u5F00\u540E\u70B9 Safari \u6269\u5C55 \u2192 Userscripts \u2192 \u66F4\u65B0\uFF0C\u4FDD\u7559\u539F\u6587\u4EF6\u540D\u3002" : "\u5F53\u524D " + version + "\uFF0C\u6CA1\u6709\u66F4\u65B0\u3002";
            link.href = origin + "user.js?v=" + encodeURIComponent(latest);
            link.hidden = !available;
          }
        }).catch(fail);
      } catch {
        fail();
      }
    };
    const details = document.createElement("details");
    details.innerHTML = `<summary>\u5907\u4EFD\u4E0E\u6062\u590D\u8FDE\u63A5</summary>
    <p>\u6062\u590D\u6587\u4EF6\u542B\u52A0\u5BC6\u7684\u7F51\u76D8\u5730\u5740\u3001\u8D26\u53F7\u548C\u5E94\u7528\u5BC6\u7801\u3002\u8BF7\u4FDD\u7BA1\u597D\u6587\u4EF6\u4E0E\u539F\u540C\u6B65\u53E3\u4EE4\u3002\u5B83\u4E0D\u542B\u672A\u4E0A\u4F20\u7684\u672C\u5730\u5386\u53F2\u3002\u66F4\u6362\u5E94\u7528\u5BC6\u7801\u540E\u8BF7\u91CD\u65B0\u5BFC\u51FA\u3002</p>
    <label>\u539F\u540C\u6B65\u53E3\u4EE4<input id="recoveryPass" type="password" autocomplete="off"></label>
    <div class="bar"><button class="soft" id="backup">\u751F\u6210\u52A0\u5BC6\u6587\u4EF6</button><button class="soft" id="restore">\u9009\u62E9\u6062\u590D\u6587\u4EF6</button></div>
    <input type="file" id="restoreFile" hidden><a hidden id="saveBackup" download="readye.connection">\u4FDD\u5B58\u5230\u6587\u4EF6</a><p role="status" id="recoveryStatus"></p>`;
    el("last").after(details);
    const result2 = el("recoveryStatus"), save = el("saveBackup");
    const run = (fn) => async () => {
      const pass = el("recoveryPass").value;
      el("recoveryPass").value = "";
      if (!pass) {
        result2.textContent = "\u8BF7\u5148\u586B\u5199\u539F\u540C\u6B65\u53E3\u4EE4";
        return;
      }
      if (save.hasAttribute("href")) {
        URL.revokeObjectURL(save.href);
        save.removeAttribute("href");
        save.hidden = true;
      }
      result2.textContent = "\u6B63\u5728\u9A8C\u8BC1\u2026";
      try {
        await fn(pass);
      } catch (e) {
        result2.textContent = e.message;
      }
    };
    el("backup").onclick = run(async (pass) => {
      const file = await exportConnection(pass);
      save.href = URL.createObjectURL(new Blob([file], { type: "application/octet-stream" }));
      save.hidden = false;
      result2.textContent = "\u5DF2\u751F\u6210\uFF0C\u70B9\u300C\u4FDD\u5B58\u5230\u6587\u4EF6\u300D\u53E6\u5B58\u4E00\u4EFD\u3002";
    });
    el("restore").onclick = () => {
      el("restoreFile").value = "";
      el("restoreFile").click();
    };
    el("restoreFile").onchange = run(async (pass) => {
      const file = el("restoreFile").files[0];
      if (!file || file.size > 65536) throw Error("\u8BF7\u9009\u62E9 readye.connection");
      const cfg = await openRecovery(pass, new Uint8Array(await file.arrayBuffer()));
      if (!confirm("\u6062\u590D\u5E76\u8FDE\u63A5\u5230 " + new URL(cfg.url).origin + " \uFF1F\u5C06\u4F7F\u7528\u4E91\u7AEF\u914D\u7F6E\u5E76\u5408\u5E76\u672C\u673A\u5386\u53F2\u3002")) {
        result2.textContent = "\u5DF2\u53D6\u6D88";
        return;
      }
      const minutes = (await storage.get("cfg")).cfg?.minutes ?? 5;
      await request("config", { cfg: { ...cfg, minutes, pass } });
      await request("sync");
      location.reload();
    });
  }

  // import.js
  async function prepare(items, days, config, now = Date.now()) {
    const resolve = compile(config), links = /* @__PURE__ */ new Map();
    let total = 0;
    const start2 = days ? now - days * 864e5 : 1;
    for (const item of items) {
      total++;
      if (typeof item?.url !== "string" || item.url.length > 16384) continue;
      const t = Math.floor(item.time_usec != null ? Number(item.time_usec) / 1e3 : item.lastVisitTime);
      if (!Number.isSafeInteger(t) || t < start2 || t > now) continue;
      const url = normalize(item.url, resolve);
      if (url && t > (links.get(url) || 0)) links.set(url, t);
    }
    const list = [...links], rows = [];
    for (let i = 0; i < list.length; i += 200) {
      rows.push(...await Promise.all(list.slice(i, i + 200).map(async ([url, t]) => ({ h: await hash(url), t, v: true }))));
    }
    return { total, rows, config: JSON.stringify(config) };
  }
  async function importBatch(rows, config) {
    if (JSON.stringify(await prefs()) !== config) throw Error("\u7AD9\u70B9\u89C4\u5219\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u9884\u89C8");
    if (!Array.isArray(rows) || rows.length > 1e3 || rows.some((x) => !x || !/^([0-9a-f]{32})$/.test(x.h) || x.v !== true || !Number.isSafeInteger(x.t) || x.t < 1 || x.t > Date.now())) throw Error("\u5386\u53F2\u8BB0\u5F55\u683C\u5F0F\u9519\u8BEF");
    return records.addMissing(rows);
  }
  async function nativeVisits(api, days, config, progress) {
    const now = Date.now(), start2 = days ? now - days * 864e5 : 0, resolve = compile(config);
    const out = [], seen = /* @__PURE__ */ new Set();
    let endTime = now;
    while (endTime >= start2) {
      const page2 = await api.search({ text: "", startTime: start2, endTime, maxResults: 1e3 });
      const pending = page2.filter((item) => {
        if (seen.has(item.url) || !normalize(item.url, resolve)) return false;
        seen.add(item.url);
        return true;
      });
      for (let i = 0; i < pending.length; i += 12) {
        await Promise.all(pending.slice(i, i + 12).map(async ({ url }) => {
          const visits = await api.getVisits({ url });
          let lastVisitTime = 0;
          for (const v of visits) if (v.isLocal === true && v.visitTime >= start2 && v.visitTime <= now) lastVisitTime = Math.max(lastVisitTime, v.visitTime);
          if (lastVisitTime) out.push({ url, lastVisitTime });
        }));
        progress("\u6B63\u5728\u68C0\u67E5\u672C\u673A\u8BBF\u95EE\u8BB0\u5F55\uFF0C\u5DF2\u5339\u914D " + out.length + " \u4E2A\u7F51\u5740\u2026");
      }
      if (page2.length < 1e3) break;
      const next = Math.min(...page2.map((x) => x.lastVisitTime));
      if (!(next < endTime)) throw Error("\u5386\u53F2\u5206\u9875\u65E0\u6CD5\u7EE7\u7EED\uFF0C\u8BF7\u7F29\u77ED\u65F6\u95F4\u8303\u56F4\u6216\u4F7F\u7528\u6587\u4EF6\u5BFC\u5165");
      endTime = next;
    }
    return out;
  }

  // history.js
  async function mark(raw, toggle = false) {
    const url = normalize(raw, compile(await prefs()));
    if (!url) return;
    const h = await hash(url);
    return records.change(h, (old) => {
      if (!toggle && old?.v) return;
      return { h, t: Math.max(Date.now(), (old?.t || 0) + 1), v: !old?.v };
    });
  }
  async function check(urls, resolve) {
    const pending = /* @__PURE__ */ new Map();
    const hashes = await Promise.all(urls.slice(0, 300).map(async (raw) => {
      const url = normalize(raw, resolve);
      if (!url) return null;
      if (!pending.has(url)) pending.set(url, hash(url));
      return pending.get(url);
    }));
    return records.read(hashes);
  }

  // panel.js
  async function mount(root, chrome) {
    const $ = (id) => root.getElementById(id);
    let timer;
    function toast(msg) {
      $("toast").textContent = msg;
      $("toast").hidden = false;
      clearTimeout(timer);
      timer = setTimeout(() => $("toast").hidden = true, 4200);
    }
    function action(fn) {
      return async (e) => {
        e.preventDefault();
        try {
          await fn(e);
        } catch (err2) {
          toast(err2.message);
        }
      };
    }
    async function request(type, data = {}) {
      const res = await chrome.runtime.sendMessage({ type, ...data });
      if (res.error) throw Error(res.error);
      return res.value;
    }
    async function grant(origin2) {
      if (!await chrome.permissions.request({ origins: [pattern(origin2)] })) throw Error("\u672A\u53D6\u5F97\u7F51\u7AD9\u6743\u9650");
    }
    async function commit(config, progress = () => {
    }) {
      const origins = permissions(config);
      if (origins.length) {
        progress("\u6B63\u5728\u8BF7\u6C42\u7F51\u7AD9\u6743\u9650\uFF0C\u8BF7\u5728\u6D4F\u89C8\u5668\u5F39\u7A97\u4E2D\u786E\u8BA4\u2026");
        if (!await chrome.permissions.request({ origins })) throw Error("\u672A\u6388\u6743\uFF0C\u672A\u66F4\u6539\u7B56\u7565");
      }
      progress("\u6B63\u5728\u4FDD\u5B58\u89C4\u5219\u2026");
      return request("rules", { config });
    }
    function upsert(config, rule, prior) {
      const rules = config.rules.filter((r) => key(r) !== prior && key(r) !== key(rule));
      return { ...config, rules: [...rules, rule] };
    }
    const names = { deny: "\u767D\u540D\u5355 \xB7 \u9ED8\u8BA4\u6392\u9664", allow: "\u9ED1\u540D\u5355 \xB7 \u9ED8\u8BA4\u5141\u8BB8" };
    const modes = { color: "\u53D8\u8272", fade: "\u6DE1\u5316", tick: "\u6253\u52FE", line: "\u4E0B\u5212\u7EBF", fill: "\u5E95\u8272" };
    function button(text, fn) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "soft";
      b.textContent = text;
      b.onclick = action(fn);
      return b;
    }
    async function status() {
      const { cfg, status: status2, policyError } = await db.get(["cfg", "status", "policyError"]);
      $("sync").disabled = !cfg;
      $("last").textContent = status2 ? new Date(status2.time).toLocaleString() + " \xB7 " + (status2.error || status2.detail) : cfg ? "\u5C1A\u672A\u540C\u6B65" : "\u672A\u914D\u7F6E WebDAV";
      if ($("state")) {
        $("state").textContent = cfg ? cfg.minutes ? "\u6BCF " + cfg.minutes + " \u5206\u949F" : "\u5386\u53F2\u624B\u52A8 \xB7 \u914D\u7F6E\u6BCF 5 \u5206\u949F" : "\u5173\u95ED";
        $("off").disabled = !cfg;
        if (cfg) $("minutes").value = cfg.minutes;
        $("policyError").textContent = policyError ? "\u914D\u7F6E\u540C\u6B65\u672A\u5B8C\u6210\uFF1A" + policyError : "";
      }
    }
    $("sync").onclick = action(async () => {
      $("sync").disabled = true;
      $("last").textContent = "\u540C\u6B65\u4E2D\u2026";
      try {
        await request("sync");
      } finally {
        await status();
      }
    });
    chrome.storage.onChanged.addListener((ch) => {
      if (ch.status || ch.cfg || ch.policyError) status();
    });
    await status();
    if ($("toggle")) {
      $("open").onclick = () => chrome.runtime.openOptionsPage();
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      try {
        let apply = function(target) {
          return action(async () => {
            const rule = { ...defaults(origin2), ...site || {}, origin: origin2, path: target, action: next };
            await commit(upsert(config, rule));
            window.close();
          });
        };
        const origin2 = parseOrigin(tab.url);
        const config = await prefs(), match = compile(config)(tab.url);
        $("host").textContent = origin2.split("//")[1];
        const list = match.action === "list";
        $("note").textContent = (list ? "\u4EC5\u663E\u793A\u7B26\u5408\u89C4\u5219\u7684\u94FE\u63A5\uFF0C\u4E0D\u8BB0\u5F55\u672C\u9875" : labels[match.action]) + "\n" + (match.implicit ? names[config.fallback] : "\u5339\u914D " + key(match));
        const site = config.rules.find((r) => r.origin === origin2 && r.path === "/*");
        const next = match.action === "deny" || list ? "allow" : "deny";
        const path = match.implicit || match.path === "/*" ? "/*" : match.path;
        $("toggle").textContent = labels[next] + (path === "/*" ? "\u672C\u7AD9" : "\u6B64\u8DEF\u5F84\u89C4\u5219");
        $("toggle").disabled = false;
        $("toggle").onclick = apply(path);
        if (path !== "/*") {
          const b = button(labels[next] + "\u672C\u7AD9 \xB7 \u4FDD\u7559\u8DEF\u5F84\u4F8B\u5916", () => {
          });
          b.id = "siteToggle";
          b.onclick = apply("/*");
          $("toggle").after(b);
        }
      } catch {
        $("toggle").textContent = "\u8BF7\u5728\u666E\u901A\u7F51\u9875\u4E2D\u4F7F\u7528";
      }
    } else {
      let progress = function(text) {
        $("result").textContent = text;
      }, showMode = function(fallback) {
        for (const b of choices) b.setAttribute("aria-pressed", String(b.id === fallback));
        $("explain").textContent = fallback === "deny" ? "\u53EA\u8BB0\u5F55\u5141\u8BB8\u6216\u4EC5\u8BB0\u5F55\u7684\u5730\u5740\u3002" : "\u9ED8\u8BA4\u8BB0\u5F55\u5E76\u6807\u8BB0\u6240\u6709\u53EF\u8BBF\u95EE\u7684\u7F51\u9875\uFF0C\u8BF7\u6392\u9664\u654F\u611F\u7F51\u7AD9\u3002";
      }, preview = function() {
        for (const b of $("modes").children) b.className = b.dataset.mode === mode ? "" : "soft";
        const c = autoColor && matchMedia("(prefers-color-scheme: dark)").matches ? "#cde6cd" : $("color").value;
        $("resetColor").hidden = autoColor || mode === "fade";
        $("opacity").hidden = mode !== "fade";
        $("color").hidden = mode === "fade";
        $("example").textContent = "\u5DF2\u8BFB\u94FE\u63A5" + (mode === "tick" ? " \u2713" : "");
        $("example").style.cssText = { color: "color:" + c, tick: "color:" + c, fill: "background:" + c + "33", line: "text-decoration:underline 2px " + c, fade: "opacity:" + $("opacity").value / 100 }[mode];
      }, edit = function(r) {
        editing = r.origin ? key(r) : null;
        $("behavior").value = r.action;
        $("behavior").onchange();
        $("edit").hidden = false;
        $("site").value = r.origin;
        for (const k of ["path", "selector", "color", "opacity"]) $(k).value = r[k];
        autoColor = r.autoColor === true;
        mode = r.mode;
        preview();
        $("site").focus();
      }, discard = function() {
        prepared = null;
        $("confirmImport").hidden = true;
        $("source").value = "";
        summary("");
      }, busyImport = function(value) {
        for (const k of ["native", "choose", "days", "write", "discard"]) $(k).disabled = value;
      }, clearSecrets = function() {
        for (const k of ["password", "pass", "confirm"]) $(k).value = "";
      };
      let autoColor, mode, editing, config = await prefs();
      const choices = [$("allow"), $("deny")];
      let switching = false;
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && (changes.fallback || changes.rules) && !switching) {
          progress("");
          list().catch((e) => progress(e.message));
        }
      });
      for (const b of choices) {
        b.onclick = action(async () => {
          if (switching) return;
          switching = true;
          for (const item of choices) item.disabled = true;
          const fallback = b.id;
          try {
            const warning = await commit({ ...config, fallback }, progress);
            await list();
            progress(warning || "\u5DF2\u542F\u7528" + names[fallback]);
          } catch (err2) {
            await list();
            progress("\u5207\u6362\u672A\u5B8C\u6210 \xB7 " + err2.message);
          } finally {
            switching = false;
            for (const item of choices) item.disabled = false;
          }
        });
      }
      $("behavior").onchange = () => $("styling").hidden = $("behavior").value !== "allow";
      for (const [k, v] of Object.entries(modes)) {
        const b = button(v, () => {
          mode = k;
          preview();
        });
        b.dataset.mode = k;
        $("modes").append(b);
      }
      $("resetColor").onclick = () => {
        autoColor = true;
        $("color").value = defaults("").color;
        preview();
      };
      $("color").oninput = () => {
        autoColor = false;
        preview();
      };
      $("opacity").oninput = preview;
      matchMedia("(prefers-color-scheme: dark)").addEventListener("change", preview);
      let missing = [];
      $("grant").onclick = action(async () => {
        if (!await chrome.permissions.request({ origins: missing })) throw Error("\u672A\u6388\u6743\uFF0C\u914D\u7F6E\u4ECD\u4FDD\u7559");
        await request("grant");
        await list();
      });
      async function list() {
        $("sites").replaceChildren();
        config = await prefs();
        showMode(config.fallback);
        if (chrome.permissions.contains) {
          const origins = permissions(config);
          missing = (await Promise.all(origins.map(async (p) => await chrome.permissions.contains({ origins: [p] }) ? null : p))).filter(Boolean);
          $("grantBox").hidden = !missing.length;
          $("grantText").textContent = "\u914D\u7F6E\u5DF2\u4FDD\u5B58\uFF0C\u4EE5\u4E0B\u8303\u56F4\u5C1A\u672A\u6388\u6743\uFF1A" + missing.join("\u3001");
        }
        const rules = config.rules;
        if (!rules.length) $("sites").append(Object.assign(document.createElement("p"), { textContent: "\u5C1A\u65E0\u4F8B\u5916\u3002\u70B9\u51FB\u300C\u65B0\u589E\u89C4\u5219\u300D\u6DFB\u52A0\u7AD9\u70B9\u3002" }));
        for (const r of rules) {
          const row = document.createElement("div"), name = document.createElement("div");
          row.className = "bar";
          name.textContent = r.origin;
          name.append(Object.assign(document.createElement("small"), { textContent: r.path + (r.action === "allow" ? " \xB7 " + modes[r.mode] + (r.selector ? " \xB7 " + r.selector : "") : "") }));
          const tag = document.createElement("span");
          tag.textContent = labels[r.action];
          tag.dataset.action = r.action;
          row.append(name, tag, button("\u7F16\u8F91", () => edit(r)), button("\u79FB\u9664", async () => {
            await commit({ ...config, rules: rules.filter((x) => x !== r) });
            $("edit").hidden = true;
            await list();
          }));
          $("sites").append(row);
        }
      }
      $("new").onclick = () => edit(defaults(""));
      $("cancel").onclick = () => $("edit").hidden = true;
      $("edit").onsubmit = action(async () => {
        const raw = $("site").value.trim(), origin2 = parseOrigin(raw);
        const u = new URL(raw.includes("://") ? raw : "https://" + raw);
        const path = u.pathname !== "/" || u.search || u.hash ? u.pathname + u.search + u.hash : $("path").value.trim();
        const selector = $("selector").value.trim(), behavior = $("behavior").value;
        if (!path.startsWith("/")) throw Error("\u8DEF\u5F84\u987B\u4EE5 / \u5F00\u5934");
        if (selector) document.querySelector(selector);
        const rule = { origin: origin2, path, selector, mode, autoColor, color: $("color").value, opacity: +$("opacity").value, action: behavior };
        if (config.rules.some((r) => key(r) === key(rule) && key(rule) !== editing)) throw Error("\u8BE5\u89C4\u5219\u5DF2\u5B58\u5728\uFF0C\u8BF7\u7F16\u8F91\u539F\u89C4\u5219");
        await commit(upsert(config, rule, editing));
        $("edit").hidden = true;
        await list();
        toast("\u5DF2\u4FDD\u5B58");
      });
      await list();
      const { cfg } = await db.get("cfg");
      if (cfg) {
        $("minutes").value = cfg.minutes;
        const info = await request("info").catch(() => null);
        if (info) for (const k of ["url", "user"]) $(k).value = info[k];
      }
      let prepared = null;
      const summary = (text) => $("summary").textContent = text;
      async function previewHistory(read2) {
        discard();
        busyImport(true);
        try {
          const days = +$("days").value;
          summary("\u6B63\u5728\u8BFB\u53D6\u5386\u53F2\u2026");
          const cfg2 = await prefs();
          const items = await read2(days, cfg2);
          prepared = await prepare(items, days, cfg2);
          const connected = !!(await db.get("cfg")).cfg;
          summary("\u7B26\u5408\u89C4\u5219\u7684\u72EC\u7ACB\u7F51\u5740 " + prepared.rows.length + " \u4E2A\uFF0C\u5DF2\u6709\u72B6\u6001\u5C06\u8DF3\u8FC7\u3002" + (connected ? "\u786E\u8BA4\u540E\u5C06\u5199\u5165\u672C\u673A\u5E76\u540C\u6B65\u5230\u5F53\u524D\u7F51\u76D8\u3002" : "\u672A\u8FDE\u63A5\u7F51\u76D8\uFF0C\u5C06\u5148\u4FDD\u5B58\u5230\u672C\u673A\uFF0C\u8FDE\u63A5\u540E\u53C2\u4E0E\u540C\u6B65\u3002"));
          $("write").textContent = connected ? "\u5BFC\u5165\u5E76\u540C\u6B65" : "\u5BFC\u5165\u5230\u672C\u673A";
          $("confirmImport").hidden = !prepared.rows.length;
        } catch (e) {
          summary(e.message || String(e));
        } finally {
          busyImport(false);
        }
      }
      $("days").onchange = $("discard").onclick = discard;
      $("choose").onclick = () => {
        $("source").value = "";
        $("source").click();
      };
      $("source").onchange = () => {
        const file = $("source").files[0];
        if (!file) return;
        previewHistory(async () => {
          if (file.size > 64 * 1024 * 1024) throw Error("\u6587\u4EF6\u8D85\u8FC7 64 MiB\uFF0C\u8BF7\u5206\u6279\u5BFC\u51FA");
          const data = JSON.parse((await file.text()).replace(/^\uFEFF/, ""));
          const rows = data.history || data["Browser History"];
          if (!Array.isArray(rows)) throw Error("\u8BF7\u9009\u62E9 Safari \u6216 Chrome \u7684\u5386\u53F2 JSON\uFF0C\u4E0D\u8981\u9009\u62E9\u5BC6\u7801\u6587\u4EF6\u3002");
          return rows;
        });
      };
      if (chrome.permissions.contains) {
        $("native").hidden = false;
        $("native").onclick = async () => {
          const req = { permissions: ["history"] };
          try {
            if (!await chrome.permissions.request(req)) {
              summary("\u672A\u6388\u6743\uFF0C\u4E0D\u4F1A\u8BFB\u53D6\u5386\u53F2\u3002");
              return;
            }
            await previewHistory(async (days, config2) => {
              try {
                return await nativeVisits(chrome.history, days, config2, summary);
              } finally {
                await chrome.permissions.remove(req);
              }
            });
          } catch (e) {
            summary(e.message || String(e));
          }
        };
      }
      $("write").onclick = async () => {
        if (!prepared) return;
        const { rows, config: config2 } = prepared;
        busyImport(true);
        let added = 0;
        try {
          for (let i = 0; i < rows.length; i += 500) {
            summary("\u5DF2\u68C0\u67E5 " + i + " / " + rows.length + "\uFF0C\u8BF7\u4FDD\u6301\u9875\u9762\u6253\u5F00\u2026");
            added += await request("import", { rows: rows.slice(i, i + 500), config: config2, last: i + 500 >= rows.length });
          }
          discard();
          const done = "\u65B0\u589E " + added + " \u6761\uFF0C\u8DF3\u8FC7 " + (rows.length - added) + " \u6761\u3002";
          summary(done);
          if ((await db.get("cfg")).cfg) {
            summary(done + " \u6B63\u5728\u52A0\u5BC6\u540C\u6B65\u2026");
            try {
              await request("sync");
              summary(done + " \u5DF2\u5B8C\u6210\u540C\u6B65\u3002");
            } catch (e) {
              summary(done + " \u5DF2\u4FDD\u5B58\u5728\u672C\u673A\uFF0C\u5F85\u540C\u6B65\uFF1A" + e.message);
            }
          }
        } catch (e) {
          summary("\u5DF2\u5199\u5165 " + added + " \u6761\u3002" + e.message);
        } finally {
          busyImport(false);
        }
      };
      $("url").oninput = $("user").oninput = clearSecrets;
      $("minutes").onchange = action(async () => {
        await request("interval", { minutes: +$("minutes").value });
        await status();
      });
      async function showFolder() {
        const info = await request("info").catch(() => null);
        $("folder").textContent = info ? "\u4E91\u7AEF\u76EE\u5F55 \xB7 " + davBase(info.url) : "\u4E91\u7AEF\u76EE\u5F55\u4E3A\u6240\u586B\u7236\u76EE\u5F55\u4E0B\u7684 readye/\u3002";
      }
      await showFolder();
      $("dav").onsubmit = action(async () => {
        $("failure").textContent = "";
        if ($("pass").value !== $("confirm").value) {
          $("failure").textContent = "\u4E24\u6B21\u8F93\u5165\u7684\u540C\u6B65\u53E3\u4EE4\u4E0D\u540C\uFF0C\u8BF7\u91CD\u65B0\u786E\u8BA4\u3002\u672A\u8FDE\u63A5\u7F51\u76D8\u3002";
          return;
        }
        const cfg2 = { pass: $("pass").value, url: $("url").value.trim(), user: $("user").value.trim(), password: $("password").value, minutes: +$("minutes").value };
        await grant(davBase(cfg2.url));
        const submit = $("dav").querySelector("button:last-child");
        submit.disabled = true;
        submit.textContent = "\u9A8C\u8BC1\u4E2D\u2026";
        try {
          discard();
          await request("config", { cfg: cfg2 });
          $("storageNote").textContent = "\u8FDE\u63A5\u5DF2\u4FDD\u5B58\u5E76\u56DE\u8BFB\u9A8C\u8BC1\u3002\u5BC6\u7801\u65E0\u9700\u91CD\u590D\u586B\u5199\u3002";
          clearSecrets();
          await status();
          await list();
          toast("\u5DF2\u8FDE\u63A5\u5E76\u540C\u6B65\u914D\u7F6E");
          await showFolder();
        } catch (e) {
          await status();
          $("failure").textContent = e.message || String(e);
        } finally {
          submit.disabled = false;
          submit.textContent = "\u9A8C\u8BC1\u5E76\u8FDE\u63A5";
        }
      });
      $("off").onclick = action(async () => {
        discard();
        await request("config", { cfg: null });
        $("dav").reset();
        $("storageNote").textContent = "\u5DF2\u65AD\u5F00\u8FDE\u63A5\u3002";
        await status();
        await showFolder();
        toast("\u5DF2\u65AD\u5F00\u8FDE\u63A5");
      });
    }
  }

  // inline:assets
  function startReadyeMarker(chrome) {
    if (globalThis.__readye) return;
    globalThis.__readye = true;
    const attr = "data-readye-seen", style = document.createElement("style");
    const send = async (type, fields2 = {}) => (await chrome.runtime.sendMessage({ type, href: location.href, ...fields2 })).value;
    let rule, version = 0, timer, last = location.href, seen = /* @__PURE__ */ new WeakMap();
    function clear() {
      for (const a of document.querySelectorAll("[" + attr + "]")) a.removeAttribute(attr);
      style.remove();
      seen = /* @__PURE__ */ new WeakMap();
    }
    const dark = matchMedia("(prefers-color-scheme: dark)");
    function darkPage() {
      for (const el of [document.body, document.documentElement]) {
        if (!el) continue;
        const bg = getComputedStyle(el).backgroundColor.match(/^rgba?\(([^)]+)\)/);
        if (!bg) continue;
        const [r, g, b, a = 1] = bg[1].split(",").map(Number);
        if (a >= 0.8) return r * 0.2126 + g * 0.7152 + b * 0.0722 < 128;
      }
      return dark.matches;
    }
    function repaint() {
      if (rule?.autoColor && ["allow", "list"].includes(rule.action)) paint();
    }
    dark.addEventListener("change", repaint);
    const themeObserver = new MutationObserver(repaint);
    for (const el of [document.body, document.documentElement]) if (el) themeObserver.observe(el, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
    function paint() {
      const tintColor = rule.autoColor && darkPage() ? "#cde6cd" : rule.color;
      const a = "a[" + attr + "][" + attr + "]";
      const tint = a + " {color:" + tintColor + " !important}";
      const css = {
        color: tint + a + " :is(span,strong,b,em){color:inherit!important}",
        fade: a + "{opacity:" + rule.opacity / 100 + "!important}",
        tick: a + '::after{content:" \u2713"!important;color:' + tintColor + "!important;font-weight:bold!important}",
        line: a + "{text-decoration:underline 2px " + tintColor + "!important;text-underline-offset:3px!important}",
        fill: a + "{background-color:" + tintColor + "33!important;border-radius:3px!important}"
      }[rule.mode];
      if (css !== style.textContent) style.textContent = css;
      if (!style.isConnected) (document.head || document.documentElement).append(style);
    }
    async function scan() {
      if (!rule || rule.action === "record" || !chrome.runtime?.id) return;
      const token = ++version;
      const list = [...document.links].filter((a) => a.tagName === "A" && (!rule.selector || a.matches(rule.selector)) && seen.get(a) !== a.href);
      for (let i = 0; i < list.length; i += 300) {
        const batch = list.slice(i, i + 300), urls = batch.map((a) => a.href);
        const flags = await send("check", { urls });
        if (token !== version || !flags) return;
        batch.forEach((a, j) => {
          if (a.href === urls[j]) {
            seen.set(a, urls[j]);
            a.toggleAttribute(attr, flags[j]);
          }
        });
      }
    }
    function queue() {
      if (!timer) timer = setTimeout(() => {
        timer = null;
        scan().catch(() => {
        });
      }, 120);
    }
    async function refresh2() {
      const url = location.href, next = await send("init");
      if (url !== location.href) return;
      version++;
      if (JSON.stringify(next) !== JSON.stringify(rule)) {
        clear();
        rule = next;
        if (rule && rule.action !== "record") paint();
      }
      seen = /* @__PURE__ */ new WeakMap();
      queue();
    }
    const observer = new MutationObserver(queue);
    observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["href"] });
    chrome.runtime.onMessage.addListener((m) => {
      if (m.refresh) refresh2().catch(clear);
    });
    addEventListener("pageshow", () => refresh2().catch(clear));
    globalThis.navigation?.addEventListener("navigatesuccess", () => {
      if (location.href === last) return;
      last = location.href;
      clear();
      rule = null;
      if (!document.prerendering) send("visit").catch(() => {
      });
      refresh2().catch(clear);
    });
    refresh2().catch(clear);
  }
  var paintPage = startReadyeMarker;
  var markup = '<main><header><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAGY0lEQVR4Ad3BYWxcBQHA8f9779677q7co7wtbOf5DqzLGZa52GeIzC8FTErCiPEycJLKgo12CWgi41x6LGLJdiXeRvwACdaM6ZhOE3JEUeIMxqFkibLbsjVD6hxdz/Pm0l7gHb13vfd6PW+2C83yrtdu7a34+/FxJzCPdC4dArqBLqADCNAcBeAkcBQ4bASNLHUIuEjn0gFgAOjxyT6v2qLil/0okkIz2BWbolPEnDSxHKsMHAD6jKBR4CoCV0nn0huAX/tkX3soEKJVaeVGmrAnyBayWI51HviyETTOMofEHOlcegPwJ82nhdrb2vF6vNxoiqSgrdJwpp1bSk7pwd6dva8P7h8cY5bErHQuHQCOaT4tFFbDCILASiEIAje33Iw9bftLTqmrd2fvTwf3D5apEfnIgE/2tesBnZVKD+j4ZF87MMAskZp0Lh0CekKBEIIgsFIJgkAoEKKmJ51Lh6jxMKPbJ/u8rUorTTF1CSp5mDb5H6EFJA08QRA8zKdVacUn+7yWY3UDz4rM6FJbVJbddBFKf4XyEEzlYLoI00Wo5MH+B5TegqmLNKK2qNR0UeNhRodf9rOsposwmYaqTV3VKSifhWoF5BD1+GU/NR3UeJgRUCSF5TMNk6egalPP0Mgl+l56gxPncnRuup3+b8WI6O24USSFmgA1Is3gZKE6ST3D2TzbBl7hxLkclx07PUI03seHlkUjIs0wdYl6hrN5os/8knzBYq68aXJ86DSNiDTDtImbfMFiezJFvmDhxiuLNCJyg+QLFtFnfsWFSx/gJhJazeY7PkkjIs0geJjLdip880e/YTg7jhst4ONI31YU2UsjIs0gtnGF7VR4ZN+rHH/nX7jRAj5S399GUFNBVGlEpBk8a7niicHfc+z0CG4UWeJnsa8QCWngWQOCh0ZEmsFzK0hr6HvpDV75yzu4UWSJQ09G+fz6IAgKKOtZCA8LYDsOx4fOUHZsNm/cxE0+H4u1L3Wag384RT0vPHY/nZtuA8ED3g0gtLAQHhrIjY8RjX+PCxdzXBZcvYYj/XuJ6GEW6uDvXmPfkZ9Tz8A3vsQDX4iA1AbKHSCuYqFEGkgcOsiFizmuyI2PEY3HGM6MshCvvfVn+l58nnriX3+IR7d8FVZ9EVoMEFexGCINDJ3/J1fLmybReIzhzCjzOXYyzWPP/ZB6Hr3/Ab7zUA/IOoiruBYiDWxs/zRu8qZJNB5jODOKmxPv/p1H9jyN7Ti42Xr3vQzseJzrJdLAk1/rRlNV3ORNk2g8xnBmlLmGM6Ns3/M0tuPgprPD4Llvf5elINLAbeuCpBJJNFXFTd40icZjDGdGuezCxRzReIy8aeJm88bPcmh3P4ossxREFiCih0klkmiqipu8aRKNxzg+dIbte35A3jRxE9HD/GTXbhRZZqmILFBED5NKJNFUFTd50yQajzGcGcVNRA+TSiTRVJWlJLIIET1MKpFEU1UWQ1NVBnc9haaqLDWRRYroYVKJJJqqshCaqpJKJInoYZaDyDWI6GFSiSSaqjIfRZZ54YldRPQwy0XkGkX0MKlEEk1VcaPIMod299PZYbCcPFyHiB4mlUgSjcfImyZzPbvjcTo7DK5499K/efntNzFLFo2sDbTRc9c9rAu00YiH6xTRw6QSSfpefJ7jQ2fQVJX+nl623n0vV2TeH+ep3/4Cp1JhITLvj/Pe+H/48bYdyJLEfDwsgYgeJpVIUs/fRs/hVCosxnjxQ05l3+PO8HrmI/IxJzKjYFdslsud4fXIksRirPbfxOdCn8KNXbGpKVDjYcbJolPsDHgDLAe9bTV7tzzMy2+/iVmyaGRtoI2eu+5BliTcFJ0iNSep8TDjqDlpdq5rXcdy+cytn2DvlodZCuakSc1RakRmHLYcqzxhT7DSTdgTWI5VBg5TI1JjBI0scCBbyFKtVlmpqtUq2UKWmgNG0MhSI/KRPsuxzmcKGVaqTCGD5VjngT5mScwa3D9Y7t3Z+8eSU3rQnrb9qldFEARWgmq1SqaQIW/lx4D7jKCRZZbEHIP7B8d6d/a+XnJKXYVy4ZYWTwuKpHAjTdgTjHwwQqFcOA/cZwSNs8wh4CKdSweAAaDHJ/u8aouKX/ajSArNYFdsik4Rc9LEcqwycADoM4JGgasIzCOdS4eAbqAL6AACNEcBOAkcBQ4bQSPL/6v/AmfRQdLpIhnWAAAAAElFTkSuQmCC"><strong>\u9605\u67D3 <small>readye</small></strong><span class="spacer"></span><small>\u811A\u672C\u7248 0.7.0</small></header>\n<h1>\u5DF2\u8BFB\u6807\u8BB0</h1><p>\u5148\u8BBE\u5B9A\u9ED8\u8BA4\u884C\u4E3A\uFF0C\u518D\u4E3A\u7F51\u7AD9\u6216\u8DEF\u5F84\u6DFB\u52A0\u4F8B\u5916\u3002</p>\n<section><h2>\u9ED8\u8BA4\u7B56\u7565</h2>\n<div class="grid" id="choices"><button id="deny" aria-pressed="true">\u767D\u540D\u5355 \xB7 \u9ED8\u8BA4\u6392\u9664</button><button id="allow" aria-pressed="false">\u9ED1\u540D\u5355 \xB7 \u9ED8\u8BA4\u5141\u8BB8</button></div>\n<p id="explain"></p><div role="status" id="result"></div><p>\u4EC5\u5BF9\u5DF2\u6388\u6743\u7ED9\u811A\u672C\u7BA1\u7406\u5668\u7684 HTTPS \u9875\u9762\u751F\u6548\u3002\u65E2\u6709\u89C4\u5219\u7EE7\u7EED\u751F\u6548\u3002</p></section>\n<section><div class="bar"><h2>\u81EA\u5B9A\u4E49\u89C4\u5219</h2><button id="new">\uFF0B \u65B0\u589E\u89C4\u5219</button></div>\n<div id="grantBox" hidden><p id="grantText"></p><button id="grant" class="soft">\u6388\u6743\u7F3A\u5C11\u7684\u7F51\u7AD9</button></div><div id="sites"></div>\n<form id="edit" hidden>\n<div class="grid"><label>\u57DF\u540D\u6216\u7F51\u5740<input id="site" placeholder="*.example.com" required></label>\n<label>\u76EE\u6807\u8DEF\u5F84 \xB7 * \u5339\u914D\u4EFB\u610F\u5B57\u7B26<input id="path" placeholder="/t/*" value="/*" maxlength="2048" required></label></div>\n<label>\u884C\u4E3A<select id="behavior"><option value="allow">\u5141\u8BB8 \xB7 \u8BB0\u5F55\u8BBF\u95EE\u5E76\u663E\u793A\u6807\u8BB0</option><option value="record">\u4EC5\u8BB0\u5F55 \xB7 \u9875\u9762\u4E0D\u663E\u793A\u6807\u8BB0</option><option value="deny">\u6392\u9664 \xB7 \u4E0D\u8BB0\u5F55\u4E5F\u4E0D\u663E\u793A</option></select></label>\n<div id="styling"><label>\u4EC5\u6807\u8BB0\u5339\u914D\u7684\u94FE\u63A5 \xB7 \u53EF\u9009 CSS \u9009\u62E9\u5668<input id="selector" placeholder=".item_title a"></label>\n<div class="bar" id="modes"></div>\n<div class="bar sample"><span>\u672A\u8BFB\u94FE\u63A5</span><span id="example">\u5DF2\u8BFB\u94FE\u63A5</span><span class="spacer"></span><button type="button" class="soft" id="resetColor" hidden>\u6062\u590D\u9ED8\u8BA4\u8272</button><input type="color" title="\u6807\u8BB0\u989C\u8272" id="color"><input type="range" title="\u4E0D\u900F\u660E\u5EA6" id="opacity" min="15" max="90"></div></div>\n<div class="bar"><span class="spacer"></span><button type="button" class="soft" id="cancel">\u53D6\u6D88</button><button>\u4FDD\u5B58\u89C4\u5219</button></div>\n</form></section>\n<section><div class="bar"><h2>WebDAV \xB7 \u7AEF\u5230\u7AEF\u52A0\u5BC6</h2><span id="state"></span></div>\n<p>\u5404\u8BBE\u5907\u4F7F\u7528\u540C\u4E00\u76EE\u5F55\u3002\u81EA\u52A8\u5408\u5E76\u5DF2\u8BFB\u548C\u53D6\u6D88\u5DF2\u8BFB\u8BB0\u5F55\u3002\u9ED8\u8BA4\u6A21\u5F0F\u3001\u5168\u90E8\u89C4\u5219\u3001\u6837\u5F0F\u548C\u68C0\u67E5\u9891\u7387\u4F1A\u81EA\u52A8\u52A0\u5BC6\u540C\u6B65\uFF0C\u5305\u62EC\u5220\u9664\u64CD\u4F5C\u3002\u9996\u6B21\u8FDE\u63A5\u4EE5\u5DF2\u6709\u4E91\u7AEF\u914D\u7F6E\u4E3A\u51C6\uFF1B\u7A7A\u5E93\u4F7F\u7528\u672C\u673A\u914D\u7F6E\u3002</p>\n<p id="storageNote" hidden></p><p id="folder"></p><form id="dav">\n<label>\u670D\u52A1\u5668\u76EE\u5F55<input id="url" type="url" placeholder="https://dav.jianguoyun.com/dav/" required></label>\n<div class="grid"><label>\u8D26\u53F7<input id="user" autocomplete="off"></label><label>\u5E94\u7528\u5BC6\u7801<input type="password" id="password" autocomplete="new-password"></label></div>\n<div class="grid"><label>\u81EA\u5B9A\u4E49\u540C\u6B65\u53E3\u4EE4<input id="pass" type="password" autocomplete="new-password" placeholder="\u5EFA\u8BAE\u4F7F\u7528\u72EC\u7ACB\u957F\u53E3\u4EE4" required></label><label>\u786E\u8BA4\u540C\u6B65\u53E3\u4EE4<input id="confirm" type="password" autocomplete="new-password" required></label></div>\n<label>\u68C0\u67E5\u9891\u7387<select id="minutes"><option value="0">\u5386\u53F2\u4EC5\u624B\u52A8\uFF0C\u914D\u7F6E\u6BCF 5 \u5206\u949F\u68C0\u67E5</option><option value="1">\u6BCF\u5206\u949F</option><option value="5" selected>\u6BCF 5 \u5206\u949F</option><option value="15">\u6BCF 15 \u5206\u949F</option><option value="60">\u6BCF\u5C0F\u65F6</option></select></label>\n<p>\u5404\u7AEF\u4F7F\u7528\u540C\u4E00\u540C\u6B65\u53E3\u4EE4\u3002\u8BF7\u5355\u72EC\u4FDD\u7BA1\uFF0C\u9057\u5931\u540E\u65E0\u6CD5\u901A\u8FC7\u8D26\u53F7\u627E\u56DE\u3002\u51ED\u636E\u5BC6\u6587\u4E0E\u672C\u673A\u5BC6\u94A5\u540C\u5B58\u811A\u672C\u7BA1\u7406\u5668\u3002\u8BF7\u4F7F\u7528\u4E13\u7528\u5E94\u7528\u5BC6\u7801\u3002\u8FDE\u63A5\u4F1A\u9A8C\u8BC1\u6761\u4EF6\u5199\u5165\uFF0C\u5E76\u5728\u7A7A\u76EE\u5F55\u521D\u59CB\u5316\u5BC6\u94A5\u3002\u6240\u6709\u8BBE\u5907\u8BF7\u586B\u5199\u540C\u4E00\u7236\u76EE\u5F55\u3002</p>\n<div class="bar"><button type="button" id="off" class="soft">\u65AD\u5F00</button><span class="spacer"></span><button type="button" class="soft" id="sync">\u7ACB\u5373\u540C\u6B65</button><button>\u9A8C\u8BC1\u5E76\u8FDE\u63A5</button></div></form>\n<div id="policyError" role="alert"></div><div id="failure" role="alert"></div><div id="last"></div></section>\n<section id="historyImport">\n<h2>\u5BFC\u5165\u6D4F\u89C8\u5386\u53F2</h2>\n<p>\u4EC5\u5BFC\u5165\u5141\u8BB8\u6216\u4EC5\u8BB0\u5F55\u7684 HTTP(S) \u94FE\u63A5\uFF0C\u4FDD\u7559\u5DF2\u6709\u7684\u5DF2\u8BFB\u548C\u672A\u8BFB\u72B6\u6001\u3002\u9884\u89C8\u5728\u672C\u673A\u5B8C\u6210\uFF0C\u4E0D\u4FDD\u5B58\u6807\u9898\u6216\u539F\u59CB\u7F51\u5740\u3002\u786E\u8BA4\u540E\u5148\u5199\u5165\u672C\u5730\uFF0C\u518D\u5C06\u7F51\u5740\u6458\u8981\u3001\u8BBF\u95EE\u65F6\u95F4\u4E0E\u72B6\u6001\u52A0\u5BC6\u540C\u6B65\u5230\u5DF2\u8FDE\u63A5\u7684 WebDAV\u3002</p>\n<label>\u65F6\u95F4\u8303\u56F4<select id="days"><option value="7">\u6700\u8FD1 7 \u5929</option><option value="30" selected>\u6700\u8FD1 30 \u5929</option><option value="90">\u6700\u8FD1 90 \u5929</option><option value="0">\u5168\u90E8\u53EF\u7528\u5386\u53F2</option></select></label>\n<div class="bar"><button id="native" hidden>\u9884\u89C8\u672C\u673A\u5386\u53F2</button><button id="choose" class="soft">\u9009\u62E9\u5386\u53F2 JSON</button></div>\n<input type="file" id="source" accept=".json,application/json" hidden>\n<p>Safari \u8BF7\u4EC5\u5BFC\u51FA\u5386\u53F2\u8BB0\u5F55\uFF0C\u89E3\u538B\u540E\u9009\u62E9\u5305\u542B history \u6570\u7EC4\u7684 JSON \u6587\u4EF6\u3002\u6587\u4EF6\u5BFC\u5165\u4F1A\u5305\u542B\u5BFC\u51FA\u6587\u4EF6\u4E2D\u7684\u8DE8\u8BBE\u5907\u6761\u76EE\u3002</p>\n<p id="summary" role="status"></p>\n<div class="bar" id="confirmImport" hidden><button id="write">\u786E\u8BA4\u5BFC\u5165</button><button id="discard" class="soft">\u53D6\u6D88</button></div>\n</section>\n<p>\u6309\u4F4F Option + Shift \u70B9\u51FB\u5141\u8BB8\u7684\u94FE\u63A5\uFF0C\u53EF\u5207\u6362\u5DF2\u8BFB\u4E0E\u672A\u8BFB\u3002\u5220\u9664\u89C4\u5219\u4F1A\u6062\u590D\u5176\u4ED6\u5339\u914D\u89C4\u5219\u6216\u9ED8\u8BA4\u7B56\u7565\uFF0C\u5DF2\u6709\u8BB0\u5F55\u4FDD\u7559\u3002</p>\n</main><div id="toast" hidden></div>';
  var styles = '*{box-sizing:border-box}.app{--ink:#172e2b;--muted:#596e65;--line:#dae5df;--paper:white;--bg:#fcfdfc;--primary:#174c46;--wash:#eff7ef;accent-color:var(--primary);margin:0;background:var(--bg);color:var(--ink);font:14px/1.6 system-ui,sans-serif}\nmain{width:min(690px,94%);margin:32px auto 70px}\nheader,.bar{display:flex;align-items:center;gap:12px}header{padding-bottom:18px;border-bottom:1px solid var(--line)}header img{width:34px}strong{font-size:19px}small,p,#last{font-size:13px;color:var(--muted);font-weight:400}p{margin:6px 0 16px}.spacer,h2{flex:1}h1{font-size:27px;margin:26px 0 0}h2{font-size:17px;margin:0;overflow-wrap:anywhere}\nsection{background:var(--paper);padding:22px 24px;margin-top:18px;border-radius:18px;border:1px solid var(--line);box-shadow:0 4px 10px #172e2b04}\nbutton,input,select{font:inherit;border:1px solid var(--line);border-radius:9px;background:var(--paper);color:inherit;padding:8px 12px;min-width:0}button{cursor:pointer;background:var(--button,#174c46);color:var(--buttonText,white);border:0;white-space:nowrap;font-weight:550;font-size:13px}button:hover{filter:brightness(.93)}button:disabled{opacity:.55;cursor:default}.soft{background:var(--wash);color:var(--primary)}\nlabel{display:block;font-size:13px;margin:12px 0 0}label input,select{display:block;width:100%;margin-top:5px;font-size:14px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}\n#sites>div,#edit{border-top:1px solid var(--line);margin-top:14px;padding-top:14px}#sites div div{flex:1;overflow-wrap:anywhere}#sites small{display:block}.sample{background:var(--bg);padding:18px;margin:14px 0;border-radius:10px}\ninput[type=color]{width:44px;height:34px;padding:3px}#modes{margin-top:18px;gap:6px}#modes button{flex:1}\n#toast{position:fixed;bottom:14px;left:50%;transform:translateX(-50%);width:max-content;max-width:95%;background:#172e2b;color:white;padding:10px 18px;border-radius:10px;overflow-wrap:anywhere}\n#state{font-size:12px;color:var(--primary);background:var(--wash);border-radius:20px;padding:3px 10px}\n#last:not(:empty){margin-top:12px;overflow-wrap:anywhere}.popup{width:310px;background:var(--paper);padding:16px}.popup header{padding-bottom:12px}.popup h2{margin-top:14px}.popup #toggle{width:100%;padding:10px}.popup .bar{margin-top:12px;justify-content:space-between}.popup #last{margin:0;font-size:12px}.popup #toast{font-size:12px}\n@media(prefers-color-scheme:dark){.app{--ink:#f3f5ed;--muted:#b6bdb2;--line:#41473f;--paper:#242726;--bg:#191b1a;--primary:#cde6cd;--wash:#23413a;--button:#cde6cd;--buttonText:#121e1b;color-scheme:dark}}\n\n#choices{margin:14px 0}#choices button{padding:13px;border:1px solid transparent}\n#choices [aria-pressed=false]{background:var(--bg);color:var(--ink);border-color:var(--line)}\n#choices+p{color:var(--primary);margin-bottom:0}\n#choices+p+p{margin-bottom:0}\n#sites [data-action]{font-size:12px;border-radius:8px;padding:3px 8px;background:var(--wash);color:var(--primary)}\n#sites [data-action=deny]{color:#b32939;background:#ffe9ea}\n#sites [data-action=record]{color:#7a5201;background:#fff1c9}\n#note{overflow-wrap:anywhere;white-space:pre-line}\n#siteToggle{width:100%;margin-top:8px}\n#result:not(:empty){font-size:13px;font-weight:550;margin:7px 0;color:var(--primary)}\n#failure:not(:empty){padding:14px;background:#fff0e9;color:#932f12;border-radius:10px;margin-top:14px}\n#failure,#folder{overflow-wrap:anywhere}\n@media(max-width:540px){\n  main{width:94%;margin:14px auto 40px}\n  section{padding:16px 12px}\n  .grid:not(#choices){grid-template-columns:1fr;gap:0}\n  .bar{gap:6px;flex-wrap:wrap}\n  #choices{gap:6px}\n  #choices button,#modes button{padding:10px 6px}\n  label input,select{font-size:16px}\n  #sites div div{min-width:115px}\n  #summary{font-size:13px}\n}\n\n:focus-visible{outline:2px solid #4d9987;outline-offset:3px}\n#choices [aria-pressed=true]{box-shadow:inset 0 -3px #4d9987}\n#resetColor{font-size:12px;padding:5px 9px}\n#resetColor[hidden]{display:none}\n\n#choices [aria-pressed=true]{background:var(--paper);color:var(--primary);border-color:#4d9987;box-shadow:inset 0 0 0 1px #4d9987}\n#choices [aria-pressed=true]::before{content:"\u2713 ";color:var(--primary)}\n\n#historyImport .bar{flex-wrap:wrap;margin:15px 0}#historyImport [hidden]{display:none}\n:host{display:block;min-width:0}\n.app{display:flow-root;width:100%;min-height:100vh;min-height:100dvh;text-align:left;overflow-wrap:anywhere;-webkit-text-size-adjust:100%}\n[hidden]{display:none!important}\nmain{width:100%;max-width:1560px;margin:0 auto;padding:clamp(20px,3vw,44px) clamp(16px,4vw,64px) max(42px,env(safe-area-inset-bottom))}\nheader{gap:12px}\nmain>p{margin-bottom:0}\nsection,.grid>*,.bar>*{min-width:0}\n.grid{grid-template-columns:repeat(2,minmax(0,1fr))}\ninput:not([type=color]),select{max-width:100%}\n#sites .bar{gap:9px}\n#sites .bar>div{min-width:0}\n#sites .bar small{overflow-wrap:anywhere}\n#sites button{flex-shrink:0}\n#dav>.bar,.sample,#modes{flex-wrap:wrap}\n#result:empty{display:none}\n@media(min-width:1000px){\n main{display:grid;grid-template-columns:minmax(0,1.07fr) minmax(0,1fr);column-gap:clamp(18px,2vw,30px);grid-template-rows:auto auto auto auto auto 1fr auto;align-items:start}\n header,main>h1,main>p:first-of-type{grid-column:1/-1}\n main>section:nth-of-type(1){grid-area:4/1}\n main>section:nth-of-type(2){grid-area:5/1}\n main>section:nth-of-type(3){grid-area:4/2/7/3}\n main>section:nth-of-type(4){grid-area:6/1}\n main>p:last-of-type{grid-area:7/1;margin-top:14px}\n section{padding:clamp(16px,1.8vw,28px)}\n .app{font-size:15px}\n p,label,small,#last{font-size:14px}\n}\n@media(max-width:999px){\n main{padding-left:max(16px,4vw,env(safe-area-inset-left));padding-right:max(16px,4vw,env(safe-area-inset-right))}\n}\n@media(max-width:640px){\n .grid:not(#choices){grid-template-columns:minmax(0,1fr);gap:0}\n .bar{flex-wrap:wrap}\n #sites .bar>div{flex:1 0 100%}\n #sites [data-action]{margin-right:auto}\n label input,select{font-size:16px}\n}\n@media(max-width:370px){\n #choices{grid-template-columns:1fr}\n header{gap:7px}\n #dav>.bar .spacer{display:none}\n}\n.app details{margin:18px 0 0;border-top:1px solid var(--line);padding-top:14px}\n.app summary,.app a{cursor:pointer;color:var(--primary);font-weight:600}\n#updateStatus,#storageNote{color:var(--primary)}\n';

  // userscript/main.js
  var settingsURL = "https://example.com/#readye";
  var onSettings = location.href === settingsURL;
  var refresh = () => {
  };
  var busy = false;
  var listeners = [];
  var tail = Promise.resolve();
  function serial(fn) {
    const task = tail.then(fn);
    tail = task.catch(() => {
    });
    return task;
  }
  async function doSync(manual, onlySettings = false) {
    if (busy) return;
    const { cfg, checked = 0, lease, secret } = await storage.get(["cfg", "checked", "lease", "secret"]);
    if (!cfg || !secret || !manual && Date.now() - checked < (cfg.minutes || 5) * 6e4) return;
    if (lease?.until > Date.now()) throw Error("\u53E6\u4E00\u4E2A\u9875\u9762\u6B63\u5728\u540C\u6B65\uFF0C\u8BF7\u7A0D\u540E\u518D\u8BD5");
    busy = true;
    const id = newID();
    try {
      await storage.set({ lease: { id, until: Date.now() + 9e4 } });
      if ((await storage.get("lease")).lease?.id !== id) return;
      if (!onlySettings) await storage.set({ checked: Date.now() });
      const result2 = await syncPolicy();
      await storage.remove("policyError");
      if (result2?.again) await storage.remove("checked");
      if (result2?.changed) for (const fn of listeners) fn({ rules: true, cfg: true }, "local");
      refresh();
      if (onlySettings || !manual && !(await storage.get("cfg")).cfg?.minutes) return;
      const detail = await sync();
      await storage.set({ status: { detail, time: Date.now() } });
      refresh();
      return detail;
    } catch (e) {
      if (onlySettings) await storage.set({ policyError: e.message });
      else await storage.set({ status: { error: e.message, time: Date.now() } });
      throw e;
    } finally {
      busy = false;
      if ((await storage.get("lease")).lease?.id === id) await storage.remove("lease");
      for (const notify of listeners) notify({ status: true }, "local");
    }
  }
  function queueSettings() {
    serial(() => doSync(true, true)).catch(async (e) => {
      await storage.set({ policyError: e.message });
      await storage.remove("checked");
    });
  }
  async function settings2(m) {
    if (!onSettings || location.href !== settingsURL) throw Error("\u8BF7\u91CD\u65B0\u6253\u5F00\u8BBE\u7F6E\u9875");
    switch (m.type) {
      case "import":
        return importBatch(m.rows, m.config);
      case "rules":
        await storage.set({ ...policy(m.config), policyEdit: newID() });
        queueSettings();
        return;
      case "info": {
        const { url, user } = await connection();
        return { url, user };
      }
      case "config": {
        await configure(m.cfg);
        await storage.remove("checked");
        if (m.cfg) {
          await connection();
          await doSync(true, true);
        }
        return;
      }
      case "interval": {
        const { cfg, secret } = await storage.get(["cfg", "secret"]);
        if (cfg && secret) {
          await storage.set({ cfg: { minutes: m.minutes }, policyEdit: newID() });
          queueSettings();
        }
        return;
      }
      case "sync":
        return doSync(true);
    }
  }
  async function page(m) {
    const resolve = compile(await prefs()), rule = resolve(location.href);
    if (rule.action === "deny") return;
    if (m.type === "init") return rule;
    if (m.type === "visit" && m.href === location.href) {
      if (await mark(m.href)) refresh();
    }
    if (m.type === "check" && rule.action !== "record") return check(m.urls, resolve);
  }
  var bridge = {
    storage: { onChanged: { addListener: (fn) => listeners.push(fn) } },
    permissions: { request: async () => true },
    runtime: {
      id: "readye",
      onMessage: { addListener: (fn) => refresh = () => fn({ refresh: true }) },
      async sendMessage(m) {
        try {
          return { value: await serial(() => onSettings ? settings2(m) : page(m)) };
        } catch (e) {
          return { error: e.message || String(e) };
        }
      }
    }
  };
  async function start() {
    if (self !== top) return;
    if (onSettings) {
      const host = document.createElement("div");
      const root = host.attachShadow({ mode: "closed" });
      root.innerHTML = "<style>" + styles + '</style><div class="app">' + markup + "</div>";
      document.title = "\u9605\u67D3 \xB7 readye";
      const viewport = document.querySelector("meta[name=viewport]") || document.createElement("meta");
      viewport.name = "viewport";
      viewport.content = "width=device-width, initial-scale=1, viewport-fit=cover";
      if (!viewport.isConnected) document.head.append(viewport);
      document.documentElement.lang = "zh-CN";
      for (const node of [document.documentElement, document.body, host]) {
        node.style.cssText = "all:initial!important;display:block!important;box-sizing:border-box!important;width:100%!important;max-width:none!important;margin:0!important;padding:0!important;text-align:left!important";
      }
      document.body.replaceChildren(host);
      for (const event of ["keydown", "keyup", "input", "paste", "change"]) root.addEventListener(event, (e) => e.stopPropagation());
      const note = root.getElementById("storageNote");
      note.hidden = false;
      note.textContent = "\u6B63\u5728\u68C0\u67E5 Userscripts \u672C\u673A\u5B58\u50A8\u2026";
      try {
        const exists = await verifyProfile();
        await mount(root, bridge);
        tools(root, async (type, data = {}) => {
          const res = await bridge.runtime.sendMessage({ type, ...data });
          if (res.error) throw Error(res.error);
        }, "0.7.0");
        const { secret, cfg } = await storage.get(["cfg", "secret"]);
        if (secret && cfg) await connection();
        note.textContent = secret ? "\u5DF2\u4ECE\u672C\u673A\u8BFB\u53D6\u52A0\u5BC6\u8FDE\u63A5\u3002\u5BC6\u7801\u4E0D\u56DE\u586B\uFF0C\u76F4\u63A5\u70B9\u300C\u7ACB\u5373\u540C\u6B65\u300D\u5373\u53EF\u3002" : exists ? "\u672C\u673A\u89C4\u5219\u5DF2\u4FDD\u5B58\u3002\u5C1A\u672A\u8FDE\u63A5 WebDAV\u3002" : "\u6B64\u811A\u672C\u6CA1\u6709\u5DF2\u4FDD\u5B58\u7684\u8FDE\u63A5\u3002\u82E5\u4E4B\u524D\u914D\u7F6E\u8FC7\uFF0C\u8BF7\u68C0\u67E5 Safari \u7528\u6237\u573A\u666F\u3001\u811A\u672C\u6587\u4EF6\u540D\u548C\u91CD\u590D\u5B89\u88C5\uFF0C\u6216\u5BFC\u5165\u6062\u590D\u6587\u4EF6\u3002";
      } catch (e) {
        note.textContent = "\u65E0\u6CD5\u8BFB\u53D6\u672C\u673A\u8BBE\u7F6E\uFF0C\u672A\u6E05\u7A7A\u6570\u636E\u3002" + e.message;
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = "\u91CD\u65B0\u8BFB\u53D6";
        b.onclick = () => location.reload();
        note.append(b);
        return;
      }
    } else {
      paintPage(bridge);
      if (document.prerendering) document.addEventListener("prerenderingchange", () => bridge.runtime.sendMessage({ type: "visit", href: location.href }), { once: true });
      else await bridge.runtime.sendMessage({ type: "visit", href: location.href });
      if (typeof GM_registerMenuCommand === "function") GM_registerMenuCommand("\u9605\u67D3\u8BBE\u7F6E", () => GM.openInTab(settingsURL));
      document.addEventListener("click", (event) => {
        if (!event.isTrusted || !event.altKey || !event.shiftKey) return;
        const a = event.target.closest?.("a[href]");
        if (!a) return;
        event.preventDefault();
        serial(async () => {
          if (["allow", "list"].includes(compile(await prefs())(location.href).action) && await mark(a.href, true)) refresh();
        }).catch(() => {
        });
      }, true);
      if (!globalThis.navigation) {
        let last = location.href;
        setInterval(() => {
          if (last !== location.href) {
            last = location.href;
            bridge.runtime.sendMessage({ type: "visit", href: last }).then(refresh);
          }
        }, 1e3);
      }
    }
    function tick() {
      if (document.visibilityState !== "visible") return;
      refresh();
      if (onSettings) for (const fn of listeners) fn({ rules: true, cfg: true, status: true }, "local");
      serial(() => doSync(false)).catch(() => {
      });
    }
    document.addEventListener("visibilitychange", tick);
    setInterval(tick, 6e4);
    tick();
  }
  start().catch((e) => console.warn("readye", e.message));
})();
