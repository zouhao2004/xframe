/* XFrame — front-end controller */

const $ = (id) => document.getElementById(id);
const STATIC_MODE = document.querySelector('meta[name="xframe-mode"]')?.content === 'static';
const REPO_URL = 'https://github.com/zouhao2004/xframe';

const app = $('app');
const topbar = $('topbar');
const controls = $('controls');
const stage = $('stage');
const empty = $('empty');
const loader = $('loader');
const loaderText = $('loaderText');
const errorPanel = $('errorPanel');
const errorTitle = $('errorTitle');
const errorText = $('errorText');
const retryBtn = $('retryBtn');
const changeBtn = $('changeBtn');

const urlForm = $('urlForm');
const urlInput = $('urlInput');
const heroForm = $('heroForm');
const heroInput = $('heroInput');
const pasteBtn = $('pasteBtn');

const videoShell = $('videoShell');
const video = $('video');
const tweetChip = $('tweetChip');
const avatar = $('avatar');
const avatarFallback = $('avatarFallback');
const authorName = $('authorName');
const authorHandle = $('authorHandle');
const tweetText = $('tweetText');
const tweetLink = $('tweetLink');
const qualityPill = $('qualityPill');
const qualityText = $('qualityText');
const videoTabs = $('videoTabs');
const bigPlay = $('bigPlay');
const bufferSpinner = $('bufferSpinner');
const captureFlash = $('captureFlash');
const downloadBtn = $('downloadBtn');

const timeline = $('timeline');
const timelineRail = timeline.querySelector('.timeline-rail');
const timelineTooltip = $('timelineTooltip');
const timelineBuffer = $('timelineBuffer');
const timelineProgress = $('timelineProgress');
const timelineThumb = $('timelineThumb');
const seek = $('seek');
const currentTimeEl = $('currentTime');
const durationEl = $('duration');

const playBtn = $('playBtn');
const playIcon = $('playIcon');
const prevFrame = $('prevFrame');
const nextFrame = $('nextFrame');
const copyBtn = $('copyBtn');
const shotBtn = $('shotBtn');
const muteBtn = $('muteBtn');
const muteIcon = $('muteIcon');
const fsBtn = $('fsBtn');
const fsIcon = $('fsIcon');

const helpBtn = $('helpBtn');
const helpDialog = $('helpDialog');
const toastStack = $('toastStack');

const state = {
  data: null,
  media: null,
  mediaIndex: 0,
  duration: 0,
  loading: false,
  error: false,
  errorKind: null,
  lastUrl: '',
  loadToken: 0,
  resolveController: null,
  scrubbing: false,
  pointerScrub: false,
  wasPlayingBeforeScrub: false,
  pendingSeek: null,
  seekRaf: 0,
  seeking: false,
  capturing: false,
  downloading: false,
  bufferTimer: 0,
  idleTimer: 0,
  hoverChrome: false,
  uiRaf: 0,
  frameStep: 1 / 30,
};

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function formatTime(value) {
  const total = Math.max(0, Number(value) || 0);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = Math.floor(total % 60);
  const centis = Math.min(99, Math.floor((total - Math.floor(total)) * 100));
  const pad = (n) => String(n).padStart(2, '0');
  if (hours > 0) return `${hours}:${pad(minutes)}:${pad(seconds)}.${pad(centis)}`;
  return `${pad(minutes)}:${pad(seconds)}.${pad(centis)}`;
}

function fileTime(value) {
  return formatTime(value).replace(/[:.]/g, '-');
}

function setIcon(svgElement, symbolId) {
  const use = svgElement?.querySelector('use');
  if (use) use.setAttribute('href', `#${symbolId}`);
}

function makeIcon(symbolId) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#${symbolId}`);
  svg.appendChild(use);
  return svg;
}

function waitFor(el, eventName, timeout = 4000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      el.removeEventListener(eventName, onEvent);
      clearTimeout(timer);
      resolve(result);
    };
    const onEvent = () => finish(true);
    el.addEventListener(eventName, onEvent, { once: true });
    const timer = setTimeout(() => finish(false), timeout);
  });
}

/* ------------------------------------------------------------------ */
/* Toasts and flash                                                    */
/* ------------------------------------------------------------------ */

function showToast(message, type = 'success', thumbnail = null) {
  const toast = document.createElement('div');
  toast.className = `toast${type === 'error' ? ' is-error' : ''}`;
  const iconWrap = document.createElement('span');
  iconWrap.className = 'toast-icon';
  iconWrap.appendChild(makeIcon(type === 'error' ? 'i-alert' : 'i-check'));
  const text = document.createElement('span');
  text.textContent = message;
  toast.append(iconWrap, text);

  let objectUrl = null;
  if (thumbnail) {
    objectUrl = URL.createObjectURL(thumbnail);
    const img = document.createElement('img');
    img.src = objectUrl;
    img.alt = '';
    toast.appendChild(img);
  }

  toastStack.appendChild(toast);
  while (toastStack.children.length > 3) {
    toastStack.firstElementChild?.remove();
  }

  const remove = () => {
    if (!toast.isConnected) return;
    toast.classList.add('is-leaving');
    setTimeout(() => {
      toast.remove();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    }, 190);
  };
  setTimeout(remove, type === 'error' ? 5200 : 3600);
}

function flashScreen() {
  captureFlash.classList.remove('is-active');
  void captureFlash.offsetWidth;
  captureFlash.classList.add('is-active');
  setTimeout(() => captureFlash.classList.remove('is-active'), 460);
}

/* ------------------------------------------------------------------ */
/* Idle chrome                                                         */
/* ------------------------------------------------------------------ */

function wake() {
  app.classList.remove('is-idle');
  clearTimeout(state.idleTimer);
  if (
    state.hoverChrome ||
    state.scrubbing ||
    state.capturing ||
    state.loading ||
    state.error ||
    helpDialog.open ||
    !state.data ||
    video.paused
  ) {
    return;
  }
  state.idleTimer = setTimeout(() => {
    if (
      !video.paused &&
      !state.scrubbing &&
      !state.capturing &&
      !state.hoverChrome &&
      !helpDialog.open &&
      !state.error
    ) {
      app.classList.add('is-idle');
    }
  }, 2800);
}

for (const el of [topbar, controls, tweetChip]) {
  el.addEventListener('pointerenter', () => {
    state.hoverChrome = true;
    wake();
  });
  el.addEventListener('pointerleave', () => {
    state.hoverChrome = false;
    wake();
  });
}

document.addEventListener('pointermove', wake, { passive: true });
document.addEventListener('pointerdown', wake, { passive: true });
document.addEventListener('keydown', wake, { passive: true });
document.addEventListener('touchstart', wake, { passive: true });

/* ------------------------------------------------------------------ */
/* Video UI state                                                      */
/* ------------------------------------------------------------------ */

function updatePlayUI() {
  const playing = !video.paused && !video.ended;
  setIcon(playIcon, playing ? 'i-pause' : 'i-play');
  playBtn.dataset.state = playing ? 'playing' : 'paused';
  playBtn.setAttribute('aria-label', playing ? '暂停' : '播放');
  playBtn.title = playing ? '暂停 (Space)' : '播放 (Space)';

  const ready = video.readyState >= 1 && (video.videoWidth > 0 || Boolean(state.media?.posterSrc));
  const showBigPlay =
    Boolean(state.data) &&
    !state.error &&
    !state.loading &&
    !state.capturing &&
    !state.scrubbing &&
    ready &&
    video.paused;
  bigPlay.hidden = !showBigPlay;
}

function updateMuteUI() {
  setIcon(muteIcon, video.muted ? 'i-muted' : 'i-volume');
  muteBtn.setAttribute('aria-label', video.muted ? '取消静音' : '静音');
  muteBtn.title = video.muted ? '取消静音 (M)' : '静音 (M)';
}

function updateQualityText() {
  const media = state.media;
  const width = video.videoWidth || media?.width || 0;
  const height = video.videoHeight || media?.height || 0;
  const parts = [];
  if (width && height) parts.push(`${width}×${height}`);
  if (media?.bitrate) parts.push(`${(media.bitrate / 1e6).toFixed(1)} Mbps`);
  if (!parts.length) parts.push('最高画质');
  qualityText.textContent = parts.join(' · ');
}

function updatePlaybackDuration() {
  const duration = Number.isFinite(video.duration) && video.duration > 0
    ? video.duration
    : (Number(state.media?.duration) || 0);
  state.duration = duration;
  durationEl.textContent = formatTime(duration);
  seek.max = String(Math.max(duration, 0.001));
  seek.disabled = !state.data;
  setSeekUI(clamp(video.currentTime || 0, 0, Math.max(duration, 0)));
}

function setSeekUI(value) {
  const duration = state.duration;
  const safe = clamp(Number(value) || 0, 0, Math.max(duration, 0));
  const percent = duration > 0 ? (safe / duration) * 100 : 0;
  timelineProgress.style.width = `${percent}%`;
  timelineThumb.style.left = `${percent}%`;
  currentTimeEl.textContent = formatTime(safe);
  seek.value = String(safe);
}

function updateBuffered() {
  if (!state.duration) {
    timelineBuffer.style.width = '0%';
    return;
  }
  let end = 0;
  for (let i = 0; i < video.buffered.length; i += 1) {
    end = Math.max(end, video.buffered.end(i));
  }
  timelineBuffer.style.width = `${clamp((end / state.duration) * 100, 0, 100)}%`;
}

function hideBufferSpinner() {
  clearTimeout(state.bufferTimer);
  state.bufferTimer = 0;
  bufferSpinner.hidden = true;
}

function showBufferSoon() {
  clearTimeout(state.bufferTimer);
  if (video.paused) return;
  state.bufferTimer = setTimeout(() => {
    if (!video.paused) bufferSpinner.hidden = false;
  }, 420);
}

function startUiLoop() {
  if (state.uiRaf) return;
  const tick = () => {
    state.uiRaf = 0;
    if (video.paused) return;
    if (!state.scrubbing) setSeekUI(video.currentTime);
    state.uiRaf = requestAnimationFrame(tick);
  };
  state.uiRaf = requestAnimationFrame(tick);
}

function stopUiLoop() {
  if (state.uiRaf) cancelAnimationFrame(state.uiRaf);
  state.uiRaf = 0;
}

/* ------------------------------------------------------------------ */
/* Load a link                                                         */
/* ------------------------------------------------------------------ */

function setLoadingUI() {
  app.classList.remove('is-empty', 'has-video', 'is-error', 'is-idle');
  app.classList.add('is-loading');
  empty.hidden = true;
  loader.hidden = false;
  errorPanel.hidden = true;
  loaderText.textContent = '正在解析帖子…';
  controls.style.pointerEvents = 'none';
  videoShell.hidden = true;
  tweetChip.hidden = true;
  qualityPill.hidden = true;
  videoTabs.hidden = true;
  downloadBtn.hidden = true;
}

function showError(message, kind = 'load') {
  state.loading = false;
  state.error = true;
  state.errorKind = kind;
  app.classList.remove('is-loading', 'has-video', 'is-idle');
  app.classList.add('is-error');
  loader.hidden = true;
  errorPanel.hidden = false;
  errorTitle.textContent = kind === 'media' ? '视频加载失败' : '无法打开这个链接';
  errorText.textContent = message;
  if (!state.data) videoShell.hidden = true;
  clearTimeout(state.idleTimer);
  updatePlayUI();
}

function abortCurrentResolve() {
  if (state.resolveController) {
    state.resolveController.abort();
    state.resolveController = null;
  }
}

async function loadLink(input) {
  const incoming = String(input || '').trim();
  if (!incoming) {
    showToast('请先粘贴一个 X / Twitter 视频链接。', 'error');
    (app.classList.contains('is-empty') ? heroInput : urlInput).focus();
    return;
  }

  state.lastUrl = incoming;
  state.loadToken += 1;
  const token = state.loadToken;
  abortCurrentResolve();
  const controller = new AbortController();
  state.resolveController = controller;

  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 30000);

  state.loading = true;
  state.error = false;
  state.errorKind = null;
  setLoadingUI();
  video.pause();
  updatePlayUI();
  clearTimeout(state.idleTimer);

  try {
    let payload = null;
    if (STATIC_MODE) {
      const { resolveStatic } = await import('./static-resolver.js');
      payload = await resolveStatic(incoming, controller.signal);
    } else {
      const response = await fetch(`/api/resolve?url=${encodeURIComponent(incoming)}`, {
        signal: controller.signal,
        headers: { accept: 'application/json' },
      });
      try {
        payload = await response.json();
      } catch {
        /* handled below */
      }
      if (!response.ok && payload?.ok !== false) {
        throw new Error(`解析失败（HTTP ${response.status}）。`);
      }
    }
    if (token !== state.loadToken) return;
    if (!payload?.ok || !Array.isArray(payload.media) || payload.media.length === 0) {
      throw new Error(payload?.error || '没有解析到可播放的视频。');
    }

    state.data = payload;
    state.mediaIndex = 0;
    state.media = payload.media[0];
    state.loading = false;
    state.error = false;
    state.errorKind = null;
    state.resolveController = null;

    urlInput.value = payload.url || incoming;
    heroInput.value = payload.url || incoming;
    document.title = `${payload.author?.name || 'X 视频'} · XFrame`;
    history.replaceState(null, '', `${location.pathname}?url=${encodeURIComponent(payload.url || incoming)}`);

    applyTweet(payload);
    renderTabs(payload);
    videoShell.hidden = false;
    loader.hidden = true;
    errorPanel.hidden = true;
    empty.hidden = true;
    app.classList.remove('is-loading', 'is-error');
    app.classList.add('has-video');
    controls.style.pointerEvents = '';
    selectMedia(0, { silent: true });
    if (document.activeElement instanceof HTMLElement && document.activeElement.matches('input, textarea')) {
      document.activeElement.blur();
    }
    wake();
  } catch (err) {
    if (token !== state.loadToken) return;
    if (err.name === 'AbortError' && !timedOut) return;
    const message = timedOut
      ? '解析超时。请检查网络或代理后重试。'
      : (err.message || '无法解析这个链接，请稍后重试。');
    showError(message, 'load');
  } finally {
    clearTimeout(timeout);
    if (token === state.loadToken) {
      state.loading = false;
      state.resolveController = null;
    }
  }
}

function applyTweet(data) {
  const author = data.author || {};
  const isDirect = data.source === 'direct';
  tweetChip.hidden = false;
  tweetChip.style.display = '';

  authorName.textContent = author.name || (isDirect ? '直接视频' : 'X 用户');
  authorHandle.textContent = author.handle && !isDirect ? `@${author.handle}` : '';
  authorHandle.hidden = !authorHandle.textContent;

  const initial = (author.name || author.handle || 'X').trim().charAt(0).toUpperCase();
  avatarFallback.textContent = initial || 'X';
  avatar.hidden = false;
  avatarFallback.hidden = false;
  avatar.removeAttribute('src');
  if (author.avatar) {
    avatar.src = STATIC_MODE ? author.avatar : `/api/image?u=${encodeURIComponent(author.avatar)}`;
  } else {
    avatar.hidden = true;
  }

  tweetText.textContent = data.text || '';
  tweetText.hidden = !data.text;
  tweetLink.hidden = isDirect;
  tweetLink.href = data.url || '#';
}

function renderTabs(data) {
  videoTabs.replaceChildren();
  if (!data.media || data.media.length < 2) {
    videoTabs.hidden = true;
    return;
  }
  data.media.forEach((item, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `video-tab${index === state.mediaIndex ? ' is-active' : ''}`;
    button.textContent = `视频 ${index + 1}`;
    button.setAttribute('aria-pressed', index === state.mediaIndex ? 'true' : 'false');
    button.addEventListener('click', () => {
      if (index === state.mediaIndex) return;
      selectMedia(index);
    });
    videoTabs.appendChild(button);
  });
  videoTabs.hidden = false;
}

function selectMedia(index, options = {}) {
  const media = state.data?.media?.[index];
  if (!media) return;

  state.mediaIndex = index;
  state.media = media;
  state.duration = Number(media.duration) || 0;
  state.error = false;
  state.errorKind = null;
  app.classList.remove('is-error', 'is-idle');
  errorPanel.hidden = true;
  videoShell.hidden = false;

  hideBufferSpinner();
  video.pause();
  video.removeAttribute('src');
  video.load();

  if (STATIC_MODE) video.crossOrigin = 'anonymous';
  else video.removeAttribute('crossorigin');

  video.poster = media.posterSrc || '';
  const baseSrc = STATIC_MODE ? (media.origin || media.src) : media.src;
  const separator = baseSrc.includes('?') ? '&' : '?';
  const suffix = options.cacheBust ? `${separator}r=${Date.now()}` : '';
  video.src = `${baseSrc}${suffix}`;
  video.load();

  seek.min = '0';
  seek.max = String(Math.max(state.duration, 0.001));
  seek.value = '0';
  seek.disabled = false;
  timelineProgress.style.width = '0%';
  timelineBuffer.style.width = '0%';
  timelineThumb.style.left = '0%';
  currentTimeEl.textContent = formatTime(0);
  durationEl.textContent = formatTime(state.duration);

  qualityPill.hidden = false;
  updateQualityText();
  downloadBtn.hidden = false;
  downloadBtn.href = media.download;
  shotBtn.disabled = true;
  bigPlay.hidden = true;
  updatePlayUI();

  [...videoTabs.children].forEach((button, i) => {
    button.classList.toggle('is-active', i === index);
    button.setAttribute('aria-pressed', i === index ? 'true' : 'false');
  });

  wake();
}

function retryCurrent() {
  errorPanel.hidden = true;
  app.classList.remove('is-error');
  if (state.errorKind === 'media' && state.data) {
    app.classList.add('has-video');
    selectMedia(state.mediaIndex, { cacheBust: true });
    return;
  }
  if (state.lastUrl) loadLink(state.lastUrl);
}

function resetToHome() {
  state.loadToken += 1;
  abortCurrentResolve();
  state.data = null;
  state.media = null;
  state.mediaIndex = 0;
  state.duration = 0;
  state.loading = false;
  state.error = false;
  state.errorKind = null;
  clearTimeout(state.idleTimer);
  hideBufferSpinner();
  stopUiLoop();
  video.pause();
  video.removeAttribute('src');
  video.removeAttribute('poster');
  video.load();
  app.classList.remove('has-video', 'is-loading', 'is-error', 'is-idle');
  app.classList.add('is-empty');
  empty.hidden = false;
  loader.hidden = true;
  errorPanel.hidden = true;
  videoShell.hidden = true;
  tweetChip.hidden = true;
  qualityPill.hidden = true;
  videoTabs.hidden = true;
  downloadBtn.hidden = true;
  bigPlay.hidden = true;
  history.replaceState(null, '', location.pathname);
  document.title = 'XFrame · X 视频截帧';
  heroInput.value = urlInput.value;
  requestAnimationFrame(() => {
    heroInput.focus({ preventScroll: true });
    heroInput.select();
  });
}

/* ------------------------------------------------------------------ */
/* Playback, seeking, capture                                          */
/* ------------------------------------------------------------------ */

async function togglePlay() {
  if (!state.data || state.error) return;
  if (video.paused) {
    if (video.ended) video.currentTime = 0;
    try {
      await video.play();
    } catch {
      showToast('播放失败，请确认视频已加载完成。', 'error');
    }
  } else {
    video.pause();
  }
}

function seekTo(value, options = {}) {
  if (!state.data) return;
  const duration = state.duration || 0;
  const max = Math.max(0, duration - 0.001);
  const target = clamp(Number(value) || 0, 0, max);
  if (options.pause) video.pause();
  video.currentTime = target;
  setSeekUI(target);
  updateBuffered();
  wake();
}

function stepFrame(direction) {
  if (!state.data) return;
  video.pause();
  seekTo((video.currentTime || 0) + direction * state.frameStep, { pause: true });
}

function scheduleScrub(value) {
  state.pendingSeek = value;
  if (state.seekRaf) return;
  state.seekRaf = requestAnimationFrame(() => {
    state.seekRaf = 0;
    if (state.pendingSeek == null) return;
    video.currentTime = state.pendingSeek;
    state.pendingSeek = null;
  });
}

function beginScrub() {
  if (!state.data) return;
  state.scrubbing = true;
  state.pointerScrub = true;
  state.wasPlayingBeforeScrub = !video.paused;
  if (!video.paused) video.pause();
  timeline.classList.add('is-dragging');
  updatePlayUI();
  wake();
}

function finishScrub() {
  if (!state.scrubbing) return;
  if (state.seekRaf) {
    cancelAnimationFrame(state.seekRaf);
    state.seekRaf = 0;
  }
  if (state.pendingSeek != null) {
    video.currentTime = state.pendingSeek;
    state.pendingSeek = null;
  }
  const shouldResume = state.pointerScrub && state.wasPlayingBeforeScrub && !state.error;
  state.scrubbing = false;
  state.pointerScrub = false;
  state.wasPlayingBeforeScrub = false;
  timeline.classList.remove('is-dragging');
  updatePlayUI();
  if (shouldResume) video.play().catch(() => {});
  wake();
}

async function ensureFrame() {
  if (video.readyState < 2) await waitFor(video, 'loadeddata', 5000);
  if (video.seeking) await waitFor(video, 'seeked', 5000);
  await new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    let frameId = null;
    if (typeof video.requestVideoFrameCallback === 'function') {
      frameId = video.requestVideoFrameCallback(() => done());
    }
    const timer = setTimeout(() => {
      if (frameId != null && typeof video.cancelVideoFrameCallback === 'function') {
        try { video.cancelVideoFrameCallback(frameId); } catch { /* noop */ }
      }
      done();
    }, 180);
    if (frameId == null) requestAnimationFrame(() => requestAnimationFrame(done));
  });
}

function filenameForFrame() {
  const handle = String(state.data?.author?.handle || 'x').replace(/[^\w-]/g, '').slice(0, 32) || 'x';
  return `xframe_${handle}_${fileTime(video.currentTime)}.png`;
}

function downloadBlob(blob, filename) {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
}

function filenameForOriginal(media) {
  const handle = String(state.data?.author?.handle || media?.handle || 'x').replace(/[^\w-]/g, '').slice(0, 32) || 'x';
  const size = media?.width && media?.height ? `${media.width}x${media.height}` : 'best';
  return `xframe_${handle}_${media?.tweetId || 'video'}_${state.mediaIndex + 1}_${size}.mp4`;
}

async function downloadOriginalStatic() {
  if (state.downloading || !state.media?.origin) return;
  state.downloading = true;
  downloadBtn.setAttribute('aria-busy', 'true');
  showToast('正在下载最高画质原片，大文件可能需要一些时间…');
  try {
    const response = await fetch(state.media.origin, { referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    if (!blob.size) throw new Error('服务器返回了空文件');
    downloadBlob(blob, filenameForOriginal(state.media));
    showToast(`原片已保存（${(blob.size / 1048576).toFixed(1)} MB）`);
  } catch (err) {
    showToast(`原片下载失败：${err.message}`, 'error');
  } finally {
    state.downloading = false;
    downloadBtn.removeAttribute('aria-busy');
  }
}

async function copyBlob(blob) {
  if (!navigator.clipboard?.write || typeof window.ClipboardItem === 'undefined') {
    throw new Error('当前浏览器不支持复制图片，请直接保存截图。');
  }
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
}

async function captureFrame(action = 'download') {
  if (state.capturing) return;
  if (!state.data || !video.videoWidth) {
    showToast('画面还没有准备好，请稍等片刻。', 'error');
    return;
  }

  state.capturing = true;
  shotBtn.disabled = true;
  const wasPlaying = !video.paused;
  if (wasPlaying) video.pause();
  updatePlayUI();

  try {
    await ensureFrame();
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) throw new Error('无法读取当前画面。');

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('浏览器无法创建截图画布。');
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(video, 0, 0, width, height);

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result) resolve(result);
        else reject(new Error('截图编码失败。'));
      }, 'image/png');
    });

    if (action === 'copy') {
      await copyBlob(blob);
      showToast(`已复制当前帧（${width}×${height}）到剪贴板。`);
    } else {
      downloadBlob(blob, filenameForFrame());
      flashScreen();
      showToast(`已保存 ${width}×${height} 无损 PNG`, 'success', blob);
    }
  } catch (err) {
    showToast(err.message || '截图失败，请重试。', 'error');
  } finally {
    state.capturing = false;
    shotBtn.disabled = false;
    updatePlayUI();
    if (wasPlaying && !state.error) video.play().catch(() => {});
    wake();
  }
}

function toggleMute() {
  video.muted = !video.muted;
  updateMuteUI();
  wake();
}

async function toggleFullscreen() {
  try {
    if (!document.fullscreenElement) {
      if (app.requestFullscreen) await app.requestFullscreen();
      else if (typeof video.webkitEnterFullscreen === 'function') video.webkitEnterFullscreen();
      else showToast('当前浏览器不支持全屏。', 'error');
    } else {
      await document.exitFullscreen();
    }
  } catch {
    showToast('无法切换全屏。', 'error');
  }
  wake();
}

/* ------------------------------------------------------------------ */
/* Event wiring                                                        */
/* ------------------------------------------------------------------ */

urlForm.addEventListener('submit', (event) => {
  event.preventDefault();
  loadLink(urlInput.value);
});
heroForm.addEventListener('submit', (event) => {
  event.preventDefault();
  loadLink(heroInput.value);
});
urlInput.addEventListener('input', () => { heroInput.value = urlInput.value; });
heroInput.addEventListener('input', () => { urlInput.value = heroInput.value; });

pasteBtn.addEventListener('click', async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (!text.trim()) {
      showToast('剪贴板是空的。', 'error');
      return;
    }
    heroInput.value = text.trim();
    urlInput.value = text.trim();
    heroInput.focus();
  } catch {
    showToast('无法读取剪贴板，请手动粘贴。', 'error');
    heroInput.focus();
  }
});

retryBtn.addEventListener('click', retryCurrent);
changeBtn.addEventListener('click', resetToHome);

playBtn.addEventListener('click', togglePlay);
bigPlay.addEventListener('click', togglePlay);
prevFrame.addEventListener('click', () => stepFrame(-1));
nextFrame.addEventListener('click', () => stepFrame(1));
shotBtn.addEventListener('click', () => captureFrame('download'));
copyBtn.addEventListener('click', () => captureFrame('copy'));
muteBtn.addEventListener('click', toggleMute);
fsBtn.addEventListener('click', toggleFullscreen);
downloadBtn.addEventListener('click', (event) => {
  if (!state.media) return;
  if (STATIC_MODE) {
    event.preventDefault();
    downloadOriginalStatic();
    return;
  }
  showToast('正在下载最高画质原片…');
});

video.addEventListener('click', () => {
  if (document.activeElement instanceof HTMLElement && document.activeElement.matches('input, textarea')) {
    document.activeElement.blur();
  }
  if (app.classList.contains('is-idle')) {
    wake();
    return;
  }
  togglePlay();
});
video.addEventListener('dblclick', (event) => {
  event.preventDefault();
  toggleFullscreen();
});

video.addEventListener('loadedmetadata', () => {
  updatePlaybackDuration();
  updateQualityText();
  shotBtn.disabled = !video.videoWidth;
  updatePlayUI();
});

video.addEventListener('loadeddata', () => {
  hideBufferSpinner();
  shotBtn.disabled = !video.videoWidth;
  updateQualityText();
  if (video.videoWidth) video.poster = '';
  updatePlayUI();
});

video.addEventListener('canplay', hideBufferSpinner);
video.addEventListener('waiting', showBufferSoon);
video.addEventListener('stalled', showBufferSoon);
video.addEventListener('playing', () => {
  hideBufferSpinner();
  updatePlayUI();
  startUiLoop();
  wake();
});
video.addEventListener('pause', () => {
  stopUiLoop();
  hideBufferSpinner();
  setSeekUI(video.currentTime);
  updatePlayUI();
  wake();
});
video.addEventListener('ended', () => {
  stopUiLoop();
  updatePlayUI();
  wake();
});
video.addEventListener('timeupdate', () => {
  if (!state.scrubbing) setSeekUI(video.currentTime);
  updateBuffered();
});
video.addEventListener('progress', updateBuffered);
video.addEventListener('seeked', () => {
  hideBufferSpinner();
  if (!state.scrubbing) setSeekUI(video.currentTime);
  updateBuffered();
});
video.addEventListener('volumechange', updateMuteUI);
video.addEventListener('error', () => {
  if (!state.data || !video.getAttribute('src')) return;
  if (state.loading) return;
  const code = video.error?.code;
  let message = STATIC_MODE
    ? '在线版无法加载 X 视频。请确认浏览器能访问 video.twimg.com（通常需要代理），或改用仓库中的本地代理版。'
    : '视频加载失败。请确认网络代理可访问 video.twimg.com，然后重试。';
  if (code === 1) message = '视频加载被中止，请重试。';
  else if (code === 2) {
    message = STATIC_MODE
      ? '在线版连接 X 视频 CDN 失败。请确认浏览器代理能访问 video.twimg.com，或改用本地代理版。'
      : '视频源网络错误。请确认本机代理可访问 video.twimg.com，然后点击重试。';
  } else if (code === 3) message = '浏览器无法解码这个视频，可能是编码格式不受支持。';
  else if (code === 4) message = '视频源不可用或链接已失效。';
  showError(message, 'media');
});

seek.addEventListener('pointerdown', beginScrub);
seek.addEventListener('input', () => {
  if (!state.data) return;
  if (!state.scrubbing) {
    state.scrubbing = true;
    state.pointerScrub = false;
    timeline.classList.add('is-dragging');
    updatePlayUI();
  }
  const value = Number(seek.value) || 0;
  setSeekUI(value);
  scheduleScrub(value);
  wake();
});
seek.addEventListener('change', finishScrub);
window.addEventListener('pointerup', finishScrub);
window.addEventListener('pointercancel', finishScrub);

timeline.addEventListener('pointermove', (event) => {
  if (!state.duration) return;
  const rect = timelineRail.getBoundingClientRect();
  const x = clamp(event.clientX - rect.left, 0, rect.width);
  const time = (x / rect.width) * state.duration;
  timelineTooltip.textContent = formatTime(time);
  timelineTooltip.style.left = `${clamp(x, 36, rect.width - 36)}px`;
});
timeline.addEventListener('pointerleave', () => {
  if (!state.scrubbing) timelineTooltip.style.opacity = '';
});

document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented) return;
  const target = event.target;
  const typing = target instanceof Element && (
    target.matches('input, textarea, select') || target.isContentEditable
  );

  if (event.key === 'Escape') {
    if (helpDialog.open) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    return;
  }
  if (typing || helpDialog.open || !state.data) return;

  const key = event.key;
  if (key === ' ' || key === 'Spacebar') {
    event.preventDefault();
    togglePlay();
  } else if (key === 'ArrowLeft' || key === 'ArrowRight') {
    event.preventDefault();
    const delta = event.shiftKey ? 5 : 1;
    seekTo((video.currentTime || 0) + (key === 'ArrowLeft' ? -delta : delta));
  } else if (key === ',' || key === '<') {
    event.preventDefault();
    stepFrame(-1);
  } else if (key === '.' || key === '>') {
    event.preventDefault();
    stepFrame(1);
  } else if (key === 's' || key === 'S') {
    event.preventDefault();
    captureFrame('download');
  } else if (key === 'f' || key === 'F') {
    event.preventDefault();
    toggleFullscreen();
  } else if (key === 'm' || key === 'M') {
    event.preventDefault();
    toggleMute();
  } else if (key === 'Home') {
    event.preventDefault();
    seekTo(0);
  } else if (key === 'End') {
    event.preventDefault();
    seekTo(Math.max(0, state.duration - 0.001));
  }
});

document.addEventListener('fullscreenchange', () => {
  const isFullscreen = Boolean(document.fullscreenElement);
  setIcon(fsIcon, isFullscreen ? 'i-compress' : 'i-expand');
  fsBtn.setAttribute('aria-label', isFullscreen ? '退出全屏' : '全屏');
  fsBtn.title = isFullscreen ? '退出全屏 (F)' : '全屏 (F)';
  wake();
});

helpBtn.addEventListener('click', () => {
  if (helpDialog.open) return;
  helpDialog.showModal();
  clearTimeout(state.idleTimer);
  app.classList.remove('is-idle');
});
helpDialog.addEventListener('click', (event) => {
  if (event.target === helpDialog) helpDialog.close();
});
helpDialog.addEventListener('close', wake);

document.addEventListener('dragover', (event) => event.preventDefault());
document.addEventListener('drop', (event) => {
  event.preventDefault();
  const value = event.dataTransfer?.getData('text/uri-list')
    || event.dataTransfer?.getData('text/plain')
    || '';
  if (value.trim()) {
    urlInput.value = value.trim();
    heroInput.value = value.trim();
    loadLink(value);
  }
});

avatar.addEventListener('load', () => {
  avatar.hidden = false;
  avatarFallback.hidden = true;
});
avatar.addEventListener('error', () => {
  avatar.hidden = true;
  avatarFallback.hidden = false;
});

window.addEventListener('beforeunload', abortCurrentResolve);

updateMuteUI();
updatePlayUI();
updateQualityText();

function setupStaticUI() {
  if (!STATIC_MODE) return;
  app.classList.add('is-static');
  const badge = document.getElementById('heroBadgeText');
  if (badge) badge.textContent = 'X / TWITTER FRAME GRABBER · ONLINE';
  const hint = document.querySelector('.hero-hint');
  if (hint) {
    hint.textContent = '在线版 · 直连 X 媒体 CDN · 需要浏览器能访问 X';
    const link = document.createElement('a');
    link.href = REPO_URL;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = ' · 本地代理版';
    hint.appendChild(link);
  }
  const note = document.querySelector('.dialog-note');
  if (note) {
    note.textContent = '在线版由 GitHub Pages 托管，视频请求直连 X 媒体 CDN。若一直缓冲，请确认浏览器代理能访问 video.twimg.com，或改用仓库中的本地代理版。截图始终按视频原始分辨率生成，不受窗口大小影响。';
    const link = document.createElement('a');
    link.href = REPO_URL;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = '打开 GitHub 仓库';
    note.append(document.createElement('br'), link);
  }
}

setupStaticUI();

const initialUrl = new URL(location.href).searchParams.get('url');
if (initialUrl) {
  urlInput.value = initialUrl;
  heroInput.value = initialUrl;
  loadLink(initialUrl);
} else if (window.matchMedia('(pointer: fine)').matches) {
  setTimeout(() => heroInput.focus({ preventScroll: true }), 550);
}
