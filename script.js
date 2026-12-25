(() => {
  'use strict';

  /* ========================================================================
     Constants & Configuration
     ======================================================================== */

  const MAX_IMAGE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
  const MAX_VIDEO_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB
  const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
  const ALLOWED_IMAGE_EXT = /\.(jpe?g|png|webp)$/i;
  const ALLOWED_VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
  const ALLOWED_VIDEO_EXT = /\.(mp4|webm|mov)$/i;

  const VIDEO_FRAME_INTERVAL_MS = 1000 / 24; // Smooth 24 FPS live ASCII video

  // Monospace character width-to-height ratio (calibrated for bold line-height: 1.02)
  const CHAR_ASPECT_RATIO = 0.58;
  const MAX_OUTPUT_ROWS = 360;

  const CHAR_SETS = {
    standard: ' .,:;+=*#%@',
    dense: " .'`^\",:;Il!i><~+_-?][}{1)(|/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$",
    minimal: ' .:-=#@',
    blocks: ' ░▒▓█',
  };

  const BG_THEMES = {
    obsidian: { bg: '#07070b', monoFg: '#e9e4f5', noteFg: '#9b95ad', isLight: false },
    charcoal: { bg: '#14141d', monoFg: '#f0ecf8', noteFg: '#a8a2b8', isLight: false },
    midnight: { bg: '#140e1d', monoFg: '#efe6fa', noteFg: '#b8a8cf', isLight: false },
    paper:    { bg: '#f4efe6', monoFg: '#1d1a24', noteFg: '#635c70', isLight: true },
  };

  function getDefaultColumns() {
    return window.innerWidth <= 700 ? 112 : 180;
  }

  function createDefaultSettings() {
    return {
      mode: 'color', // 'color' | 'mono'
      columns: getDefaultColumns(),
      charsetKey: 'standard',
      customCharset: CHAR_SETS.standard,
      brightness: 0,
      contrast: 10,
      shadowBoost: 20,
      invert: false,
      bgKey: 'obsidian',
    };
  }

  /* ========================================================================
     Application State
     ======================================================================== */

  const state = {
    studioTab: 'image', // 'image' | 'video' (user-selected tab)
    mediaType: null, // null | 'image' | 'video'
    image: null,
    objectUrl: null,
    fileName: '',
    fileSize: 0,
    uploadToken: 0,
    settings: createDefaultSettings(),
    pixelCache: null, // { image, cols, rows, bgKey, pixels }
    ascii: null, // { columns, rows, plainLines, colorGrid }
    animFrameId: null,
    isAnimating: false,
    videoRafId: null,
    lastVideoFrameTs: 0,
    isSeeking: false,
    mediaRecorder: null,
    recordedChunks: [],
    isRecording: false,
  };

  // Reusable off-screen canvas for pixel sampling
  const sampleCanvas = document.createElement('canvas');
  const sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });

  /* ========================================================================
     DOM References
     ======================================================================== */

  const dom = {
    heroCta: document.getElementById('hero-cta'),
    studioSection: document.getElementById('studio'),
    errorBanner: document.getElementById('error-banner'),
    errorText: document.getElementById('error-text'),
    errorDismiss: document.getElementById('error-dismiss'),

    uploadZone: document.getElementById('upload-zone'),
    uploadTitle: document.getElementById('upload-title'),
    uploadMeta: document.getElementById('upload-meta'),
    fileInput: document.getElementById('file-input'),
    uploadLoading: document.getElementById('upload-loading'),
    mediaTabs: document.querySelectorAll('.mode-tab[data-media-tab]'),

    workspace: document.getElementById('workspace'),
    sourcePanelTitle: document.getElementById('source-panel-title'),
    sourcePreview: document.getElementById('source-preview'),
    sourceVideo: document.getElementById('source-video'),
    imageMeta: document.getElementById('image-meta'),
    replaceBtn: document.getElementById('replace-btn'),
    removeBtn: document.getElementById('remove-btn'),
    resetSettingsBtn: document.getElementById('reset-settings-btn'),

    modeButtons: document.querySelectorAll('.segmented-btn[data-mode]'),
    resolutionSlider: document.getElementById('resolution-slider'),
    resolutionValue: document.getElementById('resolution-value'),
    charsetSelect: document.getElementById('charset-select'),
    customCharsetWrap: document.getElementById('custom-charset-wrap'),
    customCharsetInput: document.getElementById('custom-charset-input'),
    brightnessSlider: document.getElementById('brightness-slider'),
    brightnessValue: document.getElementById('brightness-value'),
    contrastSlider: document.getElementById('contrast-slider'),
    contrastValue: document.getElementById('contrast-value'),
    shadowSlider: document.getElementById('shadow-slider'),
    shadowValue: document.getElementById('shadow-value'),
    invertToggle: document.getElementById('invert-toggle'),
    bgSwatches: document.querySelectorAll('.swatch[data-bg]'),

    terminalFrame: document.getElementById('terminal-frame'),
    terminalTitle: document.getElementById('terminal-title'),
    terminalBody: document.getElementById('terminal-body'),
    asciiOutput: document.getElementById('ascii-output'),
    asciiVideoCanvas: document.getElementById('ascii-video-canvas'),
    asciiStats: document.getElementById('ascii-stats'),
    animPlayBtn: document.getElementById('anim-play-btn'),
    animStopBtn: document.getElementById('anim-stop-btn'),
    videoPlayBtn: document.getElementById('video-play-btn'),
    videoPlayLabel: document.getElementById('video-play-label'),
    videoMuteBtn: document.getElementById('video-mute-btn'),
    videoMuteLabel: document.getElementById('video-mute-label'),
    videoScrubberBar: document.getElementById('video-scrubber-bar'),
    videoSeekSlider: document.getElementById('video-seek-slider'),
    videoTimeCurrent: document.getElementById('video-time-current'),
    videoTimeTotal: document.getElementById('video-time-total'),

    recordVideoBtn: document.getElementById('record-video-btn'),
    recordVideoLabel: document.getElementById('record-video-label'),
    downloadPngBtn: document.getElementById('download-png-btn'),
    downloadPngLabel: document.getElementById('download-png-label'),
    downloadTxtBtn: document.getElementById('download-txt-btn'),
    copyAsciiBtn: document.getElementById('copy-ascii-btn'),

    personalNoteInput: document.getElementById('personal-note-input'),
    quotePills: document.querySelectorAll('.quote-pill[data-quote]'),
    toastContainer: document.getElementById('toast-container'),
  };

  /* ========================================================================
     Utilities
     ======================================================================== */

  function clamp(value, min, max) {
    return value < min ? min : value > max ? max : value;
  }

  function debounce(fn, delayMs) {
    let timerId = null;
    return (...args) => {
      if (timerId !== null) clearTimeout(timerId);
      timerId = setTimeout(() => {
        timerId = null;
        fn(...args);
      }, delayMs);
    };
  }

  function formatFileSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function formatSigned(value) {
    return value > 0 ? `+${value}` : `${value}`;
  }

  function formatDuration(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
    const total = Math.floor(seconds);
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  }

  function showError(message) {
    dom.errorText.textContent = message;
    dom.errorBanner.hidden = false;
  }

  function clearError() {
    dom.errorText.textContent = '';
    dom.errorBanner.hidden = true;
  }

  function showToast(message, isError = false) {
    const toast = document.createElement('div');
    toast.className = isError ? 'toast is-error' : 'toast';

    const dot = document.createElement('span');
    dot.className = 'toast-dot';
    dot.setAttribute('aria-hidden', 'true');

    const text = document.createElement('span');
    text.textContent = message;

    toast.append(dot, text);
    dom.toastContainer.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(6px)';
      toast.style.transition = 'opacity 200ms ease, transform 200ms ease';
      setTimeout(() => toast.remove(), 220);
    }, 3000);
  }

  function revokeCurrentObjectUrl() {
    if (state.objectUrl) {
      URL.revokeObjectURL(state.objectUrl);
      state.objectUrl = null;
    }
  }

  function getActiveCharset() {
    const { charsetKey, customCharset } = state.settings;
    if (charsetKey === 'custom') {
      const cleaned = customCharset.replace(/[\r\n\t]/g, '');
      return cleaned.length >= 2 ? cleaned : CHAR_SETS.standard;
    }
    return CHAR_SETS[charsetKey] || CHAR_SETS.standard;
  }

  /* ========================================================================
     Media Upload & Validation (Photos & Videos)
     ======================================================================== */

  function detectMediaType(file) {
    if (!file) return null;
    const mime = (file.type || '').toLowerCase();
    const name = file.name || '';
    if (ALLOWED_IMAGE_MIMES.has(mime) || ALLOWED_IMAGE_EXT.test(name)) return 'image';
    if (ALLOWED_VIDEO_MIMES.has(mime) || ALLOWED_VIDEO_EXT.test(name)) return 'video';
    return null;
  }

  function setStudioTab(tab) {
    const nextTab = tab === 'video' ? 'video' : 'image';
    if (state.mediaType && state.mediaType !== nextTab) {
      removeCurrentImage({ silent: true });
    }
    state.studioTab = nextTab;
    clearError();

    dom.mediaTabs.forEach((btn) => {
      const active = btn.dataset.mediaTab === nextTab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });

    if (nextTab === 'video') {
      dom.fileInput.accept = '.mp4,.webm,.mov,video/mp4,video/webm,video/quicktime';
      dom.uploadTitle.textContent = 'Drop a short video here, or click to browse your device';
      dom.uploadMeta.textContent = 'Supports MP4, WEBM, and MOV · Up to 50 MB · Processed 100% locally';
    } else {
      dom.fileInput.accept = '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp';
      dom.uploadTitle.textContent = 'Drop a photograph here, or click to browse your device';
      dom.uploadMeta.textContent = 'Supports JPG, PNG, and WEBP · Up to 10 MB · Processed 100% locally';
    }
  }

  function validateFile(file) {
    if (!file) {
      return { error: 'No file was selected. Please choose a file.' };
    }

    const mediaType = detectMediaType(file);
    if (state.studioTab === 'image' && mediaType !== 'image') {
      return {
        error: 'Unsupported file type. Upload a JPG, JPEG, PNG, or WEBP photo (or switch to the Video ASCII tab).',
      };
    }

    if (state.studioTab === 'video' && mediaType !== 'video') {
      return {
        error: 'Unsupported file type. Upload an MP4, WEBM, or MOV video (or switch to the Photo Portrait tab).',
      };
    }

    if (file.size === 0) {
      return { error: 'This file appears to be empty. Please choose another file.' };
    }

    const maxBytes = mediaType === 'video' ? MAX_VIDEO_SIZE_BYTES : MAX_IMAGE_SIZE_BYTES;
    const maxLabel = mediaType === 'video' ? '50 MB' : '10 MB';
    if (file.size > maxBytes) {
      return {
        error: `File is too large (${formatFileSize(file.size)}). Maximum allowed size is ${maxLabel}.`,
      };
    }

    return { error: null, mediaType };
  }

  function setLoadingState(isLoading) {
    dom.uploadLoading.hidden = !isLoading;
    dom.uploadZone.setAttribute('aria-busy', String(isLoading));
  }

  function updateMediaUiMode(mediaType) {
    const isVideo = mediaType === 'video';
    dom.sourcePanelTitle.textContent = isVideo ? 'Original Video' : 'Original Photograph';
    dom.sourcePreview.hidden = isVideo;
    dom.sourceVideo.hidden = !isVideo;

    dom.asciiOutput.hidden = isVideo;
    dom.asciiVideoCanvas.hidden = !isVideo;

    dom.animPlayBtn.hidden = isVideo;
    if (isVideo) dom.animStopBtn.hidden = true;

    dom.videoPlayBtn.hidden = !isVideo;
    dom.videoMuteBtn.hidden = !isVideo;
    dom.videoScrubberBar.hidden = !isVideo;
    dom.recordVideoBtn.hidden = !isVideo;
    dom.downloadPngLabel.textContent = isVideo ? 'Download Frame PNG' : 'Download PNG';
    dom.downloadPngBtn.classList.toggle('btn-primary', !isVideo);
    dom.downloadPngBtn.classList.toggle('btn-secondary', isVideo);
  }

  function stopVideoRecording() {
    if (state.mediaRecorder && state.isRecording) {
      try {
        state.mediaRecorder.stop();
      } catch {
        // Ignore if already stopped
      }
    }
    state.isRecording = false;
    dom.recordVideoBtn.classList.remove('is-recording');
    dom.recordVideoLabel.textContent = 'Record ASCII Video';
  }

  function stopVideoPlayback() {
    if (state.videoRafId !== null) {
      cancelAnimationFrame(state.videoRafId);
      state.videoRafId = null;
    }
    stopVideoRecording();
    if (dom.sourceVideo) {
      dom.sourceVideo.pause();
    }
  }

  function releaseVideoElement() {
    stopVideoPlayback();
    dom.sourceVideo.onloadeddata = null;
    dom.sourceVideo.onerror = null;
    dom.sourceVideo.removeAttribute('src');
    if (typeof dom.sourceVideo.load === 'function') {
      dom.sourceVideo.load();
    }
  }

  function handleVideoUpload(file, token) {
    const nextUrl = URL.createObjectURL(file);
    const video = dom.sourceVideo;

    releaseVideoElement();
    video.muted = true;
    video.loop = true;
    video.playsInline = true;

    video.onloadeddata = () => {
      if (token !== state.uploadToken) {
        URL.revokeObjectURL(nextUrl);
        return;
      }

      if (!video.videoWidth || !video.videoHeight) {
        URL.revokeObjectURL(nextUrl);
        releaseVideoElement();
        setLoadingState(false);
        const msg = 'Could not read video dimensions. The file may be corrupted or use an unsupported codec.';
        showError(msg);
        showToast(msg, true);
        return;
      }

      cancelAnimation();
      revokeCurrentObjectUrl();

      state.mediaType = 'video';
      state.image = null;
      state.pixelCache = null;
      state.objectUrl = nextUrl;
      state.fileName = file.name || 'video';
      state.fileSize = file.size;

      dom.sourcePreview.removeAttribute('src');
      dom.imageMeta.textContent = '';

      const dimSpan = document.createElement('span');
      dimSpan.textContent = `${video.videoWidth} × ${video.videoHeight} px · ${formatDuration(video.duration)}`;
      const sizeSpan = document.createElement('span');
      sizeSpan.textContent = formatFileSize(file.size);
      dom.imageMeta.append(dimSpan, sizeSpan);

      dom.videoTimeCurrent.textContent = '0:00';
      dom.videoTimeTotal.textContent = formatDuration(video.duration);
      dom.videoSeekSlider.value = '0';
      dom.videoMuteLabel.textContent = 'Unmute';
      dom.videoPlayLabel.textContent = 'Pause';

      updateMediaUiMode('video');
      dom.uploadZone.hidden = true;
      dom.workspace.hidden = false;
      setLoadingState(false);

      // Render first frame immediately, then begin live playback
      renderVideoFrame(true);
      const playPromise = video.play && video.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          dom.videoPlayLabel.textContent = 'Play';
        });
      }
      startVideoLoop();
      showToast('Live ASCII video ready — processed 100% locally.');
    };

    video.onerror = () => {
      URL.revokeObjectURL(nextUrl);
      if (token !== state.uploadToken) return;
      releaseVideoElement();
      setLoadingState(false);
      const msg = 'Unable to play this video. Try an MP4 (H.264) or WEBM file.';
      showError(msg);
      showToast(msg, true);
    };

    video.src = nextUrl;
  }

  function handleFileUpload(file) {
    clearError();
    const { error, mediaType } = validateFile(file);
    if (error) {
      showError(error);
      showToast(error, true);
      return;
    }

    setLoadingState(true);
    const token = ++state.uploadToken;

    if (mediaType === 'video') {
      handleVideoUpload(file, token);
      return;
    }

    const nextUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      // Ignore stale loads if a newer upload started before this one finished
      if (token !== state.uploadToken) {
        URL.revokeObjectURL(nextUrl);
        return;
      }

      if (!img.naturalWidth || !img.naturalHeight) {
        URL.revokeObjectURL(nextUrl);
        setLoadingState(false);
        const msg = 'Could not read image dimensions. The file may be corrupted.';
        showError(msg);
        showToast(msg, true);
        return;
      }

      cancelAnimation();
      releaseVideoElement();
      revokeCurrentObjectUrl();

      state.mediaType = 'image';
      state.image = img;
      state.objectUrl = nextUrl;
      state.fileName = file.name || 'portrait';
      state.fileSize = file.size;
      state.pixelCache = null;

      dom.sourcePreview.src = nextUrl;
      dom.imageMeta.textContent = '';

      const dimSpan = document.createElement('span');
      dimSpan.textContent = `${img.naturalWidth} × ${img.naturalHeight} px`;
      const sizeSpan = document.createElement('span');
      sizeSpan.textContent = formatFileSize(file.size);
      dom.imageMeta.append(dimSpan, sizeSpan);

      updateMediaUiMode('image');
      dom.uploadZone.hidden = true;
      dom.workspace.hidden = false;
      setLoadingState(false);

      regeneratePortrait({ animate: true });
      showToast('Portrait composed locally in your browser.');
    };

    img.onerror = () => {
      URL.revokeObjectURL(nextUrl);
      if (token !== state.uploadToken) return;
      setLoadingState(false);
      const msg = 'Unable to decode this image. It may be corrupted or an unsupported format.';
      showError(msg);
      showToast(msg, true);
    };

    img.src = nextUrl;
  }

  function removeCurrentImage({ silent = false } = {}) {
    state.uploadToken++;
    cancelAnimation();
    releaseVideoElement();
    revokeCurrentObjectUrl();

    state.mediaType = null;
    state.image = null;
    state.pixelCache = null;
    state.ascii = null;
    state.fileName = '';
    state.fileSize = 0;

    dom.sourcePreview.removeAttribute('src');
    dom.imageMeta.textContent = '';
    dom.asciiOutput.textContent = '';
    dom.asciiStats.textContent = '0 × 0 characters';
    updateMediaUiMode('image');
    dom.workspace.hidden = true;
    dom.uploadZone.hidden = false;
    clearError();
    if (!silent) showToast('Media removed.');
  }

  /* ========================================================================
     ASCII Generation Engine (HTML Canvas API)
     ======================================================================== */

  // Reusable intermediate canvas for multi-step progressive downsampling
  const stepCanvas = document.createElement('canvas');
  const stepCtx = stepCanvas.getContext('2d');

  function downsampleImageToCanvas(img, targetW, targetH, bgColor) {
    let curW = img.naturalWidth;
    let curH = img.naturalHeight;
    let source = img;

    // Progressive halving preserves eyes, eyelashes, and hair strands on high-res photos
    while (curW * 0.5 > targetW && curH * 0.5 > targetH) {
      const nextW = Math.max(targetW, Math.round(curW * 0.5));
      const nextH = Math.max(targetH, Math.round(curH * 0.5));

      stepCanvas.width = nextW;
      stepCanvas.height = nextH;
      stepCtx.imageSmoothingEnabled = true;
      stepCtx.imageSmoothingQuality = 'high';
      stepCtx.drawImage(source, 0, 0, curW, curH, 0, 0, nextW, nextH);

      // Copy into a fresh buffer only if we need another pass
      if (nextW * 0.5 > targetW && nextH * 0.5 > targetH) {
        sampleCanvas.width = nextW;
        sampleCanvas.height = nextH;
        sampleCtx.imageSmoothingEnabled = true;
        sampleCtx.imageSmoothingQuality = 'high';
        sampleCtx.drawImage(stepCanvas, 0, 0);
        source = sampleCanvas;
      } else {
        source = stepCanvas;
      }

      curW = nextW;
      curH = nextH;
    }

    sampleCanvas.width = targetW;
    sampleCanvas.height = targetH;

    // Fill background first so transparent PNGs composite cleanly
    sampleCtx.fillStyle = bgColor;
    sampleCtx.fillRect(0, 0, targetW, targetH);

    sampleCtx.imageSmoothingEnabled = true;
    sampleCtx.imageSmoothingQuality = 'high';
    sampleCtx.drawImage(source, 0, 0, curW, curH, 0, 0, targetW, targetH);

    return sampleCtx.getImageData(0, 0, targetW, targetH).data;
  }

  // Mild 3x3 unsharp mask to sharpen facial edges (eyes, brows, nose, lips)
  function applyClarityPass(src, width, height, amount) {
    const out = new Uint8ClampedArray(src.length);
    for (let y = 0; y < height; y++) {
      const yPrev = y > 0 ? y - 1 : 0;
      const yNext = y < height - 1 ? y + 1 : height - 1;
      for (let x = 0; x < width; x++) {
        const xPrev = x > 0 ? x - 1 : 0;
        const xNext = x < width - 1 ? x + 1 : width - 1;

        const c = (y * width + x) * 4;
        const n = (yPrev * width + x) * 4;
        const s = (yNext * width + x) * 4;
        const w = (y * width + xPrev) * 4;
        const e = (y * width + xNext) * 4;

        for (let ch = 0; ch < 3; ch++) {
          const blur = (src[n + ch] + src[s + ch] + src[w + ch] + src[e + ch]) * 0.25;
          out[c + ch] = clamp(Math.round(src[c + ch] + (src[c + ch] - blur) * amount), 0, 255);
        }
        out[c + 3] = 255;
      }
    }
    return out;
  }

  function computeGridDimensions(sourceWidth, sourceHeight, requestedCols) {
    const columns = clamp(Math.round(requestedCols), 60, 240);
    const naturalRatio = sourceHeight / sourceWidth;
    let rows = Math.max(12, Math.round(columns * naturalRatio * CHAR_ASPECT_RATIO));
    let effectiveCols = columns;

    // Prevent extreme vertical media from creating excessive rows
    if (rows > MAX_OUTPUT_ROWS) {
      const scaleDown = MAX_OUTPUT_ROWS / rows;
      rows = MAX_OUTPUT_ROWS;
      effectiveCols = Math.max(24, Math.round(columns * scaleDown));
    }

    return { effectiveCols, rows };
  }

  function convertPixelsToAscii(pixels, effectiveCols, rows, settings) {
    const theme = BG_THEMES[settings.bgKey] || BG_THEMES.obsidian;
    const ramp = getActiveCharset();
    const rampLastIdx = ramp.length - 1;
    const effectiveInvert = theme.isLight ? !settings.invert : settings.invert;
    const isColorMode = settings.mode === 'color';

    const brightness = settings.brightness;
    const contrast = settings.contrast;
    const shadowStrength = (settings.shadowBoost || 0) / 100;
    const contrastFactor = (259 * (contrast + 255)) / (255 * (259 - contrast));

    const plainLines = new Array(rows);
    const colorGrid = new Uint8ClampedArray(effectiveCols * rows * 3);

    // Gentle gamma lift LUT for clean, faithful ink brightness on dark canvases
    const colorLiftLUT = new Uint8ClampedArray(256);
    for (let i = 0; i < 256; i++) {
      colorLiftLUT[i] = theme.isLight
        ? i
        : clamp(Math.round(Math.pow(i / 255, 0.8) * 255), 0, 255);
    }

    for (let y = 0; y < rows; y++) {
      let lineChars = '';
      const rowPixelOffset = y * effectiveCols;

      for (let x = 0; x < effectiveCols; x++) {
        const idx = (rowPixelOffset + x) * 4;
        let rAdj = clamp(Math.round(contrastFactor * (pixels[idx] - 128) + 128 + brightness), 0, 255);
        let gAdj = clamp(Math.round(contrastFactor * (pixels[idx + 1] - 128) + 128 + brightness), 0, 255);
        let bAdj = clamp(Math.round(contrastFactor * (pixels[idx + 2] - 128) + 128 + brightness), 0, 255);

        // Selective shadow recovery lifts shaded faces without blowing out bright backgrounds
        if (shadowStrength > 0) {
          const baseLum = (0.299 * rAdj + 0.587 * gAdj + 0.114 * bAdj) / 255;
          const inv = 1 - baseLum;
          const gain = 1 + shadowStrength * 1.25 * inv * inv;
          rAdj = clamp(Math.round(rAdj * gain), 0, 255);
          gAdj = clamp(Math.round(gAdj * gain), 0, 255);
          bAdj = clamp(Math.round(bAdj * gain), 0, 255);
        }

        const rOut = colorLiftLUT[rAdj];
        const gOut = colorLiftLUT[gAdj];
        const bOut = colorLiftLUT[bAdj];

        const cIdx = (rowPixelOffset + x) * 3;
        colorGrid[cIdx] = rOut;
        colorGrid[cIdx + 1] = gOut;
        colorGrid[cIdx + 2] = bOut;

        // Perceptual luminance (Rec. 601)
        const rawLum = (0.299 * rAdj + 0.587 * gAdj + 0.114 * bAdj) / 255;
        let mapped = effectiveInvert ? 1 - rawLum : rawLum;

        // Keep shaded face details visible in Full Color mode on dark canvases
        if (isColorMode && !theme.isLight && rawLum > 0.05) {
          mapped = 0.18 + mapped * 0.82;
        }

        const charIdx = clamp(Math.round(mapped * rampLastIdx), 0, rampLastIdx);
        lineChars += ramp[charIdx];
      }

      plainLines[y] = lineChars;
    }

    return {
      columns: effectiveCols,
      rows,
      plainLines,
      colorGrid,
    };
  }

  function generateAsciiData(img, settings) {
    const { effectiveCols, rows } = computeGridDimensions(img.naturalWidth, img.naturalHeight, settings.columns);

    const theme = BG_THEMES[settings.bgKey] || BG_THEMES.obsidian;
    let pixels;
    const cache = state.pixelCache;
    if (
      cache &&
      cache.image === img &&
      cache.cols === effectiveCols &&
      cache.rows === rows &&
      cache.bgKey === settings.bgKey
    ) {
      pixels = cache.pixels;
    } else {
      const rawPixels = downsampleImageToCanvas(img, effectiveCols, rows, theme.bg);
      pixels = applyClarityPass(rawPixels, effectiveCols, rows, 0.42);
      state.pixelCache = { image: img, cols: effectiveCols, rows, bgKey: settings.bgKey, pixels };
    }

    return convertPixelsToAscii(pixels, effectiveCols, rows, settings);
  }

  /* ========================================================================
     Live Video-to-ASCII Canvas Renderer & WebM Recording
     ======================================================================== */

  function renderAsciiToVideoCanvas(asciiData) {
    const canvas = dom.asciiVideoCanvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { columns, rows, plainLines, colorGrid } = asciiData;
    const theme = BG_THEMES[state.settings.bgKey] || BG_THEMES.obsidian;
    const isColor = state.settings.mode === 'color';

    const fontSize = 11;
    const fontFamily = '"Cascadia Code", "JetBrains Mono", Consolas, "Courier New", monospace';
    ctx.font = `700 ${fontSize}px ${fontFamily}`;
    const charWidth = ctx.measureText('M').width || fontSize * 0.6;
    const lineHeight = charWidth / CHAR_ASPECT_RATIO;

    const pad = 16;
    const targetW = Math.ceil(columns * charWidth + pad * 2);
    const targetH = Math.ceil(rows * lineHeight + pad * 2);

    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    ctx.fillStyle = theme.bg;
    ctx.fillRect(0, 0, targetW, targetH);

    ctx.font = `700 ${fontSize}px ${fontFamily}`;
    ctx.textBaseline = 'top';

    if (!isColor) {
      ctx.fillStyle = theme.monoFg;
      for (let y = 0; y < rows; y++) {
        ctx.fillText(plainLines[y], pad, pad + y * lineHeight);
      }
      return;
    }

    let lastFill = '';
    for (let y = 0; y < rows; y++) {
      const line = plainLines[y];
      const drawY = pad + y * lineHeight;
      const rowOffset = y * columns;

      for (let x = 0; x < columns; x++) {
        const ch = line[x];
        if (ch === ' ') continue;
        const cIdx = (rowOffset + x) * 3;
        const fill = `rgb(${colorGrid[cIdx]},${colorGrid[cIdx + 1]},${colorGrid[cIdx + 2]})`;
        if (fill !== lastFill) {
          ctx.fillStyle = fill;
          lastFill = fill;
        }
        ctx.fillText(ch, pad + x * charWidth, drawY);
      }
    }
  }

  function renderVideoFrame(force = false) {
    if (state.mediaType !== 'video') return;
    const video = dom.sourceVideo;
    if (!video.videoWidth || !video.videoHeight) return;
    if (!force && (video.paused || video.ended)) return;

    const { effectiveCols, rows } = computeGridDimensions(
      video.videoWidth,
      video.videoHeight,
      state.settings.columns
    );

    sampleCanvas.width = effectiveCols;
    sampleCanvas.height = rows;
    sampleCtx.imageSmoothingEnabled = true;
    sampleCtx.imageSmoothingQuality = 'medium';
    sampleCtx.drawImage(video, 0, 0, effectiveCols, rows);

    const pixels = sampleCtx.getImageData(0, 0, effectiveCols, rows).data;
    state.ascii = convertPixelsToAscii(pixels, effectiveCols, rows, state.settings);
    renderAsciiToVideoCanvas(state.ascii);
    updateTerminalMeta();

    if (!state.isSeeking && Number.isFinite(video.duration) && video.duration > 0) {
      dom.videoTimeCurrent.textContent = formatDuration(video.currentTime);
      dom.videoSeekSlider.value = String((video.currentTime / video.duration) * 100);
    }
  }

  function startVideoLoop() {
    if (state.videoRafId !== null) cancelAnimationFrame(state.videoRafId);

    function tick(ts) {
      if (state.mediaType !== 'video') {
        state.videoRafId = null;
        return;
      }

      if (ts - state.lastVideoFrameTs >= VIDEO_FRAME_INTERVAL_MS) {
        state.lastVideoFrameTs = ts;
        renderVideoFrame(false);
      }

      state.videoRafId = requestAnimationFrame(tick);
    }

    state.videoRafId = requestAnimationFrame(tick);
  }

  function toggleVideoRecording() {
    if (state.mediaType !== 'video') return;

    if (state.isRecording) {
      stopVideoRecording();
      return;
    }

    if (typeof MediaRecorder === 'undefined' || typeof dom.asciiVideoCanvas.captureStream !== 'function') {
      showToast('Video recording is not supported in this browser. Try Download Frame PNG instead.', true);
      return;
    }

    const mimeCandidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    const supportedMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';

    try {
      const stream = dom.asciiVideoCanvas.captureStream(24);
      const recorder = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream);

      state.recordedChunks = [];
      state.mediaRecorder = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) state.recordedChunks.push(e.data);
      };

      recorder.onstop = () => {
        const blob = new Blob(state.recordedChunks, { type: supportedMime || 'video/webm' });
        state.recordedChunks = [];
        if (blob.size > 0) {
          const modeSuffix = state.settings.mode === 'color' ? 'color' : 'mono';
          triggerBlobDownload(blob, `${getExportBasename()}-ascii-${modeSuffix}.webm`);
          showToast('ASCII video downloaded (.webm).');
        }
      };

      if (dom.sourceVideo.paused) {
        dom.sourceVideo.play().catch(() => {});
        dom.videoPlayLabel.textContent = 'Pause';
      }

      recorder.start();
      state.isRecording = true;
      dom.recordVideoBtn.classList.add('is-recording');
      dom.recordVideoLabel.textContent = 'Stop & Save Video';
      showToast('Recording ASCII video... Click again to stop & download.');
    } catch {
      showToast('Could not start video recording in this browser.', true);
    }
  }

  /* ========================================================================
     Safe DOM Rendering & Progressive Reveal Animation
     ======================================================================== */

  function updateAsciiFontSize(columns) {
    const containerWidth = Math.max(280, dom.terminalBody.clientWidth - 40);
    // Bold monospace char advance is ~0.6 of font-size
    const idealPx = containerWidth / (columns * 0.6);
    const clampedPx = clamp(Math.floor(idealPx * 10) / 10, 4.2, 10.5);
    dom.asciiOutput.style.setProperty('--ascii-font-size', `${clampedPx}px`);
  }

  function createColoredLineElement(asciiData, rowIndex) {
    const lineEl = document.createElement('span');
    lineEl.className = 'ascii-line';

    const lineText = asciiData.plainLines[rowIndex];
    const cols = asciiData.columns;
    const grid = asciiData.colorGrid;
    const rowOffset = rowIndex * cols;

    let runStart = 0;
    let curR = grid[rowOffset * 3] & 0xfc;
    let curG = grid[rowOffset * 3 + 1] & 0xfc;
    let curB = grid[rowOffset * 3 + 2] & 0xfc;

    for (let x = 1; x <= cols; x++) {
      let sameColor = false;
      let nextR = 0;
      let nextG = 0;
      let nextB = 0;

      if (x < cols) {
        const cIdx = (rowOffset + x) * 3;
        nextR = grid[cIdx] & 0xfc;
        nextG = grid[cIdx + 1] & 0xfc;
        nextB = grid[cIdx + 2] & 0xfc;
        sameColor = nextR === curR && nextG === curG && nextB === curB;
      }

      if (!sameColor) {
        const span = document.createElement('span');
        span.style.color = `rgb(${curR},${curG},${curB})`;
        span.textContent = lineText.slice(runStart, x);
        lineEl.appendChild(span);

        runStart = x;
        curR = nextR;
        curG = nextG;
        curB = nextB;
      }
    }

    return lineEl;
  }

  function createMonoLineElement(asciiData, rowIndex) {
    const lineEl = document.createElement('span');
    lineEl.className = 'ascii-line';
    lineEl.textContent = asciiData.plainLines[rowIndex];
    return lineEl;
  }

  function updateAnimationButtons() {
    dom.animStopBtn.hidden = !state.isAnimating;
    const labelSpan = dom.animPlayBtn.querySelector('span');
    if (labelSpan) {
      labelSpan.textContent = state.isAnimating ? 'Restart' : 'Replay';
    }
  }

  function cancelAnimation() {
    if (state.animFrameId !== null) {
      cancelAnimationFrame(state.animFrameId);
      state.animFrameId = null;
    }
    state.isAnimating = false;
    updateAnimationButtons();
  }

  function renderFullAscii() {
    cancelAnimation();
    if (!state.ascii) return;

    const asciiData = state.ascii;
    updateAsciiFontSize(asciiData.columns);

    if (state.settings.mode === 'mono') {
      dom.asciiOutput.textContent = asciiData.plainLines.join('\n');
      return;
    }

    const fragment = document.createDocumentFragment();
    for (let y = 0; y < asciiData.rows; y++) {
      fragment.appendChild(createColoredLineElement(asciiData, y));
    }
    dom.asciiOutput.replaceChildren(fragment);
  }

  function startRevealAnimation() {
    if (!state.ascii) return;

    // Respect user reduced-motion preference
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      renderFullAscii();
      return;
    }

    cancelAnimation();

    const asciiData = state.ascii;
    const isColor = state.settings.mode === 'color';
    updateAsciiFontSize(asciiData.columns);
    dom.asciiOutput.textContent = '';

    state.isAnimating = true;
    updateAnimationButtons();

    let currentRow = 0;
    const totalRows = asciiData.rows;
    // Target ~1.25 seconds reveal regardless of portrait height
    const rowsPerFrame = Math.max(1, Math.ceil(totalRows / 72));

    function step() {
      if (!state.isAnimating || state.ascii !== asciiData) return;

      const fragment = document.createDocumentFragment();
      const endRow = Math.min(totalRows, currentRow + rowsPerFrame);

      for (let y = currentRow; y < endRow; y++) {
        fragment.appendChild(
          isColor
            ? createColoredLineElement(asciiData, y)
            : createMonoLineElement(asciiData, y)
        );
      }

      dom.asciiOutput.appendChild(fragment);
      currentRow = endRow;

      if (currentRow < totalRows) {
        state.animFrameId = requestAnimationFrame(step);
      } else {
        state.animFrameId = null;
        state.isAnimating = false;
        updateAnimationButtons();
      }
    }

    state.animFrameId = requestAnimationFrame(step);
  }

  function updateTerminalMeta() {
    if (!state.ascii) return;
    const modeLabel = state.settings.mode === 'color' ? 'Full Color RGB' : 'Black & White';
    const safeName = state.fileName.replace(/\.[^.]+$/, '') || 'portrait';
    dom.terminalTitle.textContent = `${safeName}.ascii · ${modeLabel}`;
    dom.asciiStats.textContent = `${state.ascii.columns} × ${state.ascii.rows} characters`;
  }

  function regeneratePortrait({ animate = false } = {}) {
    if (state.mediaType === 'video') {
      renderVideoFrame(true);
      return;
    }

    if (!state.image) return;

    state.ascii = generateAsciiData(state.image, state.settings);
    updateTerminalMeta();

    if (animate) {
      startRevealAnimation();
    } else {
      renderFullAscii();
    }
  }

  const debouncedRegenerate = debounce(() => {
    regeneratePortrait({ animate: false });
  }, 45);

  /* ========================================================================
     Export Features (PNG, TXT, Copy)
     ======================================================================== */

  function getExportBasename() {
    const clean = (state.fileName || 'portrait')
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-z0-9_-]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase();
    return clean || 'ascii-portrait';
  }

  function triggerBlobDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function exportAsPng() {
    if (!state.ascii) return;

    const { columns, rows, plainLines, colorGrid } = state.ascii;
    const theme = BG_THEMES[state.settings.bgKey] || BG_THEMES.obsidian;
    const isColor = state.settings.mode === 'color';
    const noteText = dom.personalNoteInput.value.trim();

    const exportCanvas = document.createElement('canvas');
    const ctx = exportCanvas.getContext('2d');
    if (!ctx) {
      showToast('Canvas 2D context is unavailable in this browser.', true);
      return;
    }

    const baseFontSize = 16;
    const fontFamily = '"Cascadia Code", "JetBrains Mono", Consolas, "Courier New", monospace';
    ctx.font = `700 ${baseFontSize}px ${fontFamily}`;
    const charWidth = ctx.measureText('M').width;
    const lineHeight = charWidth / CHAR_ASPECT_RATIO;

    const paddingX = 48;
    const paddingTop = 48;
    const noteAreaHeight = noteText ? 56 : 0;
    const paddingBottom = 48 + noteAreaHeight;

    const logicalWidth = Math.ceil(columns * charWidth + paddingX * 2);
    const logicalHeight = Math.ceil(rows * lineHeight + paddingTop + paddingBottom);

    // Use 2x high-DPI scale while keeping canvas dimensions safe across mobile/desktop browsers
    const maxDim = 4096;
    const scale = Math.min(2, maxDim / Math.max(logicalWidth, logicalHeight));

    exportCanvas.width = Math.round(logicalWidth * scale);
    exportCanvas.height = Math.round(logicalHeight * scale);

    ctx.scale(scale, scale);

    // Clean background
    ctx.fillStyle = theme.bg;
    ctx.fillRect(0, 0, logicalWidth, logicalHeight);

    // Render ASCII lines
    ctx.font = `700 ${baseFontSize}px ${fontFamily}`;
    ctx.textBaseline = 'top';

    if (!isColor) {
      ctx.fillStyle = theme.monoFg;
      for (let y = 0; y < rows; y++) {
        ctx.fillText(plainLines[y], paddingX, paddingTop + y * lineHeight);
      }
    } else {
      let lastFill = '';
      for (let y = 0; y < rows; y++) {
        const line = plainLines[y];
        const drawY = paddingTop + y * lineHeight;
        const rowOffset = y * columns;

        for (let x = 0; x < columns; x++) {
          const ch = line[x];
          if (ch === ' ') continue;
          const cIdx = (rowOffset + x) * 3;
          const fill = `rgb(${colorGrid[cIdx]},${colorGrid[cIdx + 1]},${colorGrid[cIdx + 2]})`;
          if (fill !== lastFill) {
            ctx.fillStyle = fill;
            lastFill = fill;
          }
          ctx.fillText(ch, paddingX + x * charWidth, drawY);
        }
      }
    }

    // Optional personal keepsake note
    if (noteText) {
      ctx.font = 'italic 16px Georgia, "Times New Roman", serif';
      ctx.fillStyle = theme.noteFg;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(noteText, logicalWidth / 2, logicalHeight - 36, logicalWidth - paddingX * 2);
    }

    const modeSuffix = isColor ? 'color' : 'mono';
    const filename = `${getExportBasename()}-ascii-${modeSuffix}.png`;

    exportCanvas.toBlob((blob) => {
      if (!blob) {
        showToast('Could not generate PNG image.', true);
        return;
      }
      triggerBlobDownload(blob, filename);
      showToast('High-resolution PNG downloaded.');
    }, 'image/png');
  }

  function exportAsTxt() {
    if (!state.ascii) return;
    const plainText = state.ascii.plainLines.join('\n');
    const blob = new Blob([plainText], { type: 'text/plain;charset=utf-8' });
    triggerBlobDownload(blob, `${getExportBasename()}-ascii.txt`);
    showToast('Plain text ASCII file downloaded.');
  }

  async function copyAsciiToClipboard() {
    if (!state.ascii) return;
    const plainText = state.ascii.plainLines.join('\n');

    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(plainText);
        showToast('ASCII art copied to clipboard.');
        return;
      }
      // Fallback for non-HTTPS local file opens
      const helper = document.createElement('textarea');
      helper.value = plainText;
      helper.setAttribute('readonly', '');
      helper.style.position = 'fixed';
      helper.style.opacity = '0';
      document.body.appendChild(helper);
      helper.select();
      const copied = document.execCommand('copy');
      helper.remove();

      if (copied) {
        showToast('ASCII art copied to clipboard.');
      } else {
        throw new Error('Clipboard copy command was rejected.');
      }
    } catch {
      showToast('Clipboard access was blocked by your browser. Try Download TXT instead.', true);
    }
  }

  /* ========================================================================
     Controls Synchronization
     ======================================================================== */

  function syncControlsToState() {
    const s = state.settings;

    dom.modeButtons.forEach((btn) => {
      const active = btn.dataset.mode === s.mode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    dom.resolutionSlider.value = String(s.columns);
    dom.resolutionValue.textContent = `${s.columns} cols`;

    dom.charsetSelect.value = s.charsetKey;
    dom.customCharsetWrap.hidden = s.charsetKey !== 'custom';
    dom.customCharsetInput.value = s.customCharset;

    dom.brightnessSlider.value = String(s.brightness);
    dom.brightnessValue.textContent = formatSigned(s.brightness);

    dom.contrastSlider.value = String(s.contrast);
    dom.contrastValue.textContent = formatSigned(s.contrast);

    dom.shadowSlider.value = String(s.shadowBoost);
    dom.shadowValue.textContent = `${s.shadowBoost}%`;

    dom.invertToggle.checked = s.invert;

    dom.bgSwatches.forEach((swatch) => {
      const active = swatch.dataset.bg === s.bgKey;
      swatch.classList.toggle('is-active', active);
      swatch.setAttribute('aria-pressed', String(active));
    });

    dom.terminalFrame.dataset.bg = s.bgKey;
  }

  function resetAllSettings() {
    state.settings = createDefaultSettings();
    syncControlsToState();
    regeneratePortrait({ animate: false });
    showToast('Studio settings reset to defaults.');
  }

  /* ========================================================================
     Event Listeners
     ======================================================================== */

  function bindEvents() {
    // Hero smooth scroll
    dom.heroCta.addEventListener('click', () => {
      dom.studioSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    // Photo / Video studio mode tabs
    dom.mediaTabs.forEach((btn) => {
      btn.addEventListener('click', () => {
        setStudioTab(btn.dataset.mediaTab);
      });
    });

    // Error banner dismiss
    dom.errorDismiss.addEventListener('click', clearError);

    // Upload click & keyboard support (guard against bubbled clicks from child fileInput)
    dom.uploadZone.addEventListener('click', (e) => {
      if (e.target === dom.fileInput) return;
      if (dom.uploadZone.getAttribute('aria-busy') === 'true') return;
      dom.fileInput.click();
    });
    dom.uploadZone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        dom.fileInput.click();
      }
    });

    dom.fileInput.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) handleFileUpload(file);
      dom.fileInput.value = '';
    });

    // Drag & drop support (depth counter prevents child-element dragleave flicker)
    let dragDepth = 0;

    dom.uploadZone.addEventListener('dragenter', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepth++;
      dom.uploadZone.classList.add('is-dragover');
    });

    dom.uploadZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    dom.uploadZone.addEventListener('dragleave', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) {
        dom.uploadZone.classList.remove('is-dragover');
      }
    });

    dom.uploadZone.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepth = 0;
      dom.uploadZone.classList.remove('is-dragover');
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) handleFileUpload(file);
    });

    // Replace & Remove image
    dom.replaceBtn.addEventListener('click', () => dom.fileInput.click());
    dom.removeBtn.addEventListener('click', removeCurrentImage);

    // Color / Monochrome mode
    dom.modeButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.mode;
        if (nextMode === state.settings.mode) return;
        state.settings.mode = nextMode;
        syncControlsToState();
        regeneratePortrait({ animate: false });
      });
    });

    // Detail slider
    dom.resolutionSlider.addEventListener('input', (e) => {
      state.settings.columns = Number(e.target.value);
      dom.resolutionValue.textContent = `${state.settings.columns} cols`;
      debouncedRegenerate();
    });

    // Character set selector & custom ramp
    dom.charsetSelect.addEventListener('change', (e) => {
      state.settings.charsetKey = e.target.value;
      dom.customCharsetWrap.hidden = state.settings.charsetKey !== 'custom';
      regeneratePortrait({ animate: false });
    });

    dom.customCharsetInput.addEventListener('input', (e) => {
      state.settings.customCharset = e.target.value;
      debouncedRegenerate();
    });

    // Brightness slider
    dom.brightnessSlider.addEventListener('input', (e) => {
      state.settings.brightness = Number(e.target.value);
      dom.brightnessValue.textContent = formatSigned(state.settings.brightness);
      debouncedRegenerate();
    });

    // Contrast slider
    dom.contrastSlider.addEventListener('input', (e) => {
      state.settings.contrast = Number(e.target.value);
      dom.contrastValue.textContent = formatSigned(state.settings.contrast);
      debouncedRegenerate();
    });

    // Shadow boost slider (backlit face recovery)
    dom.shadowSlider.addEventListener('input', (e) => {
      state.settings.shadowBoost = Number(e.target.value);
      dom.shadowValue.textContent = `${state.settings.shadowBoost}%`;
      debouncedRegenerate();
    });

    // Invert tone toggle
    dom.invertToggle.addEventListener('change', (e) => {
      state.settings.invert = e.target.checked;
      regeneratePortrait({ animate: false });
    });

    // Background preview swatches
    dom.bgSwatches.forEach((swatch) => {
      swatch.addEventListener('click', () => {
        const bgKey = swatch.dataset.bg;
        if (bgKey === state.settings.bgKey) return;
        state.settings.bgKey = bgKey;
        syncControlsToState();
        regeneratePortrait({ animate: false });
      });
    });

    // Reset all settings
    dom.resetSettingsBtn.addEventListener('click', resetAllSettings);

    // Reveal animation controls (photo mode)
    dom.animPlayBtn.addEventListener('click', startRevealAnimation);
    dom.animStopBtn.addEventListener('click', renderFullAscii);

    // Video playback & scrubber controls (video mode)
    dom.videoPlayBtn.addEventListener('click', () => {
      if (state.mediaType !== 'video') return;
      if (dom.sourceVideo.paused) {
        dom.sourceVideo.play().catch(() => {});
        dom.videoPlayLabel.textContent = 'Pause';
      } else {
        dom.sourceVideo.pause();
        dom.videoPlayLabel.textContent = 'Play';
      }
    });

    dom.videoMuteBtn.addEventListener('click', () => {
      if (state.mediaType !== 'video') return;
      dom.sourceVideo.muted = !dom.sourceVideo.muted;
      dom.videoMuteLabel.textContent = dom.sourceVideo.muted ? 'Unmute' : 'Mute';
    });

    dom.videoSeekSlider.addEventListener('input', (e) => {
      if (state.mediaType !== 'video') return;
      const duration = dom.sourceVideo.duration;
      if (!Number.isFinite(duration) || duration <= 0) return;
      state.isSeeking = true;
      const nextTime = (Number(e.target.value) / 100) * duration;
      dom.sourceVideo.currentTime = nextTime;
      dom.videoTimeCurrent.textContent = formatDuration(nextTime);
      renderVideoFrame(true);
    });

    dom.videoSeekSlider.addEventListener('change', () => {
      state.isSeeking = false;
    });

    // Export actions
    dom.recordVideoBtn.addEventListener('click', toggleVideoRecording);
    dom.downloadPngBtn.addEventListener('click', exportAsPng);
    dom.downloadTxtBtn.addEventListener('click', exportAsTxt);
    dom.copyAsciiBtn.addEventListener('click', copyAsciiToClipboard);

    // Quote suggestion pills
    dom.quotePills.forEach((pill) => {
      pill.addEventListener('click', () => {
        dom.personalNoteInput.value = pill.dataset.quote || '';
        dom.personalNoteInput.focus();
      });
    });

    // Responsive font size adjustment on viewport resize
    const handleResize = debounce(() => {
      if (state.ascii) {
        updateAsciiFontSize(state.ascii.columns);
      }
    }, 120);
    window.addEventListener('resize', handleResize);

    // Clean up object URLs & active video on page unload
    window.addEventListener('beforeunload', () => {
      releaseVideoElement();
      revokeCurrentObjectUrl();
    });
  }

  /* ========================================================================
     Initialization
     ======================================================================== */

  syncControlsToState();
  setStudioTab('image');
  bindEvents();
})();
