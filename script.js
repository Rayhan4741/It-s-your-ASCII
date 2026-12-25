(() => {
  'use strict';

  /* ========================================================================
     Constants & Configuration
     ======================================================================== */

  const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
  const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
  const ALLOWED_EXT_REGEX = /\.(jpe?g|png|webp)$/i;

  // Monospace character width-to-height ratio (calibrated for bold line-height: 0.96)
  const CHAR_ASPECT_RATIO = 0.6;
  const MAX_OUTPUT_ROWS = 360;

  const CHAR_SETS = {
    standard: ' .,:;i1tfLCG08@',
    dense: " .'`^\",:;Il!i><~+_-?][}{1)(|/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$",
    minimal: ' .:-=+*#%@',
    blocks: ' ░▒▓█',
  };

  const BG_THEMES = {
    obsidian: { bg: '#07070b', monoFg: '#e9e4f5', noteFg: '#9b95ad', isLight: false },
    charcoal: { bg: '#14141d', monoFg: '#f0ecf8', noteFg: '#a8a2b8', isLight: false },
    midnight: { bg: '#140e1d', monoFg: '#efe6fa', noteFg: '#b8a8cf', isLight: false },
    paper:    { bg: '#f4efe6', monoFg: '#1d1a24', noteFg: '#635c70', isLight: true },
  };

  function getDefaultColumns() {
    return window.innerWidth <= 700 ? 104 : 160;
  }

  function createDefaultSettings() {
    return {
      mode: 'color', // 'color' | 'mono'
      columns: getDefaultColumns(),
      charsetKey: 'standard',
      customCharset: CHAR_SETS.standard,
      brightness: 6,
      contrast: 14,
      invert: false,
      bgKey: 'obsidian',
    };
  }

  /* ========================================================================
     Application State
     ======================================================================== */

  const state = {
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
    fileInput: document.getElementById('file-input'),
    uploadLoading: document.getElementById('upload-loading'),

    workspace: document.getElementById('workspace'),
    sourcePreview: document.getElementById('source-preview'),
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
    invertToggle: document.getElementById('invert-toggle'),
    bgSwatches: document.querySelectorAll('.swatch[data-bg]'),

    terminalFrame: document.getElementById('terminal-frame'),
    terminalTitle: document.getElementById('terminal-title'),
    terminalBody: document.getElementById('terminal-body'),
    asciiOutput: document.getElementById('ascii-output'),
    asciiStats: document.getElementById('ascii-stats'),
    animPlayBtn: document.getElementById('anim-play-btn'),
    animStopBtn: document.getElementById('anim-stop-btn'),

    downloadPngBtn: document.getElementById('download-png-btn'),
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
     Image Upload & Validation
     ======================================================================== */

  function validateFile(file) {
    if (!file) {
      return 'No file was selected. Please choose a JPG, PNG, or WEBP image.';
    }

    const mimeValid = file.type && ALLOWED_MIME_TYPES.has(file.type.toLowerCase());
    const extValid = file.name && ALLOWED_EXT_REGEX.test(file.name);
    if (!mimeValid && !extValid) {
      return 'Unsupported file type. Please upload a JPG, JPEG, PNG, or WEBP photograph.';
    }

    if (file.size === 0) {
      return 'This file appears to be empty. Please choose another photograph.';
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      return `File is too large (${formatFileSize(file.size)}). Maximum allowed size is 10 MB.`;
    }

    return null;
  }

  function setLoadingState(isLoading) {
    dom.uploadLoading.hidden = !isLoading;
    dom.uploadZone.setAttribute('aria-busy', String(isLoading));
  }

  function handleFileUpload(file) {
    clearError();
    const validationError = validateFile(file);
    if (validationError) {
      showError(validationError);
      showToast(validationError, true);
      return;
    }

    setLoadingState(true);
    const token = ++state.uploadToken;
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
      revokeCurrentObjectUrl();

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

  function removeCurrentImage() {
    state.uploadToken++;
    cancelAnimation();
    revokeCurrentObjectUrl();

    state.image = null;
    state.pixelCache = null;
    state.ascii = null;
    state.fileName = '';
    state.fileSize = 0;

    dom.sourcePreview.removeAttribute('src');
    dom.imageMeta.textContent = '';
    dom.asciiOutput.textContent = '';
    dom.asciiStats.textContent = '0 × 0 characters';
    dom.workspace.hidden = true;
    dom.uploadZone.hidden = false;
    clearError();
    showToast('Photograph removed.');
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

  function generateAsciiData(img, settings) {
    const columns = clamp(Math.round(settings.columns), 60, 240);
    const naturalRatio = img.naturalHeight / img.naturalWidth;
    let rows = Math.max(12, Math.round(columns * naturalRatio * CHAR_ASPECT_RATIO));
    let effectiveCols = columns;

    // Prevent extreme vertical images from creating excessive DOM rows
    if (rows > MAX_OUTPUT_ROWS) {
      const scaleDown = MAX_OUTPUT_ROWS / rows;
      rows = MAX_OUTPUT_ROWS;
      effectiveCols = Math.max(24, Math.round(columns * scaleDown));
    }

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

    const ramp = getActiveCharset();
    const rampLastIdx = ramp.length - 1;
    const effectiveInvert = theme.isLight ? !settings.invert : settings.invert;
    const isColorMode = settings.mode === 'color';

    const brightness = settings.brightness;
    const contrast = settings.contrast;
    const contrastFactor = (259 * (contrast + 255)) / (255 * (259 - contrast));

    const plainLines = new Array(rows);
    const colorGrid = new Uint8ClampedArray(effectiveCols * rows * 3);

    // Precompute gamma lift lookup table to compensate for dark gaps between ASCII glyphs in Color mode
    const colorLiftLUT = new Uint8ClampedArray(256);
    for (let i = 0; i < 256; i++) {
      colorLiftLUT[i] = theme.isLight
        ? i
        : clamp(Math.round(Math.pow(i / 255, 0.72) * 255), 0, 255);
    }

    for (let y = 0; y < rows; y++) {
      let lineChars = '';
      const rowPixelOffset = y * effectiveCols;

      for (let x = 0; x < effectiveCols; x++) {
        const idx = (rowPixelOffset + x) * 4;
        const rAdj = clamp(Math.round(contrastFactor * (pixels[idx] - 128) + 128 + brightness), 0, 255);
        const gAdj = clamp(Math.round(contrastFactor * (pixels[idx + 1] - 128) + 128 + brightness), 0, 255);
        const bAdj = clamp(Math.round(contrastFactor * (pixels[idx + 2] - 128) + 128 + brightness), 0, 255);

        // Compensate ink brightness in Full Color mode on dark canvases so faces stay vivid and never double-darken
        const rOut = colorLiftLUT[rAdj];
        const gOut = colorLiftLUT[gAdj];
        const bOut = colorLiftLUT[bAdj];

        const cIdx = (rowPixelOffset + x) * 3;
        colorGrid[cIdx] = rOut;
        colorGrid[cIdx + 1] = gOut;
        colorGrid[cIdx + 2] = bOut;

        // Perceptual luminance (Rec. 601) with gentle shadow lift so backlit faces retain clear detail
        const rawLum = (0.299 * rAdj + 0.587 * gAdj + 0.114 * bAdj) / 255;
        const liftedLum = Math.pow(rawLum, 0.82);

        let mapped = effectiveInvert ? 1 - liftedLum : liftedLum;

        // In Full Color mode on dark backgrounds, lift the minimum glyph density for non-black pixels
        // so shaded facial features use recognizable characters instead of vanishing into empty space
        if (isColorMode && !theme.isLight && rawLum > 0.04) {
          mapped = 0.22 + mapped * 0.78;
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

    const baseFontSize = 14;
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

    // Reveal animation controls
    dom.animPlayBtn.addEventListener('click', startRevealAnimation);
    dom.animStopBtn.addEventListener('click', renderFullAscii);

    // Export actions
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

    // Clean up object URLs on page unload
    window.addEventListener('beforeunload', revokeCurrentObjectUrl);
  }

  /* ========================================================================
     Initialization
     ======================================================================== */

  syncControlsToState();
  bindEvents();
})();
