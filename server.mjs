#!/usr/bin/env node
/**
 * XFrame — a local, zero-dependency X/Twitter video frame grabber.
 *
 * The browser talks only to this server. The server:
 *   1. resolves a public X post to its highest-quality MP4 rendition,
 *   2. proxies video (with Range support) and images so <canvas> stays untainted,
 *   3. auto-detects a Windows system proxy, which is required on networks where
 *      video.twimg.com is not directly reachable.
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT || 5180);
const HOST = process.env.HOST || '127.0.0.1';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CACHE_TTL = 5 * 60 * 1000;

const MEDIA_HOSTS = new Set(['video.twimg.com']);
const IMAGE_HOSTS = new Set(['pbs.twimg.com']);
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/* ------------------------------------------------------------------ */
/* Proxy bootstrap                                                     */
/* ------------------------------------------------------------------ */

function normalizeProxy(value) {
  if (!value) return null;
  let v = String(value).trim();
  if (!v) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) v = `http://${v}`;
  try {
    const u = new URL(v);
    if (!['http:', 'https:'].includes(u.protocol)) return null;
    const auth = u.username
      ? `${encodeURIComponent(u.username)}${u.password ? `:${encodeURIComponent(u.password)}` : ''}@`
      : '';
    return `${u.protocol}//${auth}${u.host}`;
  } catch {
    return null;
  }
}

function readWindowsSystemProxy() {
  if (process.platform !== 'win32') return null;
  try {
    const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
    const out = execFileSync('reg.exe', ['query', key], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 4000,
    });
    const enabled = /ProxyEnable\s+REG_DWORD\s+0x1/i.test(out);
    const match = out.match(/ProxyServer\s+REG_SZ\s+(.+)/i);
    if (!match) return null;
    if (/ProxyEnable\s+REG_DWORD\s+0x0/i.test(out) && !enabled) return null;
    let server = match[1].trim();
    if (server.includes('=')) {
      const map = {};
      for (const part of server.split(';')) {
        const [k, ...rest] = part.split('=');
        if (k && rest.length) map[k.trim().toLowerCase()] = rest.join('=').trim();
      }
      server = map.https || map.http || null;
    }
    return normalizeProxy(server);
  } catch {
    return null;
  }
}

function findProxy() {
  const fromEnv = normalizeProxy(
    process.env.HTTPS_PROXY || process.env.https_proxy ||
    process.env.HTTP_PROXY || process.env.http_proxy ||
    process.env.ALL_PROXY || process.env.all_proxy
  );
  return fromEnv || readWindowsSystemProxy();
}

function proxyLabel(proxy) {
  if (!proxy) return '直连';
  try {
    const u = new URL(proxy);
    return `${u.protocol}//${u.host}`;
  } catch {
    return '已启用';
  }
}

const detectedProxy = findProxy();
const envHasProxy = Boolean(process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy);
const nodeMajor = Number(process.versions.node.split('.')[0]) || 0;

if (detectedProxy && nodeMajor < 24) {
  console.warn(`[xframe] 当前 Node.js 版本为 ${process.versions.node}，自动系统代理需要 Node.js 24 或更高版本。`);
  console.warn('[xframe] 如果视频无法加载，请升级 Node.js，或用 start.ps1 启动（它会优先使用内置的 Node.js 24）。');
}

// Node's fetch only honours environment proxies when this flag was present at
// process start. Re-exec once if we found a Windows system proxy.
if (detectedProxy && process.env.XFRAME_PROXY_READY !== '1' && !(process.env.NODE_USE_ENV_PROXY === '1' && envHasProxy)) {
  const env = {
    ...process.env,
    XFRAME_PROXY_READY: '1',
    NODE_USE_ENV_PROXY: '1',
    HTTPS_PROXY: detectedProxy,
    HTTP_PROXY: detectedProxy,
    NO_PROXY: process.env.NO_PROXY || 'localhost,127.0.0.1,::1',
  };
  console.log(`[xframe] 检测到系统代理 ${proxyLabel(detectedProxy)}，正在通过代理启动…`);
  const child = spawn(process.execPath, [__filename, ...process.argv.slice(2)], {
    env,
    stdio: 'inherit',
    windowsHide: false,
  });
  child.on('error', (err) => {
    console.error('[xframe] 代理启动失败：', err.message);
    process.exit(1);
  });
  child.on('exit', (code) => process.exit(code ?? 0));
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => child.kill(sig));
  }
} else {
  try {
    startServer();
  } catch (err) {
    console.error('[xframe] 启动失败：', err);
    process.exit(1);
  }
}

/* ------------------------------------------------------------------ */
/* Resolving X posts                                                   */
/* ------------------------------------------------------------------ */

const resolveCache = new Map();
const inFlight = new Map();

function parseTweetId(input) {
  const raw = String(input || '').trim();
  if (!raw) throw new AppError(400, '请先粘贴一个 X / Twitter 视频链接。');
  if (/^\d{10,25}$/.test(raw)) return raw;

  let decoded = raw;
  try { decoded = decodeURIComponent(raw); } catch { /* keep raw */ }

  const match = decoded.match(
    /(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/(?:[^/?#\s]+|i)\/status(?:es)?\/(\d{10,25})/i
  ) || decoded.match(/\/status(?:es)?\/(\d{10,25})/i);
  if (!match) {
    throw new AppError(400, '没有识别到帖子链接。请粘贴形如 https://x.com/用户名/status/1234567890 的地址。');
  }
  return match[1];
}

function directMediaUrl(input) {
  const raw = String(input || '').trim();
  if (!/^https:\/\/video\.twimg\.com\//i.test(raw)) return null;
  try {
    const u = new URL(raw);
    if (!MEDIA_HOSTS.has(u.hostname)) return null;
    return u.toString();
  } catch {
    return null;
  }
}

function syndicationToken(id) {
  return ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
}

async function fetchJson(url, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        'user-agent': UA,
        accept: 'application/json, text/plain, */*',
        'accept-language': 'en-US,en;q=0.9',
        referer: 'https://x.com/',
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      throw new AppError(res.status === 404 ? 404 : 502, `X 返回了 HTTP ${res.status}`);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new AppError(502, 'X 返回了无法解析的内容。');
    }
  } finally {
    clearTimeout(timer);
  }
}

async function fetchSyndication(id) {
  const url = `https://cdn.syndication.twimg.com/tweet-result?id=${id}&lang=en&token=${syndicationToken(id)}`;
  const data = await fetchJson(url);
  if (!data || data.__typename === 'TweetTombstone' || data.reason) {
    throw new AppError(404, '这个帖子不存在、已删除或不可见。');
  }
  return data;
}

async function fetchFxTwitter(id) {
  const data = await fetchJson(`https://api.fxtwitter.com/status/${id}`);
  if (!data || data.code !== 200 || !data.tweet) {
    throw new AppError(data?.code === 404 ? 404 : 502, data?.message || '备用解析服务没有返回帖子。');
  }
  return data.tweet;
}

function upgradeAvatar(url) {
  if (!url) return null;
  return String(url).replace(/_(normal|bigger|mini)(?=\.(?:jpg|jpeg|png|webp))/i, '_200x200');
}

function authorFromSyndication(user) {
  if (!user) return { name: 'X 用户', handle: 'x', avatar: null, verified: false };
  return {
    name: user.name || user.screen_name || 'X 用户',
    handle: user.screen_name || 'x',
    avatar: upgradeAvatar(user.profile_image_url_https),
    verified: Boolean(user.is_blue_verified || user.verified),
  };
}

function authorFromFx(author) {
  if (!author) return { name: 'X 用户', handle: 'x', avatar: null, verified: false };
  return {
    name: author.name || author.screen_name || 'X 用户',
    handle: author.screen_name || 'x',
    avatar: upgradeAvatar(author.avatar_url),
    verified: Boolean(author.verification?.verified),
  };
}

function cleanText(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\s*https:\/\/t\.co\/[A-Za-z0-9]+\s*$/i, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 1200);
}

function parseVariantUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl));
    if (u.protocol !== 'https:' || !MEDIA_HOSTS.has(u.hostname)) return null;
    if (!/\.mp4$/i.test(u.pathname)) return null;
    const dims = u.pathname.match(/\/(\d{2,5})x(\d{2,5})\//);
    return {
      url: u.toString(),
      width: dims ? Number(dims[1]) : null,
      height: dims ? Number(dims[2]) : null,
    };
  } catch {
    return null;
  }
}

function normalizeVariants(rawVariants, fallbackWidth, fallbackHeight) {
  const map = new Map();
  for (const raw of rawVariants || []) {
    const type = String(raw?.content_type || raw?.type || '');
    const src = raw?.url || raw?.src;
    if (!src) continue;
    if (type && !type.includes('mp4') && !/\.mp4(\?|$)/i.test(String(src))) continue;
    const parsed = parseVariantUrl(src);
    if (!parsed) continue;
    const width = parsed.width || fallbackWidth || null;
    const height = parsed.height || fallbackHeight || null;
    const bitrate = Number(raw?.bitrate) || 0;
    const key = `${width || 0}x${height || 0}`;
    const previous = map.get(key);
    if (!previous || bitrate > previous.bitrate) {
      map.set(key, { ...parsed, width, height, bitrate });
    }
  }
  return [...map.values()].sort(
    (a, b) => (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0) || b.bitrate - a.bitrate
  );
}

function qualityLabel(v) {
  if (v?.width && v?.height) return `${Math.min(v.width, v.height)}p`;
  return '最高画质';
}

function buildMediaItem({ id, type, poster, duration, width, height, variants, tweetId, handle, index }) {
  const normalized = normalizeVariants(variants, width, height);
  if (!normalized.length) return null;
  const best = normalized[0];
  const actualWidth = best.width || width || null;
  const actualHeight = best.height || height || null;
  const label = qualityLabel({ width: actualWidth, height: actualHeight });
  const safeHandle = String(handle || 'x').replace(/[^a-z0-9_]/gi, '').slice(0, 30) || 'x';
  const sizeLabel = actualWidth && actualHeight ? `${actualWidth}x${actualHeight}` : 'best';
  const baseName = `xframe_${safeHandle}_${tweetId}_${index + 1}_${sizeLabel}`;
  const mediaProxy = `/api/media?u=${encodeURIComponent(best.url)}`;
  return {
    id: String(id || `${tweetId}-${index}`),
    type: type || 'video',
    poster: poster || null,
    posterSrc: poster ? `/api/image?u=${encodeURIComponent(poster)}` : null,
    duration: Number(duration) || 0,
    width: actualWidth,
    height: actualHeight,
    label,
    bitrate: best.bitrate,
    src: mediaProxy,
    download: `${mediaProxy}&dl=1&name=${encodeURIComponent(`${baseName}.mp4`)}`,
    variants: normalized.slice(0, 8).map((v) => ({
      label: qualityLabel(v),
      width: v.width,
      height: v.height,
      bitrate: v.bitrate,
      url: `/api/media?u=${encodeURIComponent(v.url)}`,
    })),
  };
}

function dedupeMedia(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    if (!item) continue;
    const key = item.poster || item.src || item.id;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function normalizeSyndication(tweet, id) {
  const handle = tweet.user?.screen_name || 'x';
  const rawItems = [];

  for (const detail of tweet.mediaDetails || []) {
    if (!detail || !['video', 'animated_gif'].includes(detail.type)) continue;
    const info = detail.video_info || {};
    rawItems.push({
      detail,
      variants: info.variants || [],
      duration: (info.duration_millis || 0) / 1000,
      width: detail.original_info?.width || null,
      height: detail.original_info?.height || null,
      poster: detail.media_url_https || null,
      type: detail.type,
    });
  }

  if (tweet.video) {
    rawItems.push({
      detail: null,
      variants: tweet.video.variants || [],
      duration: (tweet.video.durationMs || 0) / 1000,
      width: tweet.mediaDetails?.[0]?.original_info?.width || null,
      height: tweet.mediaDetails?.[0]?.original_info?.height || null,
      poster: tweet.video.poster || null,
      type: 'video',
    });
  }

  const media = rawItems.map((item, index) => buildMediaItem({
    id: item.poster || item.detail?.video_info?.variants?.find?.((v) => /mp4/i.test(v.content_type || v.type || ''))?.url || `${id}-${index}`,
    type: item.type,
    poster: item.poster,
    duration: item.duration,
    width: item.width,
    height: item.height,
    variants: item.variants,
    tweetId: id,
    handle,
    index,
  }));

  return {
    id,
    url: `https://x.com/${handle}/status/${id}`,
    text: cleanText(tweet.text),
    createdAt: tweet.created_at || null,
    author: authorFromSyndication(tweet.user),
    media: dedupeMedia(media),
    source: 'x',
  };
}

function normalizeFx(tweet, id) {
  const handle = tweet.author?.screen_name || 'x';
  const all = tweet.media?.all || tweet.media?.videos || [];
  const media = all
    .filter((item) => item && (item.type === 'video' || item.type === 'animated_gif' || item.format === 'video/mp4'))
    .map((item, index) => {
      const formats = Array.isArray(item.formats)
        ? item.formats
            .filter((f) => f && (f.container === 'mp4' || /\.mp4(\?|$)/i.test(f.url || '')))
            .map((f) => ({ ...f, content_type: 'video/mp4' }))
        : [];
      if (!formats.length && /\.mp4(\?|$)/i.test(item.url || '')) {
        formats.push({ url: item.url, content_type: 'video/mp4', bitrate: 0 });
      }
      return buildMediaItem({
        id: item.id || item.url || `${id}-${index}`,
        type: item.type,
        poster: item.thumbnail_url || null,
        duration: item.duration || 0,
        width: item.width || null,
        height: item.height || null,
        variants: formats,
        tweetId: id,
        handle,
        index,
      });
    });

  return {
    id,
    url: `https://x.com/${handle}/status/${id}`,
    text: cleanText(tweet.text),
    createdAt: tweet.created_at || null,
    author: authorFromFx(tweet.author),
    media: dedupeMedia(media),
    source: 'fx',
  };
}

async function resolveTweetById(id) {
  const cached = resolveCache.get(id);
  if (cached && Date.now() - cached.at < CACHE_TTL) return cached.data;

  if (inFlight.has(id)) return inFlight.get(id);

  const task = (async () => {
    const errors = [];
    let sawNoVideo = false;

    try {
      const tweet = await fetchSyndication(id);
      const result = normalizeSyndication(tweet, id);
      if (result.media.length) {
        resolveCache.set(id, { at: Date.now(), data: result });
        return result;
      }
      sawNoVideo = true;
    } catch (err) {
      errors.push(err);
    }

    try {
      const tweet = await fetchFxTwitter(id);
      const result = normalizeFx(tweet, id);
      if (result.media.length) {
        resolveCache.set(id, { at: Date.now(), data: result });
        return result;
      }
      sawNoVideo = true;
    } catch (err) {
      errors.push(err);
    }

    if (sawNoVideo) {
      throw new AppError(422, '这个帖子不包含可截取的视频（可能是纯文字、图片、投票或受保护内容）。');
    }
    if (errors.length && errors.every((err) => err instanceof AppError && err.status === 404)) {
      throw new AppError(404, '这个帖子不存在、已删除或不可见。');
    }

    console.error('[xframe] resolve failed:', errors.map((e) => e.message).join(' | '));
    throw new AppError(
      502,
      '无法解析这个帖子。请确认网络可以访问 X；如果处于需要代理的网络，请先开启代理再重启本应用。'
    );
  })().finally(() => inFlight.delete(id));

  inFlight.set(id, task);
  return task;
}

async function resolveInput(input) {
  const direct = directMediaUrl(input);
  if (direct) {
    const media = buildMediaItem({
      id: direct,
      type: 'video',
      poster: null,
      duration: 0,
      width: null,
      height: null,
      variants: [{ url: direct, content_type: 'video/mp4', bitrate: 0 }],
      tweetId: 'direct',
      handle: 'x',
      index: 0,
    });
    if (!media) throw new AppError(400, '这个视频直链不可用。');
    return {
      id: 'direct',
      url: direct,
      text: '直接视频链接',
      createdAt: null,
      author: { name: '直接视频', handle: 'x', avatar: null, verified: false },
      media: [media],
      source: 'direct',
    };
  }

  const id = parseTweetId(input);
  return resolveTweetById(id);
}

/* ------------------------------------------------------------------ */
/* Proxying                                                            */
/* ------------------------------------------------------------------ */

function assertAllowed(rawUrl, hosts) {
  let url;
  try {
    url = new URL(String(rawUrl));
  } catch {
    throw new AppError(400, '媒体地址无效。');
  }
  if (url.protocol !== 'https:' || !hosts.has(url.hostname)) {
    throw new AppError(400, '不允许代理这个地址。');
  }
  return url;
}

function contentDisposition(name) {
  const raw = String(name || 'xframe.mp4').replace(/[\r\n"\\]/g, '_').slice(0, 160) || 'xframe.mp4';
  const ascii = raw.replace(/[^\x20-\x7E]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(raw)}`;
}

async function proxyMedia(req, res, requestUrl) {
  const raw = requestUrl.searchParams.get('u');
  const target = assertAllowed(raw, MEDIA_HOSTS);
  const download = requestUrl.searchParams.get('dl') === '1';

  const headers = {
    'user-agent': UA,
    accept: '*/*',
    'accept-encoding': 'identity',
    referer: 'https://x.com/',
  };
  if (req.headers.range) headers.range = req.headers.range;

  const controller = new AbortController();
  const headerTimer = setTimeout(() => controller.abort(new Error('upstream timeout')), 30000);
  let upstream;
  try {
    upstream = await fetch(target, {
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      headers,
      redirect: 'follow',
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(headerTimer);
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
      res.end('视频源连接失败');
    }
    if (!res.writableEnded) console.error('[xframe] media fetch failed:', target.hostname, err.cause?.code || err.message);
    return;
  }
  clearTimeout(headerTimer);

  let finalUrl;
  try {
    finalUrl = new URL(upstream.url);
  } catch {
    finalUrl = target;
  }
  if (!MEDIA_HOSTS.has(finalUrl.hostname)) {
    upstream.body?.cancel().catch(() => {});
    res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('视频源重定向到了不受信任的地址');
    return;
  }

  res.statusCode = upstream.status;
  const copyHeaders = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified'];
  for (const name of copyHeaders) {
    const value = upstream.headers.get(name);
    if (value) res.setHeader(name, value);
  }
  if (!res.getHeader('content-type')) res.setHeader('content-type', 'video/mp4');
  res.setHeader('cache-control', 'private, max-age=3600');
  res.setHeader('vary', 'Range');
  res.setHeader('x-content-type-options', 'nosniff');
  if (download) res.setHeader('content-disposition', contentDisposition(requestUrl.searchParams.get('name')));

  if (req.method === 'HEAD' || !upstream.body) {
    res.end();
    return;
  }

  const stream = Readable.fromWeb(upstream.body);
  const abortUpstream = () => {
    controller.abort();
    stream.destroy();
  };
  res.on('close', () => {
    if (!res.writableEnded) abortUpstream();
  });
  stream.on('error', (err) => {
    if (!res.writableEnded && err.name !== 'AbortError') {
      console.error('[xframe] media stream error:', err.message);
      res.destroy(err);
    }
  });
  stream.pipe(res);
}

async function proxyImage(req, res, requestUrl) {
  const target = assertAllowed(requestUrl.searchParams.get('u'), IMAGE_HOSTS);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const upstream = await fetch(target, {
      headers: {
        'user-agent': UA,
        accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
        referer: 'https://x.com/',
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!upstream.ok) throw new Error(`HTTP ${upstream.status}`);
    let finalUrl;
    try { finalUrl = new URL(upstream.url); } catch { finalUrl = target; }
    if (!IMAGE_HOSTS.has(finalUrl.hostname)) throw new Error('untrusted redirect');
    const type = upstream.headers.get('content-type') || '';
    if (!type.startsWith('image/')) throw new Error('not an image');
    const buffer = Buffer.from(await upstream.arrayBuffer());
    res.writeHead(200, {
      'content-type': type,
      'content-length': buffer.length,
      'cache-control': 'public, max-age=86400',
      'x-content-type-options': 'nosniff',
    });
    res.end(buffer);
  } catch (err) {
    if (!res.headersSent) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
      res.end('image unavailable');
    }
    console.error('[xframe] image fetch failed:', target.hostname, err.cause?.code || err.message);
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ */
/* HTTP server                                                         */
/* ------------------------------------------------------------------ */

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(body);
}

async function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1));
  const file = path.resolve(PUBLIC_DIR, rel);
  if (file !== PUBLIC_DIR && !file.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }
  let stat;
  try {
    stat = await fs.promises.stat(file);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  if (!stat.isFile()) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, {
    'content-type': MIME[ext] || 'application/octet-stream',
    'content-length': stat.size,
    'cache-control': ext === '.html' ? 'no-cache' : 'no-cache',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'content-security-policy': [
      "default-src 'self'",
      "img-src 'self' data: blob:",
      "media-src 'self' blob:",
      "style-src 'self' 'unsafe-inline'",
      "script-src 'self'",
      "connect-src 'self'",
      "font-src 'self' data:",
      "object-src 'none'",
      "base-uri 'none'",
      "frame-ancestors 'none'",
    ].join('; '),
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
}

async function handleRequest(req, res) {
  const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, HEAD, OPTIONS',
      'access-control-allow-headers': 'Range',
    });
    res.end();
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  try {
    if (requestUrl.pathname === '/api/health') {
      sendJson(res, 200, {
        ok: true,
        proxy: Boolean(process.env.HTTPS_PROXY || process.env.HTTP_PROXY),
        proxyLabel: proxyLabel(process.env.HTTPS_PROXY || process.env.HTTP_PROXY || null),
        uptime: Math.round(process.uptime()),
      });
      return;
    }

    if (requestUrl.pathname === '/api/resolve') {
      const input = requestUrl.searchParams.get('url') || '';
      const data = await resolveInput(input);
      sendJson(res, 200, { ok: true, ...data });
      return;
    }

    if (requestUrl.pathname === '/api/media') {
      await proxyMedia(req, res, requestUrl);
      return;
    }

    if (requestUrl.pathname === '/api/image') {
      await proxyImage(req, res, requestUrl);
      return;
    }

    await serveStatic(req, res, requestUrl.pathname);
  } catch (err) {
    const status = err instanceof AppError ? err.status : 500;
    if (!(err instanceof AppError)) console.error('[xframe] request error:', err);
    if (!res.headersSent) {
      sendJson(res, status, {
        ok: false,
        error: err instanceof AppError ? err.message : '服务器内部错误。',
      });
    } else {
      res.destroy();
    }
  }
}

function startServer() {
  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      console.error('[xframe] unhandled:', err);
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: '服务器内部错误。' });
      else res.destroy();
    });
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`[xframe] 端口 ${PORT} 已被占用。请关闭旧实例，或设置 PORT=其他端口 后重试。`);
      process.exit(1);
    }
    console.error('[xframe] server error:', err);
    process.exit(1);
  });

  server.listen(PORT, HOST, () => {
    console.log('');
    console.log('  ██╗  ██╗███████╗██████╗  █████╗ ███╗   ███╗███████╗');
    console.log('  ╚██╗██╔╝██╔════╝██╔══██╗██╔══██╗████╗ ████║██╔════╝');
    console.log('   ╚███╔╝ █████╗  ██████╔╝███████║██╔████╔██║█████╗  ');
    console.log('   ██╔██╗ ██╔══╝  ██╔══██╗██╔══██║██║╚██╔╝██║██╔══╝  ');
    console.log('  ██╔╝ ██╗██║     ██║  ██║██║  ██║██║ ╚═╝ ██║███████╗');
    console.log('  ╚═╝  ╚═╝╚═╝     ╚═╝  ╚═╝╚═╝  ╚═╝╚═╝     ╚═╝╚══════╝');
    console.log('');
    console.log(`  本机地址: http://${HOST}:${PORT}`);
    console.log(`  网络通道: ${proxyLabel(process.env.HTTPS_PROXY || process.env.HTTP_PROXY || null)}`);
    console.log('  按 Ctrl+C 停止');
    console.log('');
  });

  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => {
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 1500).unref();
    });
  }
}
