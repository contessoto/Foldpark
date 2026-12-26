// Adaptive performance & quality tier management for Foldpark Ultra.
// Automatically selects 'ultra' on capable desktop GPUs and 'balanced' on mobile,
// while smoothly scaling down under sustained GPU load unless locked manually.

export const QUALITY_ORDER = ['performance', 'balanced', 'high', 'ultra'];

export const QUALITY_PRESETS = {
  ultra: {
    id: 'ultra',
    label: 'Ultra',
    maxPixelRatio: 2.0,
    msaaSamples: 4,
    postBloom: true,
    bloomStrength: 0.10,
    bloomRadius: 0.25,
    bloomThreshold: 1.65,
    shadows: true,
    shadowMapSize: 2048,
    envMapResolution: 256,
    proteinRadialSegs: 18,
    chromRadialSegs: 14,
    detailTieBudget: 300,
    organelleScale: 1.0,
    filamentCount: 16,
    particleScale: 1.0,
    contactShadows: true
  },
  high: {
    id: 'high',
    label: 'High',
    maxPixelRatio: 1.85,
    msaaSamples: 4,
    postBloom: true,
    bloomStrength: 0.08,
    bloomRadius: 0.22,
    bloomThreshold: 1.70,
    shadows: true,
    shadowMapSize: 1024,
    envMapResolution: 256,
    proteinRadialSegs: 16,
    chromRadialSegs: 12,
    detailTieBudget: 210,
    organelleScale: 0.78,
    filamentCount: 12,
    particleScale: 0.75,
    contactShadows: true
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    maxPixelRatio: 1.65,
    msaaSamples: 0,
    postBloom: false,
    bloomStrength: 0,
    bloomRadius: 0,
    bloomThreshold: 1.2,
    shadows: false,
    shadowMapSize: 0,
    envMapResolution: 128,
    proteinRadialSegs: 14,
    chromRadialSegs: 10,
    detailTieBudget: 130,
    organelleScale: 0.55,
    filamentCount: 8,
    particleScale: 0.5,
    contactShadows: true
  },
  performance: {
    id: 'performance',
    label: 'Performance',
    maxPixelRatio: 1.25,
    msaaSamples: 0,
    postBloom: false,
    bloomStrength: 0,
    bloomRadius: 0,
    bloomThreshold: 1.2,
    shadows: false,
    shadowMapSize: 0,
    envMapResolution: 128,
    proteinRadialSegs: 10,
    chromRadialSegs: 8,
    detailTieBudget: 76,
    organelleScale: 0.32,
    filamentCount: 5,
    particleScale: 0.28,
    contactShadows: true
  }
};

// The featured ride adapts on phones. Explicit graphics choices remain available.
export function resolveLinkedQuality(value, { coarsePointer, mobile } = {}) {
  if (value !== 'desktop-ultra') return value;
  return coarsePointer || mobile ? 'auto' : 'ultra';
}

export function detectInitialTier({
  coarsePointer = false,
  smallViewport = false,
  deviceMemory = 8,
  hardwareConcurrency = 8,
  softwareRenderer = false
} = {}) {
  if (softwareRenderer) return 'performance';
  if (coarsePointer || smallViewport) {
    return (deviceMemory && deviceMemory <= 3) || (hardwareConcurrency && hardwareConcurrency <= 3)
      ? 'performance'
      : 'balanced';
  }
  if ((deviceMemory && deviceMemory < 4) || (hardwareConcurrency && hardwareConcurrency < 4)) {
    return 'balanced';
  }
  return 'ultra';
}

export function createQualityController({
  initialMode = 'auto',
  envInfo = {},
  reducedMotion = false,
  onChange = null
} = {}) {
  let mode = initialMode === 'auto' || QUALITY_PRESETS[initialMode] ? initialMode : 'auto';
  const ceilingTier = detectInitialTier(envInfo);
  let activeTier = mode === 'auto' ? ceilingTier : mode;
  let reduced = Boolean(reducedMotion);

  // Rolling window adaptive FPS monitor (only runs in 'auto' mode during active continuous rendering)
  let accumDt = 0;
  let accumFrames = 0;
  let cooldownSec = 0;
  let slowStreaks = 0;
  let fastStreaks = 0;

  function notify() {
    onChange?.(getState());
  }

  function getState() {
    return {
      mode,
      tier: activeTier,
      preset: QUALITY_PRESETS[activeTier],
      reducedMotion: reduced
    };
  }

  function setMode(nextMode) {
    const valid = nextMode === 'auto' || QUALITY_PRESETS[nextMode] ? nextMode : 'auto';
    const nextTier = valid === 'auto' ? ceilingTier : valid;
    const changed = valid !== mode || nextTier !== activeTier;
    mode = valid;
    activeTier = nextTier;
    accumDt = 0;
    accumFrames = 0;
    slowStreaks = 0;
    fastStreaks = 0;
    cooldownSec = 2.0;
    if (changed) notify();
    return getState();
  }

  function setReducedMotion(value) {
    const next = Boolean(value);
    if (next === reduced) return;
    reduced = next;
    notify();
  }

  function recordFrame(dtSeconds, isContinuousMotion) {
    if (mode !== 'auto' || !isContinuousMotion || !(dtSeconds > 0 && dtSeconds < 0.25)) {
      accumDt = 0;
      accumFrames = 0;
      return false;
    }
    if (cooldownSec > 0) {
      cooldownSec = Math.max(0, cooldownSec - dtSeconds);
      return false;
    }

    accumDt += dtSeconds;
    accumFrames++;
    if (accumDt < 1.25 || accumFrames < 20) return false;

    const avgFps = accumFrames / accumDt;
    accumDt = 0;
    accumFrames = 0;

    const idx = QUALITY_ORDER.indexOf(activeTier);
    const maxIdx = QUALITY_ORDER.indexOf(ceilingTier);

    if (avgFps < 40 && idx > 0) {
      slowStreaks++;
      fastStreaks = 0;
      if (slowStreaks >= 2) {
        activeTier = QUALITY_ORDER[idx - 1];
        slowStreaks = 0;
        cooldownSec = 4.0;
        notify();
        return true;
      }
    } else if (avgFps > 57 && idx < maxIdx) {
      fastStreaks++;
      slowStreaks = 0;
      if (fastStreaks >= 4) {
        activeTier = QUALITY_ORDER[idx + 1];
        fastStreaks = 0;
        cooldownSec = 5.0;
        notify();
        return true;
      }
    } else {
      slowStreaks = 0;
      fastStreaks = 0;
    }
    return false;
  }

  return {
    get mode() { return mode; },
    get tier() { return activeTier; },
    get preset() { return QUALITY_PRESETS[activeTier]; },
    get reducedMotion() { return reduced; },
    getState,
    setMode,
    setReducedMotion,
    recordFrame
  };
}

export function probeBrowserCapabilities(renderer = null) {
  if (typeof window === 'undefined') return {};
  const coarsePointer = window.matchMedia?.('(hover: none) and (pointer: coarse)')?.matches ?? false;
  const smallViewport = Math.min(window.innerWidth || 1440, window.innerHeight || 900) < 620;
  const deviceMemory = navigator.deviceMemory || 8;
  const hardwareConcurrency = navigator.hardwareConcurrency || 8;
  let softwareRenderer = false;
  if (renderer) {
    try {
      const gl = renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const unmasked = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
      softwareRenderer = /swiftshader|llvmpipe|software/i.test(unmasked);
    } catch {
      softwareRenderer = false;
    }
  }
  return { coarsePointer, smallViewport, deviceMemory, hardwareConcurrency, softwareRenderer };
}
