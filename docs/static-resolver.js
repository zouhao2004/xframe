/**
 * Browser-only resolver for the GitHub Pages build.
 *
 * The Node build proxies X media through localhost (works behind a system
 * proxy and keeps the canvas same-origin). The static build instead uses
 * FxTwitter for metadata and X's own CDN for the video. X's video CDN sends
 * `Access-Control-Allow-Origin`, so the video is loaded with crossorigin
 * "anonymous" and the canvas stays untainted for PNG capture.
 */

const FX_API = 'https://api.fxtwitter.com/status';
const VIDEO_HOSTS = new Set(['video.twimg.com']);

function cleanText(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\s*https:\/\/t\.co\/[A-Za-z0-9]+\s*$/i, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 1200);
}

export function extractTweetId(input) {
  const raw = String(input || '').trim();
  if (!raw) throw new Error('请先粘贴一个 X / Twitter 视频链接。');
  if (/^\d{10,25}$/.test(raw)) return raw;
  let decoded = raw;
  try { decoded = decodeURIComponent(raw); } catch { /* keep raw */ }
  const match = decoded.match(
    /(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/(?:[^/?#\s]+|i)\/status(?:es)?\/(\d{10,25})/i
  ) || decoded.match(/\/status(?:es)?\/(\d{10,25})/i);
  if (!match) {
    throw new Error('没有识别到帖子链接。请粘贴形如 https://x.com/用户名/status/1234567890 的地址。');
  }
  return match[1];
}

export function directMediaUrl(input) {
  const raw = String(input || '').trim();
  if (!/^https:\/\/video\.twimg\.com\//i.test(raw)) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || !VIDEO_HOSTS.has(url.hostname)) return null;
    if (!/\.mp4$/i.test(url.pathname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function qualityLabel(variant) {
  if (variant.width && variant.height) return `${Math.min(variant.width, variant.height)}p`;
  return '最高画质';
}

function parseVariant(raw) {
  const url = raw?.url;
  if (!url) return null;
  const type = String(raw.content_type || raw.type || '');
  if (type && !type.includes('mp4') && !/\.mp4(\?|$)/i.test(String(url))) return null;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || !VIDEO_HOSTS.has(parsed.hostname)) return null;
  if (!/\.mp4$/i.test(parsed.pathname)) return null;
  const dims = parsed.pathname.match(/\/(\d{2,5})x(\d{2,5})\//);
  return {
    url: parsed.toString(),
    width: dims ? Number(dims[1]) : null,
    height: dims ? Number(dims[2]) : null,
    bitrate: Number(raw.bitrate) || 0,
  };
}

function normalizeVariants(formats, fallbackWidth, fallbackHeight) {
  const map = new Map();
  for (const raw of formats || []) {
    const parsed = parseVariant(raw);
    if (!parsed) continue;
    const width = parsed.width || fallbackWidth || null;
    const height = parsed.height || fallbackHeight || null;
    const key = `${width || 0}x${height || 0}`;
    const previous = map.get(key);
    if (!previous || parsed.bitrate > previous.bitrate) {
      map.set(key, { ...parsed, width, height });
    }
  }
  return [...map.values()].sort(
    (a, b) => (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0) || b.bitrate - a.bitrate
  );
}

function makeMediaItem({ id, type, poster, duration, width, height, formats, tweetId, handle, index }) {
  const variants = normalizeVariants(formats, width, height);
  if (!variants.length) return null;
  const best = variants[0];
  const actualWidth = best.width || width || null;
  const actualHeight = best.height || height || null;
  return {
    id: String(id || `${tweetId}-${index}`),
    type: type || 'video',
    poster: poster || null,
    posterSrc: poster || null,
    duration: Number(duration) || 0,
    width: actualWidth,
    height: actualHeight,
    label: qualityLabel({ width: actualWidth, height: actualHeight }),
    bitrate: best.bitrate,
    src: best.url,
    origin: best.url,
    download: best.url,
    handle: handle || 'x',
    tweetId,
    variants: variants.slice(0, 8).map((variant) => ({
      label: qualityLabel(variant),
      width: variant.width,
      height: variant.height,
      bitrate: variant.bitrate,
      url: variant.url,
    })),
  };
}

function normalizeFx(tweet, id) {
  const handle = tweet.author?.screen_name || 'x';
  const all = tweet.media?.all || tweet.media?.videos || [];
  const media = [];
  all.forEach((item, index) => {
    if (!item || !(item.type === 'video' || item.type === 'animated_gif' || item.format === 'video/mp4')) return;
    let formats = Array.isArray(item.formats) && item.formats.length
      ? item.formats.filter((format) => format && (format.container === 'mp4' || /\.mp4(\?|$)/i.test(format.url || '')))
      : (Array.isArray(item.variants)
          ? item.variants.filter((format) => format && (String(format.content_type || '').includes('mp4') || /\.mp4(\?|$)/i.test(format.url || '')))
          : []);
    if (!formats.length && /\.mp4(\?|$)/i.test(item.url || '')) {
      formats = [{ url: item.url, bitrate: 0 }];
    }
    const built = makeMediaItem({
      id: item.id || item.url || `${id}-${index}`,
      type: item.type,
      poster: item.thumbnail_url || null,
      duration: item.duration || 0,
      width: item.width || null,
      height: item.height || null,
      formats,
      tweetId: id,
      handle,
      index,
    });
    if (!built) return;
    const duplicate = media.find((existing) => existing.poster === built.poster || existing.src === built.src);
    if (!duplicate) media.push(built);
  });

  if (!media.length) {
    throw new Error('这个帖子不包含可截取的视频（可能是纯文字、图片、投票或受保护内容）。');
  }

  return {
    ok: true,
    id,
    url: `https://x.com/${handle}/status/${id}`,
    text: cleanText(tweet.text),
    createdAt: tweet.created_at || null,
    author: {
      name: tweet.author?.name || handle || 'X 用户',
      handle,
      avatar: tweet.author?.avatar_url || null,
      verified: Boolean(tweet.author?.verification?.verified),
    },
    media,
    source: 'fx',
  };
}

export async function resolveStatic(input, signal) {
  const direct = directMediaUrl(input);
  if (direct) {
    const media = makeMediaItem({
      id: direct,
      type: 'video',
      poster: null,
      duration: 0,
      width: null,
      height: null,
      formats: [{ url: direct, bitrate: 0 }],
      tweetId: 'direct',
      handle: 'x',
      index: 0,
    });
    if (!media) throw new Error('这个视频直链不可用。');
    return {
      ok: true,
      id: 'direct',
      url: direct,
      text: '直接视频链接',
      createdAt: null,
      author: { name: '直接视频', handle: 'x', avatar: null, verified: false },
      media: [media],
      source: 'direct',
    };
  }

  const id = extractTweetId(input);
  let response;
  try {
    response = await fetch(`${FX_API}/${id}`, {
      signal,
      headers: { accept: 'application/json' },
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new Error('在线版无法连接解析服务。请确认网络可以访问 api.fxtwitter.com；如果 X 媒体加载失败，请使用仓库中的本地代理版。');
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    throw new Error('解析服务返回了无法识别的内容，请稍后重试。');
  }

  if (!response.ok || payload?.code !== 200 || !payload?.tweet) {
    if (payload?.code === 404) throw new Error('这个帖子不存在、已删除或不可见。');
    throw new Error(payload?.message || `解析失败（HTTP ${response.status}）。`);
  }

  return normalizeFx(payload.tweet, id);
}
