/**
 * 设备令牌（设备白名单）的持久化。
 *
 * 设计：
 *  - 每个配对过的手机 = 一台 device，存 id / 名字 / 令牌的 sha256 / 时间。
 *  - 令牌原文只存在手机的 Cookie 里，服务端只存哈希（数据库泄露也拿不到令牌）。
 *  - 配对码像 Steam 手机令牌那样：5 位字母数字、每 30 秒换一次（服务端按时间算出来的，不存明文码）。
 *  - 配对窗口默认开 10 分钟；窗口到期或配对成功后自动关闭，要再配对得在电脑上重新开。
 *  - 全部写在 .data/state.json，原子替换（先写 .tmp 再 rename）。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import { dataDir as resolveDataDir } from './root.mjs';

/**
 * 数据目录：`DROPSLUICE_HOME` 优先，否则由 root.mjs 逐级挑一个"真能写"的位置
 * （源码运行是 `<包目录>/.data`，装好的 exe 是 `%LOCALAPPDATA%\DropSluice`，
 *   连这个都写不了时退到 exe 旁边或临时目录）。
 * 故意做成"每次调用时算"，而不是 import 时算一次——
 * 否则测试/CLI 在 import 之后再设 DROPSLUICE_HOME 就不生效，会踩到线上那份 state.json。
 */
export function dataDir() {
  return resolveDataDir();
}
const stateFile = () => path.join(dataDir(), 'state.json');

const PAIR_CODE_TTL_MS = 10 * 60 * 1000; // 配对窗口 10 分钟有效
/** 配对码每 30 秒换一次，像 Steam 手机令牌（Steam Guard）那样。 */
export const PAIR_STEP_MS = 30 * 1000;
const STEAM_ALPHABET = '23456789BCDFGHJKMNPQRTVWXY'; // Steam 令牌用的 26 个字符

let state = null;

function emptyState() {
  return {
    devices: [],
    pair: { open: false, secret: null, expiresAt: 0 },
    geo: {},
  };
}

function newSecret() {
  return crypto.randomBytes(20).toString('hex');
}

/** 按时间步算出这一轮的 5 位配对码（HMAC-SHA1 + 26 进制，和 Steam 令牌同一套算法）。 */
export function codeForStep(secretHex, step) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const hmac = crypto.createHmac('sha1', Buffer.from(secretHex, 'hex')).update(msg).digest();
  const start = hmac[19] & 0x0f;
  let full = hmac.readUInt32BE(start) & 0x7fffffff;
  let code = '';
  for (let i = 0; i < 5; i++) {
    code += STEAM_ALPHABET[full % 26];
    full = Math.floor(full / 26);
  }
  return code;
}

export function pairingStep(now = Date.now()) {
  return Math.floor(now / PAIR_STEP_MS);
}

function pairingView(s, now = Date.now()) {
  const step = pairingStep(now);
  return {
    open: true,
    secret: s.pair.secret,
    expiresAt: s.pair.expiresAt,
    code: codeForStep(s.pair.secret, step),
    stepMs: PAIR_STEP_MS,
    nextAt: (step + 1) * PAIR_STEP_MS,
  };
}

export function load() {
  if (state) return state;
  try {
    state = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
    state.devices ??= [];
    state.pair ??= { open: false, secret: null, expiresAt: 0 };
    state.geo ??= {};
  } catch {
    state = emptyState();
  }
  return state;
}

export function save() {
  const dir = dataDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = stateFile();
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function newToken() {
  return 'pd_' + crypto.randomBytes(24).toString('base64url');
}

/** 打开配对窗口（默认 10 分钟），生成一把窗口密钥，当前配对码由它按 30 秒时间步算出来。 */
export function openPairing(ttlMs = PAIR_CODE_TTL_MS) {
  const s = load();
  s.pair = { open: true, secret: newSecret(), expiresAt: Date.now() + ttlMs };
  save();
  return pairingView(s);
}

export function closePairing() {
  const s = load();
  s.pair = { open: false, secret: null, expiresAt: 0 };
  save();
}

/** 取当前有效的配对：窗口到期自动关闭；码每 30 秒换一次，旧码在上一时间步内仍认（跨边界容错）。 */
export function currentPairing() {
  const s = load();
  if (!s.pair.open) return null;
  const now = Date.now();
  if (now > s.pair.expiresAt) {
    closePairing();
    return null;
  }
  if (!s.pair.secret) {
    // 老版本 state.json 只有明文 code、没有 secret：补一把密钥，旧 code 不再可用
    s.pair.secret = newSecret();
    save();
  }
  return pairingView(s, now);
}

/** 校验配对码；成功后登记设备并返回令牌原文。 */
export function pairDevice(code, name, meta = {}) {
  const s = load();
  const now = Date.now();
  if (!s.pair.open || !s.pair.secret) return { error: 'pairing_closed' };
  if (now > s.pair.expiresAt) return { error: 'code_expired' };
  const typed = String(code ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  const step = pairingStep(now);
  const ok = typed.length === 5
    && (typed === codeForStep(s.pair.secret, step) || typed === codeForStep(s.pair.secret, step - 1));
  if (!ok) return { error: 'bad_code' };

  const token = newToken();
  const incoming = String(name ?? '').trim().slice(0, 64);
  const def = String(meta.defaultName ?? '').trim().slice(0, 64);
  // 用户改过名 = 填的和默认设备名不一样；没改过就用设备名
  const custom = incoming && incoming !== def ? incoming : '';
  const deviceKey = meta.deviceKey ? String(meta.deviceKey).slice(0, 128) : null;

  // 同一台设备（Android ID 相同）重新配对时复用老记录：名字不变、不重复占一条
  let dev = deviceKey ? s.devices.find((d) => d.deviceKey === deviceKey) : null;
  if (dev) {
    dev.tokenHash = sha256(token);
    dev.lastSeenAt = now;
    dev.ip = meta.ip ?? dev.ip ?? null;
    dev.iface = meta.iface ?? dev.iface ?? null;
    dev.userAgent = meta.userAgent ? String(meta.userAgent).slice(0, 400) : dev.userAgent;
    if (custom) dev.name = custom;
    else if (!dev.name) dev.name = incoming || def || '未命名设备';
  } else {
    dev = {
      id: crypto.randomUUID(),
      name: custom || incoming || def || '未命名设备',
      tokenHash: sha256(token),
      createdAt: now,
      lastSeenAt: now,
      // 从哪来的：IP、网卡、UA 原文（面板上给用户看"这台是谁"）
      ip: meta.ip ?? null,
      iface: meta.iface ?? null,
      userAgent: meta.userAgent ? String(meta.userAgent).slice(0, 400) : null,
    };
    if (deviceKey) dev.deviceKey = deviceKey;
    s.devices.push(dev);
  }
  // 一次性窗口：配对成功后立刻作废并关闭，第二台手机要重新开窗口
  s.pair = { open: false, secret: null, expiresAt: 0 };
  save();
  return { token, deviceId: dev.id };
}

/**
 * 每次带令牌的请求都会调一次：刷新最后活跃时间、IP、网卡、UA。
 * 写盘节流：同一分钟内、且 IP/UA 没变化，就不动磁盘。
 */
export function touchDevice(id, meta = {}) {
  const s = load();
  const dev = s.devices.find((d) => d.id === id);
  if (!dev) return null;
  const now = Date.now();
  let dirty = false;

  if (now - (dev.lastSeenAt || 0) > 60_000) {
    dev.lastSeenAt = now;
    dirty = true;
  }
  if (meta.ip && dev.ip !== meta.ip) {
    dev.ip = meta.ip;
    dev.ipChangedAt = now;
    dirty = true;
  }
  if (meta.iface && dev.iface !== meta.iface) {
    dev.iface = meta.iface;
    dirty = true;
  }
  if (meta.userAgent && dev.userAgent !== meta.userAgent) {
    dev.userAgent = String(meta.userAgent).slice(0, 400);
    dirty = true;
  }
  if (dirty) save();
  return dev;
}

/** 令牌 → 设备；顺便刷新 lastSeenAt（每分钟最多写一次盘）。 */
export function findDevice(token) {
  if (!token) return null;
  const s = load();
  const h = sha256(token);
  const dev = s.devices.find((d) => d.tokenHash === h);
  if (!dev) return null;
  const now = Date.now();
  if (now - (dev.lastSeenAt || 0) > 60_000) {
    dev.lastSeenAt = now;
    save();
  }
  return dev;
}

export function revokeDevice(id) {
  const s = load();
  const before = s.devices.length;
  s.devices = s.devices.filter((d) => d.id !== id);
  save();
  return before !== s.devices.length;
}

export function listDevices() {
  return load().devices.map(({ id, name, createdAt, lastSeenAt }) => ({ id, name, createdAt, lastSeenAt }));
}

/** 面板要的完整信息（含 IP / 网卡 / UA 原文，令牌哈希不外泄）。 */
export function describeDevices() {
  return load().devices.map((d) => ({
    id: d.id,
    name: d.name,
    createdAt: d.createdAt ?? null,
    lastSeenAt: d.lastSeenAt ?? null,
    ip: d.ip ?? null,
    ipChangedAt: d.ipChangedAt ?? null,
    iface: d.iface ?? null,
    userAgent: d.userAgent ?? null,
  }));
}

/** 归属地缓存（按 IP）。 */
export function readGeo(ip) {
  const s = load();
  return s.geo?.[ip] ?? null;
}

export function writeGeo(ip, value) {
  const s = load();
  s.geo ??= {};
  s.geo[ip] = value;
  // 只留最近 200 条，别无限长
  const keys = Object.keys(s.geo);
  if (keys.length > 200) {
    for (const k of keys.slice(0, keys.length - 200)) delete s.geo[k];
  }
  save();
}
