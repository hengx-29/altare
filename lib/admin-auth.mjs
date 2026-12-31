import { createHmac, hash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from './errors.mjs';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const OTP_PERIOD_MS = 30_000;
export const DASHBOARD_SESSION_SECONDS = 3 * 24 * 60 * 60;
const API_SESSION_SECONDS = 8 * 60 * 60;
const FAILURE_WINDOW = 60_000;
const MAX_FAILURES = 5;

function decodeKey(secret) {
  // 每个 Base32 字符表示 5 位。长度固定为 32 个字符，即 20 字节。
  const key = Buffer.alloc(20);
  let bits = 0, value = 0, index = 0;
  for (const char of secret) {
    value = (value << 5) | BASE32.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      key[index++] = (value >>> bits) & 255;
    }
  }
  return key;
}

// RFC 6238 / RFC 4226：以 30 秒计数，HMAC-SHA1 动态截断，保留六位十进制数。
function totp(key, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', key).update(counter).digest();
  const offset = digest[19] & 15;
  const number = digest.readUInt32BE(offset) & 0x7fffffff;
  return Buffer.from(String(number % 1_000_000).padStart(6, '0'));
}

async function readState(file, configuredSecret) {
  if (configuredSecret !== undefined && (typeof configuredSecret !== 'string' || !/^[A-Z2-7]{32}$/.test(configuredSecret))) {
    throw new Error('MANAGER_2FA_SECRET 必须是验证器使用的 32 位 Base32 密钥（大写 A-Z、2-7）');
  }
  let raw;
  try { raw = await readFile(file, 'utf8'); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const secret = configuredSecret ?? Array.from(randomBytes(32), (byte) => BASE32[byte & 31]).join('');
    const state = { secret, lastStep: -1 };
    await writeFile(file, JSON.stringify(state), { flag: 'wx', mode: 0o600 });
    return { state, secretCreated: true };
  }
  let state;
  try { state = JSON.parse(raw); } catch { /* 不将原始密钥包含在解析错误中。 */ }
  if (typeof state?.secret !== 'string' || !/^[A-Z2-7]{32}$/.test(state.secret) ||
      !Number.isSafeInteger(state.lastStep) || state.lastStep < -1 ||
      (state.revokedSessions !== undefined && (!Array.isArray(state.revokedSessions) ||
        !state.revokedSessions.every(entry => /^[a-f0-9]{64}$/.test(entry?.tokenHash) &&
          Number.isSafeInteger(entry.expiresAt) && entry.expiresAt > 0)))) {
    throw new Error('管理后台 2FA 密钥文件损坏，已保留原文件，请检查 admin-totp.json');
  }
  if (configuredSecret !== undefined && configuredSecret !== state.secret) {
    throw new Error('MANAGER_2FA_SECRET 与已有数据目录的 2FA 密钥不一致，请使用原来的密钥');
  }
  return { state, secretCreated: false };
}

// 由项目管理器取得数据目录独占锁后调用。长期密钥和会话令牌不能互换。
export async function openAdminAuth(dataDir, now = Date.now, configuredSecret) {
  const file = join(dataDir, 'admin-totp.json');
  const { state, secretCreated } = await readState(file, configuredSecret);
  const key = decodeKey(state.secret);
  const sessionKey = createHmac('sha256', key).update('altare dashboard session v1').digest();
  const sessions = new Map();
  let revoked = new Map((state.revokedSessions ?? [])
    .filter(entry => entry.expiresAt > now()).map(entry => [entry.tokenHash, entry.expiresAt]));
  const failures = [];
  let pending = Promise.resolve();

  const signature = payload => createHmac('sha256', sessionKey).update(payload).digest('base64url');
  function dashboardExpiry(token) {
    if (typeof token !== 'string') return;
    const match = /^(v1\.([0-9]{1,16})\.[\w-]{43})\.([\w-]{43})$/.exec(token);
    if (!match || !timingSafeEqual(Buffer.from(match[3]), Buffer.from(signature(match[1])))) return;
    const expiresAt = Number(match[2]);
    if (Number.isSafeInteger(expiresAt) && now() < expiresAt && !revoked.has(hash('sha256', token))) return expiresAt;
  }

  async function persist(lastStep, revokedSessions = revoked) {
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, JSON.stringify({ secret: state.secret, lastStep,
        revokedSessions: [...revokedSessions].filter(([, expiresAt]) => expiresAt > now())
          .map(([tokenHash, expiresAt]) => ({ tokenHash, expiresAt })),
      }), { flag: 'wx', mode: 0o600 });
      await rename(temp, file);
    } catch {
      await rm(temp, { force: true }).catch(() => {});
      throw new AppError('无法保存验证记录，请检查数据目录写入权限', 500, 'AUTH_SAVE_FAILED');
    }
  }

  function enqueue(operation) {
    const result = pending.then(operation);
    pending = result.catch(() => {});
    return result;
  }

  async function verify(code, dashboard) {
    const time = now();
    while (failures.length && time - failures[0] >= FAILURE_WINDOW) failures.shift();
    if (failures.length >= MAX_FAILURES) {
      const seconds = Math.ceil((failures[0] + FAILURE_WINDOW - time) / 1000);
      const error = new AppError(`尝试次数过多，请在 ${seconds} 秒后重试`, 429, 'RATE_LIMIT');
      error.retryAfter = seconds;
      throw error;
    }
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) throw new AppError('请输入 6 位数字动态码');
    const current = Math.floor(time / OTP_PERIOD_MS);
    const input = Buffer.from(code);
    const step = [current, current - 1, current + 1].find((n) => n >= 0 && timingSafeEqual(totp(key, n), input));
    if (step === undefined || step <= state.lastStep) {
      failures.push(time);
      throw new AppError('动态码错误、已使用或已过期，请核对设备时间并等待新码', 401, 'INVALID_CODE');
    }

    // 先记录用过的动态码，再发会话；浏览器凭证自身带有签名和固定到期时间。
    await persist(step);
    state.lastStep = step;
    failures.length = 0;
    for (const [id, expires] of sessions) if (time >= expires) sessions.delete(id);
    const token = randomBytes(32).toString('base64url');
    if (dashboard) {
      const payload = 'v1.' + (time + DASHBOARD_SESSION_SECONDS * 1000) + '.' + token;
      return payload + '.' + signature(payload);
    }
    sessions.set(token, time + API_SESSION_SECONDS * 1000);
    return token;
  }

  function isSessionValid(token) {
    if (dashboardExpiry(token) !== undefined) return true;
    const expires = sessions.get(token);
    if (expires === undefined) return false;
    if (now() < expires) return true;
    sessions.delete(token);
    return false;
  }

  return {
    secret: state.secret,
    secretCreated,
    login(code, dashboard = false) {
      return enqueue(() => verify(code, dashboard));
    },
    isSessionValid,
    requireSession(authorization, cookie) {
      const token = authorization === undefined ? cookie : /^Bearer ([\w-]{43})$/.exec(authorization)?.[1];
      if (!isSessionValid(token)) {
        throw new AppError('请使用验证器动态码登录', 401, 'UNAUTHORIZED');
      }
      return token;
    },
    logout(token) {
      return enqueue(async () => {
        const expiresAt = dashboardExpiry(token);
        if (expiresAt !== undefined) {
          const next = new Map([...revoked].filter(([, expires]) => expires > now()));
          next.set(hash('sha256', token), expiresAt);
          await persist(state.lastStep, next);
          revoked = next;
        }
        sessions.delete(token);
      });
    },
    async close() { await pending; sessions.clear(); },
  };
}
