import { overviewDepth, overviewSteel, shadeChromatin } from './overviewMaterials.js';
import { regionKey, registerKey } from './structureKey.js';
import {
  CARTS,
  createCartMesh,
  animateCartDynamics,
  createTrainCoupler,
  updateTrainCoupler
} from './rideVehicles.js';
import { orbitDistance } from './stationMotion.js';
import * as THREE from 'three';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { buildSeatFrames, sampleSeatFrame } from './rideCamera.js';
import { OrbitLocator } from './orbitLocator.js';
import { MotionLook } from './motionLook.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { WORLD_SCALE, sampleTrackAtU } from './coasterMath.js';
import { compartmentColor, genomicInterval } from './chromatinStyle.js';
import { getHydrophobicityNormalized } from './pdbParser.js';
import { installScenery } from './scenery.js';
import { createRenderBudget } from './renderBudget.js';
import { createQualityController, probeBrowserCapabilities } from './qualityManager.js';
import { generateThemePMREM, createPostPipeline } from './pbrEnvironment.js';
import {
  buildExtrudedRailGeometry,
  createPBRRailMaterial,
  createTrackTieSystem,
  buildSupportTowers
} from './trackArchitecture.js';

export const RAIL_HALF_GAUGE = 0.48; // meters from track centerline to left/right rail
export const SPINE_DEPTH = 0.42;     // meters below centerline for heavy lower spine tube

const DEFAULT_COCKPIT_PITCH = -0.11;

const SS_COLORS = {
  HELIX: new THREE.Color('#ff3d8b'), // α-helix: vibrant magenta-coral
  SHEET: new THREE.Color('#ffb703'), // β-sheet: golden amber
  LOOP:  new THREE.Color('#22d3ee'), // loop/coil: electric cyan
  DNA:   new THREE.Color('#a855f7'), // DNA/RNA: luminous violet
  LIFT:  new THREE.Color('#64748b')  // C->N lift hill: steel slate
};

const ELEMENT_COLORS = {
  FE: '#ff5722', CA: '#4ade80', MN: '#c084fc', ZN: '#94a3b8', MG: '#2dd4bf',
  O: '#ef4444', N: '#3b82f6', S: '#eab308', P: '#f97316', C: '#10b981'
};

const CHAIN_PALETTE = [
  '#38bdf8', '#f472b6', '#a78bfa', '#34d399', '#fbbf24', '#fb7185', '#60a5fa', '#c084fc'
];

// Thin straight sections first. An individual removal spans at most two neighboring
// rings per pass; sharp bends, bank changes, and compartment boundaries get priority.
function chromosomeRailRings(track) {
  const limit = 12_288;
  if (!track.chain.isChromosome || track.M <= limit) return null;
  let rings = Array.from({ length: track.M }, (_, i) => i);
  const midpoint = new THREE.Vector3();
  const classAt = i => track.sampleMeta[i].isLift ? 'return' : track.sampleMeta[i].residue.compartment;
  while (rings.length > limit) {
    const candidates = [];
    for (let k = 1; k < rings.length - 1; k += 2) {
      const a = rings[k - 1], i = rings[k], b = rings[k + 1];
      midpoint.lerpVectors(track.points[a], track.points[b], (i - a) / (b - a));
      const lateralError = midpoint.distanceToSquared(track.points[i]);
      const frameError = 2 - track.normals[a].dot(track.normals[b]) - track.tangents[a].dot(track.tangents[b]);
      const boundary = classAt(i) !== classAt(a) || classAt(i) !== classAt(b);
      candidates.push({ k, error: lateralError + frameError * 0.25 + (boundary ? 1e6 : 0) });
    }
    candidates.sort((a, b) => a.error - b.error);
    const remove = new Set(candidates.slice(0, rings.length - limit).map(c => c.k));
    rings = rings.filter((_, k) => !remove.has(k));
  }
  return rings;
}

function makeTextBannerSprite(titleText, subText, accentHex = '#22d3ee', maxAnisotropy = 4) {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 176;
  const ctx = canvas.getContext('2d');

  // Frosted dark architectural glass pill with subtle metallic inner bezel
  const grad = ctx.createLinearGradient(0, 0, 0, 176);
  grad.addColorStop(0, 'rgba(13, 20, 40, 0.92)');
  grad.addColorStop(1, 'rgba(7, 12, 26, 0.95)');
  ctx.fillStyle = grad;
  ctx.strokeStyle = accentHex;
  ctx.lineWidth = 4.5;
  ctx.beginPath();
  ctx.roundRect(10, 10, 620, 156, 28);
  ctx.fill();
  ctx.stroke();

  ctx.strokeStyle = 'rgba(226, 232, 240, 0.16)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(17, 17, 606, 142, 22);
  ctx.stroke();

  ctx.fillStyle = accentHex;
  ctx.font = '800 36px "Space Grotesk", system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(titleText, 320, 74, 576);

  ctx.fillStyle = '#e2e8f0';
  ctx.font = '600 25px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(subText, 320, 124, 576);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(3.4, 0.94, 1);
  return sprite;
}

export class CoasterWorld {
  constructor(container, theme = 'cellular', initialQuality = 'auto') {
    this.container = container;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.maxAnisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy?.() || 4);

    const reducedMedia = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    this.quality = createQualityController({
      initialMode: initialQuality,
      envInfo: probeBrowserCapabilities(this.renderer),
      reducedMotion: reducedMedia?.matches ?? false,
      onChange: () => this._applyQualitySettings(true)
    });
    reducedMedia?.addEventListener?.('change', e => {
      this.quality.setReducedMotion(e.matches);
    });

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.quality.preset.maxPixelRatio));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = Boolean(this.quality.preset.shadows);
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.xr.enabled = true;
    // The cart rig is already at eye level. A seated local space uses the initial head pose as its origin.
    this.renderer.xr.setReferenceSpaceType('local');
    this.xrTransitionPending = false;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.pmremEnv = null;
    this.postPipeline = null;
    this.ambientElapsed = 0;

    // Main camera + OrbitControls for Park Overview mode
    this.orbitCamera = new THREE.PerspectiveCamera(62, container.clientWidth / container.clientHeight, 0.1, 2500);
    this.orbitCamera.position.set(45, 38, 55);

    // Cockpit / Chase camera mounted or driven dynamically
    this.rideCamera = new THREE.PerspectiveCamera(76, container.clientWidth / container.clientHeight, 0.07, 2500);

    // Stereo VR left/right eye sub-cameras (for Cardboard / Split-Screen Stereo VR in any browser!)
    this.stereoCamL = new THREE.PerspectiveCamera(82, (container.clientWidth * 0.5) / container.clientHeight, 0.07, 2500);
    this.stereoCamR = new THREE.PerspectiveCamera(82, (container.clientWidth * 0.5) / container.clientHeight, 0.07, 2500);

    this.controls = new OrbitControls(this.orbitCamera, this.renderer.domElement);
    this.controls.enabled = false; // OrbitControls only handles input in the park view.
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.maxDistance = 600;
    this.controls.minDistance = 4;

    this.frames = createRenderBudget(this);
    this.controls.addEventListener('change', this.frames.invalidate);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.frames.invalidate);
    window.addEventListener('pageshow', this.frames.invalidate);
    document.addEventListener('visibilitychange', this.frames.invalidate);

    // Rider Cockpit Look-around state (mouse drag in 1st-person mode)
    this.targetRideZoom = 1;
    this.lookYaw = 0;
    this.lookPitch = DEFAULT_COCKPIT_PITCH;
    this.lookEuler = new THREE.Euler(0, 0, 0, 'YXZ');
    this.touchLook = new THREE.Quaternion();
    this.motionLook = new MotionLook();
    this._setupCockpitLookEvents();

    // Scene groups
    this.envGroup = new THREE.Group();
    this.trackGroup = new THREE.Group();
    this.chromosomeMap = new THREE.Group();
    this.cartLocator = new OrbitLocator(this.renderer.getPixelRatio());
    this.keyLightTarget = new THREE.Object3D();
    this.scene.add(this.chromosomeMap, this.cartLocator, this.keyLightTarget);
    this.molecularGroup = new THREE.Group();
    this.supportsGroup = new THREE.Group();
    this.landmarksGroup = new THREE.Group();
    this.fadingSigns = [];
    this.scene.add(this.envGroup, this.trackGroup, this.molecularGroup, this.supportsGroup, this.landmarksGroup);

    // 2-Car Coaster Train + Articulated Drawbar Coupler + WebXR Rider Rig
    this.leadCar = new THREE.Group();
    this.trailCar = new THREE.Group();
    this.leadBody = new THREE.Group();
    this.trailBody = new THREE.Group();
    this.leadCar.add(this.leadBody);
    this.trailCar.add(this.trailBody);
    this.trainCoupler = createTrainCoupler();
    this.setCart(new URLSearchParams(location.search).get('cart'));
    this.previewRails = new THREE.Group();
    this.scene.add(this.previewRails);
    this.scene.add(this.leadCar, this.trailCar, this.trainCoupler);

    // Headlight spotlight mounted ahead of the vehicle nose tip so it illuminates upcoming track without glaring on the hood
    this.headlight = new THREE.SpotLight('#fef9c3', 12, 68, Math.PI / 4.4, 0.55, 1.35);
    this.headlight.position.set(0, 0.36, -1.76);
    this.headlightTarget = new THREE.Object3D();
    this.headlightTarget.position.set(0, -0.35, -18);
    this.leadCar.add(this.headlight, this.headlightTarget);
    this.headlight.target = this.headlightTarget;

    // WebXR Camera Rig inside Lead Car seat!
    this.xrRig = new THREE.Group();
    this.seatOffset = new THREE.Vector3(0, 1.13, -0.07);
    this.seatOrientation = new THREE.Quaternion();
    this.chasePosition = new THREE.Vector3();
    this.chaseOrientation = new THREE.Quaternion();
    this.chaseViewOrientation = new THREE.Quaternion();
    this.chaseStepPosition = new THREE.Vector3();
    this.chaseStepOrientation = new THREE.Quaternion();
    this.chasePitch = new THREE.Quaternion();
    this.chaseAim = new THREE.Euler(0, 0, 0, 'YXZ');
    this.approach = 0;
    this.chaseMask = {value: 0};
    this.turnAnticipationYaw = 0;
    this.currentGForce = 1.0;
    this.currentLateralG = 0.0;
    this.tieSystem = null;
    this.keyLight = null;
    this.keyLightBaseDir = new THREE.Vector3(-55, 78, 52);

    this.xrRig.position.copy(this.seatOffset);
    this.leadCar.add(this.xrRig);
    // WebXR writes the headset pose into the camera it renders. Keep it on the seat in every desktop mode.
    this.headsetCamera = this.rideCamera.clone();
    this.xrRig.add(this.rideCamera, this.headsetCamera);

    this.cameraMode = 'cockpit'; // 'cockpit' | 'chase' | 'orbit' | 'stereo'
    this.theme = theme;
    this.colorMode = 'ss';       // 'ss' | 'rainbow' | 'hydro' | 'bfactor'
    this.showAtoms = false;
    this.showSupports = true;
    this.showOtherChains = false;

    this.appliedTier = this.quality.tier;
    this._syncPostPipeline();
    this._buildEnvironment();
    window.addEventListener('resize', () => this.onResize());
    this.renderer.xr.addEventListener('sessionstart', () => {
      this.controls.enabled = false;
      this.motionLook.setSuspended(true);
    });
    this.renderer.xr.addEventListener('sessionend', () => {
      this.controls.enabled = this.cameraMode === 'orbit';
      this.motionLook.setSuspended(this.cameraMode === 'orbit');
      this.onResize();
    });
    // The map and guide settle above the timeline after layout. Watch their
    // placement, not their live readouts, so panning is not reset mid-ride.
    const refit = new MutationObserver(() => {
      if (!this.boarding && this.cameraMode === 'orbit') this.frameParkOverview();
    });
    for (const el of document.querySelectorAll('#control-panel, #contact-map, #contact-plot, #ride-guide')) {
      refit.observe(el, { attributeFilter: ['class', 'hidden', 'style'] });
    }
  }

  setQualityMode(mode) {
    return this.quality.setMode(mode);
  }

  _syncPostPipeline() {
    const w = Math.max(2, this.container.clientWidth);
    const h = Math.max(2, this.container.clientHeight);
    const preset = this.quality.preset;
    if (preset.postBloom) {
      if (!this.postPipeline) {
        this.postPipeline = createPostPipeline(this.renderer, this.scene, this.rideCamera, preset, w, h);
      } else {
        this.postPipeline.configure(preset, w, h, this.renderer.getPixelRatio());
      }
    } else if (this.postPipeline) {
      this.postPipeline.dispose();
      this.postPipeline = null;
    }
  }

  _applyQualitySettings(rebuildGeometry = false) {
    const preset = this.quality.preset;
    if (preset.id === this.appliedTier) {
      this.frames.invalidate();
      this.onQualityChange?.(this.quality.getState());
      return;
    }
    this.appliedTier = preset.id;
    const pr = Math.min(window.devicePixelRatio || 1, preset.maxPixelRatio);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(this.container.clientWidth, this.container.clientHeight);
    this.renderer.shadowMap.enabled = Boolean(preset.shadows);
    this.renderer.shadowMap.needsUpdate = true;

    this._syncPostPipeline();
    this._buildEnvironment();
    if (rebuildGeometry && this.structure && this.track) {
      this.rebuildSceneForTrack(this.structure, this.track);
      if (this.lastRideU != null) this.updateCartAndCamera(this.lastRideU, 0);
    }
    this.frames.invalidate();
    this.onQualityChange?.(this.quality.getState());
  }

  async toggleVRSession() {
    if (this.xrTransitionPending) return;
    this.xrTransitionPending = true;
    try {
      const xr = this.renderer.xr;
      const activeSession = xr.getSession();
      if (activeSession) {
        await activeSession.end();
        return;
      }
      const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['layers'] });
      try {
        await xr.setSession(session);
      } catch (error) {
        await session.end();
        throw error;
      }
    } finally {
      this.xrTransitionPending = false;
    }
  }

  _setupCockpitLookEvents() {
    let dragging = false;
    let lastX = 0, lastY = 0;
    const dom = this.renderer.domElement;

    dom.addEventListener('pointerdown', (e) => {
      if (this.cameraMode === 'orbit' || this.renderer.xr.isPresenting) return;
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
    });
    window.addEventListener('pointermove', (e) => {
      if (!dragging || this.cameraMode === 'orbit' || this.renderer.xr.isPresenting) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      this.frames.invalidate();
      this.lookYaw = THREE.MathUtils.clamp(this.lookYaw - dx * 0.0045, -Math.PI * 0.85, Math.PI * 0.85);
      this.lookPitch = THREE.MathUtils.clamp(this.lookPitch - dy * 0.0045, -Math.PI * 0.45, Math.PI * 0.45);
    });
    window.addEventListener('pointerup', () => { dragging = false; });
    dom.addEventListener('wheel', event => {
      if (this.cameraMode === 'orbit' || this.renderer.xr.isPresenting || !event.deltaY) return;
      event.preventDefault();
      // Mouse notches and trackpad gestures can use pixels, lines or whole pages.
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? dom.clientHeight : 1;
      const pixels = THREE.MathUtils.clamp(event.deltaY * unit, -350, 350);
      this.setRideZoom(this.targetRideZoom * Math.exp(-pixels * 0.0018));
    }, { passive: false });
    dom.addEventListener('dblclick', () => this.resetView());
  }

  setCart(id) {
    const cart = CARTS.find(c => c.id === id) || CARTS[0];
    if (cart === this.cart) return;
    this.frames.invalidate();
    this.cart = cart;
    for (const body of [this.leadBody, this.trailBody]) {
      this._disposeGroup(body);
      body.add(createCartMesh(cart.id, body === this.leadBody, RAIL_HALF_GAUGE));
    }
  }

  setBoarding(active) {
    this.boarding = active;
    this.controls.enablePan = !active;
    if (!active) {
      for (const line of this.chromosomeMap.children) line.material.linewidth = line.material.vertexColors ? 2.8 : 1.15;
    }
    this.orbitCamera.fov = active ? 42 : 62;
    this.orbitCamera.clearViewOffset();
    this.orbitCamera.updateProjectionMatrix();
    if (active) {
      this.setCameraMode('orbit');
      this.frameParkOverview();
    }
    this.applyVisibilityFlags();
  }

  setCameraMode(mode) {
    this.frames.invalidate();
    this.cameraMode = mode;
    this.approach = 0;
    this.controls.enabled = mode === 'orbit' && !this.renderer.xr.isPresenting;
    this.motionLook.setSuspended(mode === 'orbit' || this.renderer.xr.isPresenting);
  }

  setRideZoom(value) {
    if (Number.isFinite(value)) this.targetRideZoom = THREE.MathUtils.clamp(value, 0.55, 3);
  }

  resetView() {
    if (this.cameraMode === 'orbit') this.frameParkOverview();
    else {
      this.resetCockpitLook();
      this.motionLook.recenter();
      this.setRideZoom(1);
    }
  }

  resetCockpitLook() {
    this.frames.invalidate();
    this.lookYaw = 0;
    this.lookPitch = DEFAULT_COCKPIT_PITCH;
  }

  setTheme(theme) {
    if (this.theme === theme) return;
    this.theme = theme;
    this._buildEnvironment();
  }

  _disposeGroup(group) {
    const geometries = new Set();
    const materials = new Set();
    group.traverse(obj => {
      // Sprites share their geometry across the entire scene.
      if (obj.geometry && !obj.isSprite) geometries.add(obj.geometry);
      if (Array.isArray(obj.material)) obj.material.forEach(mat => materials.add(mat));
      else if (obj.material) materials.add(obj.material);
      if (obj.isLight) obj.shadow?.dispose();
      if (obj.isInstancedMesh) obj.dispose();
    });
    group.clear();
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) {
      material.map?.dispose();
      material.dispose();
    }
  }

  _configureEnvironmentKeyLight() {
    this.keyLight = this.envGroup.getObjectByName('mainKeyLight') || null;
    if (!this.keyLight) return;
    this.keyLightBaseDir.copy(this.keyLight.position).normalize();
    this.keyLight.target = this.keyLightTarget;

    const preset = this.quality.preset;
    if (preset.shadows && preset.shadowMapSize > 0) {
      this.keyLight.castShadow = true;
      this.keyLight.shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
      this.keyLight.shadow.bias = -0.0004;
      this.keyLight.shadow.normalBias = 0.018;
      this.keyLight.shadow.radius = 2.0;
    } else {
      this.keyLight.castShadow = false;
    }
  }

  _updateShadowFrustum() {
    if (!this.keyLight || !this.keyLight.castShadow) return;
    const cam = this.keyLight.shadow.camera;
    const onRide = !this.boarding && this.cameraMode !== 'orbit';
    const focus = onRide ? this.leadCar.position : (this.parkCenter || this.leadCar.position);
    const span = onRide ? 24 : Math.min(180, Math.max(36, (this.parkRadius || 45) * 1.25));
    const dist = span * 2.4 + 25;

    this.keyLightTarget.position.copy(focus);
    this.keyLightTarget.updateMatrixWorld();
    this.keyLight.position.copy(focus).addScaledVector(this.keyLightBaseDir, dist);

    if (cam.right !== span || cam.far !== dist * 2.1) {
      cam.left = -span;
      cam.right = span;
      cam.top = span;
      cam.bottom = -span;
      cam.near = 4;
      cam.far = dist * 2.1;
      cam.updateProjectionMatrix();
    }
  }

  _buildEnvironment() {
    this._disposeGroup(this.envGroup);
    if (this.pmremEnv) {
      this.pmremEnv.renderTarget.dispose();
      this.pmremEnv = null;
    }

    // Generate physically based HDR PMREM radiance map so metallic steel rails, fasteners,
    // billet wheel rims, and clearcoat carts reflect realistic lighting in every theme!
    this.pmremEnv = generateThemePMREM(this.renderer, this.theme);
    this.scene.environment = this.pmremEnv.texture;
    this.scene.environmentIntensity = this.pmremEnv.envIntensity;

    const preset = this.quality.preset;
    this.fitScenery = installScenery(this.theme, this.scene, this.envGroup, this.headlight, {
      organelleScale: preset.organelleScale,
      filamentCount: preset.filamentCount,
      particleScale: preset.particleScale,
      pixelRatio: this.renderer.getPixelRatio()
    });
    this.frames.environmentChanged();

    if (this.fitScenery) {
      this._configureEnvironmentKeyLight();
      if (this.parkCenter) this.fitScenery(this.parkCenter, this.parkRadius);
      return;
    }

    if (this.theme === 'black') {
      this.scene.background = new THREE.Color(0x000000);
      this.scene.fog = null;
      const fill = new THREE.HemisphereLight('#ffffff', '#9aa9b8', 1.25);
      const key = new THREE.DirectionalLight('#ffffff', 2.2);
      key.name = 'mainKeyLight';
      key.position.set(70, 100, 65);
      this.envGroup.add(fill, key);
      this.headlight.intensity = 22;
    } else if (this.theme === 'day') {
      this.scene.background = new THREE.Color('#7dd3fc');
      this.scene.fog = new THREE.FogExp2('#bae6fd', 0.0018);

      const hemi = new THREE.HemisphereLight('#ffffff', '#86efac', 1.15);
      const sun = new THREE.DirectionalLight('#fffbeb', 2.4);
      sun.name = 'mainKeyLight';
      sun.position.set(80, 140, 60);
      this.envGroup.add(hemi, sun);

      const ground = new THREE.Mesh(
        new THREE.CircleGeometry(650, 64),
        new THREE.MeshStandardMaterial({ color: '#15803d', roughness: 0.85, metalness: 0.06 })
      );
      ground.rotation.x = -Math.PI / 2;
      ground.receiveShadow = true;
      this.envGroup.add(ground);

      const grid = new THREE.GridHelper(500, 50, '#22c55e', '#166534');
      grid.position.y = 0.04;
      this.envGroup.add(grid);
      this.headlight.intensity = 8;
    } else if (this.theme === 'lab') {
      this.scene.background = new THREE.Color('#0f172a');
      this.scene.fog = new THREE.FogExp2('#0f172a', 0.0015);

      const hemi = new THREE.HemisphereLight('#e2e8f0', '#1e293b', 1.0);
      const dir1 = new THREE.DirectionalLight('#ffffff', 2.0);
      dir1.name = 'mainKeyLight';
      dir1.position.set(60, 110, 80);
      const dir2 = new THREE.DirectionalLight('#38bdf8', 0.9);
      dir2.position.set(-70, 50, -60);
      this.envGroup.add(hemi, dir1, dir2);

      const ground = new THREE.Mesh(
        new THREE.CircleGeometry(650, 64),
        new THREE.MeshPhysicalMaterial({ color: '#0b1222', roughness: 0.28, metalness: 0.55, clearcoat: 0.4 })
      );
      ground.rotation.x = -Math.PI / 2;
      ground.receiveShadow = true;
      this.envGroup.add(ground);

      const grid = new THREE.GridHelper(500, 60, '#334155', '#1e293b');
      grid.position.y = 0.03;
      this.envGroup.add(grid);
      this.headlight.intensity = 24;
    } else {
      // 'night' — Bioluminescent Molecular Theme Park!
      this.scene.background = new THREE.Color('#050816');
      this.scene.fog = new THREE.FogExp2('#050816', 0.0018);

      const hemi = new THREE.HemisphereLight('#60a5fa', '#0f172a', 0.85);
      const moon = new THREE.DirectionalLight('#dbeafe', 1.75);
      moon.name = 'mainKeyLight';
      moon.position.set(70, 130, 50);
      const accent = new THREE.DirectionalLight('#ec4899', 0.75);
      accent.position.set(-80, 40, -70);
      this.envGroup.add(hemi, moon, accent);

      // Reflective dark park plaza + neon cyan grid
      const ground = new THREE.Mesh(
        new THREE.CircleGeometry(650, 64),
        new THREE.MeshPhysicalMaterial({ color: '#080d1f', roughness: 0.26, metalness: 0.72, clearcoat: 0.5 })
      );
      ground.rotation.x = -Math.PI / 2;
      ground.receiveShadow = true;
      this.envGroup.add(ground);

      const grid = new THREE.GridHelper(520, 52, '#0ea5e9', '#1e1b4b');
      grid.position.y = 0.04;
      grid.material.opacity = 0.45;
      grid.material.transparent = true;
      this.envGroup.add(grid);

      // Starfield dome
      const starCount = 1400;
      const starPos = new Float32Array(starCount * 3);
      for (let i = 0; i < starCount; i++) {
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(Math.random() * 0.88 + 0.12);
        const r = 420 + Math.random() * 180;
        starPos[i * 3]     = r * Math.sin(phi) * Math.cos(theta);
        starPos[i * 3 + 1] = r * Math.cos(phi);
        starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
      }
      const starGeom = new THREE.BufferGeometry();
      starGeom.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
      const stars = new THREE.Points(
        starGeom,
        new THREE.PointsMaterial({ color: '#e0f2fe', size: 1.5, sizeAttenuation: true })
      );
      this.envGroup.add(stars);
      this.headlight.intensity = 55;
    }

    this._configureEnvironmentKeyLight();
  }

  _computeSampleColors(track) {
    const { M, sampleMeta, nRes, residues } = track;
    let bMin = Infinity, bMax = -Infinity;
    for (const r of residues) {
      if (r.bFactor < bMin) bMin = r.bFactor;
      if (r.bFactor > bMax) bMax = r.bFactor;
    }
    const bSpan = Math.max(1e-3, bMax - bMin);

    const colors = new Array(M);
    for (let i = 0; i < M; i++) {
      const meta = sampleMeta[i];
      if (meta.isLift) {
        colors[i] = SS_COLORS.LIFT.clone();
        continue;
      }
      const c = new THREE.Color();
      if (this.colorMode === 'rainbow') {
        const frac = meta.resFloat / Math.max(1, nRes - 1);
        c.setHSL(0.66 * (1 - frac), 0.92, 0.55);
      } else if (track.chain.isChromosome) {
        c.set(compartmentColor(meta.residue.compartment));
      } else if (this.colorMode === 'hydro') {
        const h = getHydrophobicityNormalized(meta.residue.resName);
        if (h < 0.5) {
          c.lerpColors(new THREE.Color('#38bdf8'), new THREE.Color('#e2e8f0'), h * 2);
        } else {
          c.lerpColors(new THREE.Color('#e2e8f0'), new THREE.Color('#f97316'), (h - 0.5) * 2);
        }
      } else if (this.colorMode === 'bfactor') {
        const bf = (meta.residue.bFactor - bMin) / bSpan;
        c.setHSL(0.64 * (1 - bf), 0.88, 0.54);
      } else {
        c.copy(SS_COLORS[meta.ss] || SS_COLORS.LOOP);
      }
      colors[i] = c;
    }
    return colors;
  }

  rebuildSceneForTrack(structure, track) {
    const changed = this.track !== track;
    this.structure = structure;
    this.track = track;
    if (changed) {
      this.contactPair = null;
      this.seatFrames = buildSeatFrames(track);
      this.lastRideMode = null;
    }
    this.tieSystem = null;

    this._disposeGroup(this.previewRails);
    this._disposeGroup(this.trackGroup);
    this._disposeGroup(this.chromosomeMap);
    this._disposeGroup(this.molecularGroup);
    this._disposeGroup(this.supportsGroup);
    this._disposeGroup(this.landmarksGroup);
    this.fadingSigns.length = 0;
    this.atomDetails = null;
    this.otherChainPoints = [];

    const preset = this.quality.preset;
    const colors = this._computeSampleColors(track);
    const depth = overviewDepth(track.points);
    if (track.chain.isChromosome) this._buildChromosomeMap(track, colors, depth);
    const { points, tangents, normals, binormals, M, ds } = track;

    // 1. Extrude Physically Based Left Rail, Right Rail (with burnished bare-steel running crowns), and Lower Spine
    const leftRailMat = createPBRRailMaterial({ isSpine: false, railSide: -1 });
    const rightRailMat = createPBRRailMaterial({ isSpine: false, railSide: +1 });
    const spineMat = createPBRRailMaterial({ isSpine: true, railSide: 0 });

    const rings = chromosomeRailRings(track);
    const radialSegs = track.chain.isChromosome && M > 8192
      ? preset.chromRadialSegs
      : preset.proteinRadialSegs;
    const leftGeom = buildExtrudedRailGeometry(track, rings, colors, -RAIL_HALF_GAUGE, 0, 0.068, radialSegs);
    const rightGeom = buildExtrudedRailGeometry(track, rings, colors, +RAIL_HALF_GAUGE, 0, 0.068, radialSegs);
    const spineGeom = buildExtrudedRailGeometry(track, rings, colors, 0, -SPINE_DEPTH, 0.125, Math.max(10, radialSegs - 2));

    const leftMesh = new THREE.Mesh(leftGeom, leftRailMat);
    const rightMesh = new THREE.Mesh(rightGeom, rightRailMat);
    const spineMesh = new THREE.Mesh(spineGeom, spineMat);
    const castRailShadows = !track.chain.isChromosome || M <= 6000;
    leftMesh.castShadow = rightMesh.castShadow = spineMesh.castShadow = castRailShadows;
    leftMesh.receiveShadow = rightMesh.receiveShadow = spineMesh.receiveShadow = true;

    this.trackGroup.add(leftMesh, rightMesh, spineMesh);

    // 2. Engineered I-Beam Cross-Ties, Forged Rail Shoes, Spine Saddle Collars & Stainless Hex Fasteners
    this.tieSystem = createTrackTieSystem(track, RAIL_HALF_GAUGE, SPINE_DEPTH, preset.detailTieBudget);
    this.trackGroup.add(this.tieSystem.group);

    // 3. Station Preview Rails (for boarding overview legibility on proteins) + Architectural Support Towers
    if (!track.chain.isChromosome) {
      const tieStep = Math.max(1, Math.round(1.05 / ds));
      const tieIndices = [];
      for (let i = 0; i < M; i += tieStep) tieIndices.push(i);
      const basisMat = new THREE.Matrix4();
      const posTmp = new THREE.Vector3();

      // Slightly widen the rails at a distance so their shape and colors stay legible.
      const enamel = overviewSteel(depth);
      const key = i => track.sampleMeta[i].ss;
      for (const side of [-0.67, 0.67]) {
        const geometry = buildExtrudedRailGeometry(track, rings, colors, side, 0, 0.215, 12);
        const rail = new THREE.Mesh(geometry, enamel);
        registerKey(rail, geometry.attributes.color, i => key(i % M), 13);
        this.previewRails.add(rail);
      }
      const ties = new THREE.InstancedMesh(new THREE.BoxGeometry(1.54, 0.15, 0.24),
        overviewSteel(depth, true), tieIndices.length);
      tieIndices.forEach((i, k) => {
        ties.setMatrixAt(k, basisMat.makeBasis(binormals[i], normals[i], posTmp.copy(tangents[i]).negate()).setPosition(points[i]));
        ties.setColorAt(k, colors[i]);
      });
      registerKey(ties, ties.instanceColor, i => key(tieIndices[i]));
      this.previewRails.add(ties);
    }

    buildSupportTowers(track, SPINE_DEPTH, this.supportsGroup, preset.contactShadows, structure);

    // 4. Architectural Station Portals (N-TER, C-TER) & Residue Milestone Signs
    this._buildLandmarks(track);

    // Frame OrbitControls nicely around the protein/chromosome park
    const box = new THREE.Box3().setFromPoints(points);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const radius = Math.max(size.x, size.y, size.z) * 0.65;
    this.parkCenter = center;
    this.parkRadius = radius;
    this.fitScenery?.(center, radius);
    if (changed) this.controls.target.copy(center);

    this.applyVisibilityFlags();
    if (this.boarding) this._prepareRide();
  }

  _prepareRide() {
    // Queue shader preparation after the first overview frame. This runs
    // once per launch and never waits on the GPU on the Board ride path.
    if (this.ridePrepared || !window.requestIdleCallback ||
        !this.renderer.extensions.has('KHR_parallel_shader_compile')) return;
    this.ridePrepared = true;
    requestAnimationFrame(() => window.requestIdleCallback(() => {
      if (!this.boarding || this.renderer.xr.isPresenting || document.hidden) return;
      const renderer = this.renderer;
      const prior = renderer.getRenderTarget();
      const visible = this.leadCar.visible;
      try {
        // compileAsync gathers visible lights synchronously before polling.
        this.leadCar.visible = true;
        if (this.postPipeline) renderer.setRenderTarget(this.postPipeline.target);
        renderer.compileAsync(this.scene, this.rideCamera).catch(() => {});
      } finally {
        this.leadCar.visible = visible;
        renderer.setRenderTarget(prior);
      }
    }));
  }

  _buildChromosomeMap(track, colors, depth) {
    // Store a solid color per segment so adjacent subcompartments keep a sharp boundary.
    const path = [], palette = [], lift = [], regions = [];
    const count = track.closeLoop ? track.M : track.M - 1;
    for (let i = 0; i < count; i++) {
      const next = (i + 1) % track.M;
      const isReturn = track.sampleMeta[i].isLift;
      const coords = isReturn ? lift : path;
      if (!isReturn) regions.push(regionKey(track.sampleMeta[i].residue));
      for (const index of [i, next]) {
        const p = track.points[index];
        coords.push(p.x, p.y, p.z);
        if (!isReturn) {
          const color = this.colorMode === 'rainbow' && !track.sampleMeta[index].isLift ? colors[index] : colors[i];
          palette.push(color.r, color.g, color.b);
        }
      }
    }
    for (const [coords, isReturn] of [[path, false], [lift, true]]) {
      if (!coords.length) continue;
      const geometry = new LineSegmentsGeometry().setPositions(coords);
      if (!isReturn) geometry.setColors(palette);
      const material = new LineMaterial({
        color: isReturn ? '#64748b' : '#ffffff',
        vertexColors: !isReturn, linewidth: isReturn ? 1.15 : 2.8,
        fog: false, toneMapped: false, alphaToCoverage: true
      });
      const line = new LineSegments2(geometry, shadeChromatin(material, depth));
      if (isReturn) {
        line.userData.emphasize = key => material.color.set(key === 'LIFT' ? '#c4d6ef' : key ? '#26384b' : '#64748b');
      } else {
        registerKey(line, geometry.attributes.instanceColorStart, i => regions[i], 2);
      }
      this.chromosomeMap.add(line);
    }
  }

  _buildMolecularLayer(structure, track) {
    // A. Exact atomic CA/C4' spheres + translucent backbone trace for the active coaster chain
    const { rawPoints, residues } = track;
    const isChromosome = track.chain.isChromosome;
    const segments = isChromosome && rawPoints.length > 500 ? 8 : 18;
    const sphereGeom = new THREE.SphereGeometry(0.32, segments, segments === 8 ? 6 : 14);
    const sphereMat = new THREE.MeshPhysicalMaterial({
      color: '#ffffff',
      metalness: 0.18,
      roughness: 0.20,
      clearcoat: 0.78,
      clearcoatRoughness: 0.12,
      envMapIntensity: 1.25
    });
    // Keep the true backbone in place. A soft, camera-local window protects
    // the view through the train when a reference bead passes in front of it.
    const applyNearCameraFade = (mat, key) => {
      mat.transparent = true;
      mat.depthWrite = false;
      mat.customProgramCacheKey = () => key;
      mat.onBeforeCompile = shader => {
        shader.uniforms.chaseMask = this.chaseMask;
        shader.fragmentShader = 'uniform float chaseMask;\n' + shader.fragmentShader.replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float distanceToEye = length(vViewPosition);
          vec2 ray = vViewPosition.xy / max(.01, vViewPosition.z);
          float cover = (1. - smoothstep(.20,.52,length(ray - vec2(0.,.19)))) *
                        (1. - smoothstep(5.5,8.5,distanceToEye));
          diffuseColor.a *= smoothstep(1.1, 2.75, distanceToEye) * (1. - .93 * chaseMask * cover);
          if (diffuseColor.a < .012) discard;`
        );
      };
      return mat;
    };
    applyNearCameraFade(sphereMat, 'foldpark-bead-fade');
    // Very large models still retain every bead in the track and genomic lookup.
    const visibleCount = isChromosome ? Math.min(rawPoints.length, 8192) : rawPoints.length;
    const caInst = new THREE.InstancedMesh(sphereGeom, sphereMat, visibleCount);
    const dummy = new THREE.Object3D();
    const cTmp = new THREE.Color();

    for (let i = 0; i < visibleCount; i++) {
      const idx = visibleCount === rawPoints.length ? i : Math.round(i * (rawPoints.length - 1) / (visibleCount - 1));
      dummy.position.copy(rawPoints[idx]);
      dummy.updateMatrix();
      caInst.setMatrixAt(i, dummy.matrix);
      if (isChromosome && this.colorMode === 'rainbow') {
        cTmp.setHSL(0.66 * (1 - idx / Math.max(1, rawPoints.length - 1)), 0.92, 0.55);
      } else if (isChromosome) {
        cTmp.set(compartmentColor(residues[idx].compartment));
      } else {
        cTmp.copy(SS_COLORS[residues[idx].ss] || SS_COLORS.LOOP);
      }
      caInst.setColorAt(i, cTmp);
    }
    caInst.instanceMatrix.needsUpdate = true;
    if (caInst.instanceColor) caInst.instanceColor.needsUpdate = true;
    caInst.name = 'activeAtoms';
    this.molecularGroup.add(caInst);

    // A chromosome's raw reference is its measured/simulated bead positions.
    if (!isChromosome && rawPoints.length >= 2) {
      const rawCurve = new THREE.CatmullRomCurve3(rawPoints, false, 'centripetal');
      const ghostTube = new THREE.Mesh(
        new THREE.TubeGeometry(rawCurve, Math.min(1400, rawPoints.length * 7), 0.135, 10, false),
        applyNearCameraFade(new THREE.MeshPhysicalMaterial({
          color: '#a8b8cc',
          transparent: true,
          opacity: 0.30,
          roughness: 0.22,
          metalness: 0.25,
          clearcoat: 0.65,
          depthWrite: false
        }), 'foldpark-ghost-nearfade')
      );
      ghostTube.name = 'activeAtoms';
      this.molecularGroup.add(ghostTube);
    }

    // B. Other polymer chains in multi-chain complexes (e.g. Histone octamer in 1AOI, dimer partner in 1TIM!)
    structure.chains.forEach((ch, cIdx) => {
      if (ch.id === track.chain.id || ch.residues.length < 4) return;
      const pts = ch.residues.map(r => track.toWorld(r));
      for (const point of pts) this.otherChainPoints.push(point);
      if (ch.isChromosome) {
        const reference = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(pts),
          new THREE.LineBasicMaterial({ color: CHAIN_PALETTE[cIdx % CHAIN_PALETTE.length], transparent: true, opacity: 0.35 })
        );
        reference.name = 'otherChains';
        this.molecularGroup.add(reference);
        return;
      }
      const chCurve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
      const colHex = ch.isNucleic ? '#a855f7' : CHAIN_PALETTE[cIdx % CHAIN_PALETTE.length];
      const tubeMesh = new THREE.Mesh(
        new THREE.TubeGeometry(chCurve, Math.min(900, pts.length * 5), ch.isNucleic ? 0.55 : 0.42, 12, false),
        applyNearCameraFade(new THREE.MeshPhysicalMaterial({
          color: colHex,
          transparent: true,
          opacity: 0.48,
          roughness: 0.22,
          metalness: 0.18,
          clearcoat: 0.6,
          depthWrite: false
        }), 'foldpark-chain-nearfade')
      );
      tubeMesh.name = 'otherChains';
      this.molecularGroup.add(tubeMesh);
    });

    if (isChromosome) return;

    // Keep ligand geometry, lights and labels separate from the track gates.
    this.atomDetails = new THREE.Group();
    this.landmarksGroup.add(this.atomDetails);
    // C. Glowing Cofactors, Chromophores, Covalent Cofactor Bonds & Metal Ions (HEM, CRO, CA, MN, ZN, FE)
    let lightsAdded = 0;
    const upVec = new THREE.Vector3(0, 1, 0);
    for (const lig of structure.ligands) {
      const isHeroCofactor = ['HEM', 'HEC', 'CRO', 'ATP', 'GTP', 'FAD', 'NAD'].includes(lig.resName);
      const isIon = lig.atoms.length === 1;
      const baseAtomRadius = isIon ? 0.78 : (isHeroCofactor ? 0.29 : 0.24);

      const ligCenter = new THREE.Vector3();
      const worldAtoms = [];
      for (const a of lig.atoms) {
        const wPt = track.toWorld(a);
        worldAtoms.push({ atom: a, world: wPt });
        ligCenter.add(wPt);
        const hex = lig.resName === 'CRO'
          ? '#10b981'
          : (ELEMENT_COLORS[a.element] || (isHeroCofactor ? '#f43f5e' : '#38bdf8'));
        const isMetalCenter = ['FE', 'MG', 'ZN', 'CA', 'MN', 'CU', 'CO'].includes(a.element);
        const atomRadius = !isIon && isMetalCenter ? 0.46 : baseAtomRadius;

        const atomMesh = new THREE.Mesh(
          new THREE.SphereGeometry(atomRadius, 18, 16),
          new THREE.MeshPhysicalMaterial({
            color: hex,
            emissive: hex,
            emissiveIntensity: isHeroCofactor || isIon ? (isMetalCenter ? 1.35 : 0.65) : 0.30,
            roughness: 0.16,
            metalness: 0.35,
            clearcoat: 0.85
          })
        );
        atomMesh.position.copy(wPt);
        this.atomDetails.add(atomMesh);
      }

      // Render real covalent & metal-coordination bonds within cofactors (e.g. Heme porphyrin + Fe2+ in 1MBN)
      if (worldAtoms.length > 1 && worldAtoms.length <= 120) {
        const bondMat = new THREE.MeshPhysicalMaterial({
          color: '#cbd5e1',
          emissive: isHeroCofactor ? '#fb7185' : '#38bdf8',
          emissiveIntensity: isHeroCofactor ? 0.18 : 0.08,
          metalness: 0.76,
          roughness: 0.22
        });
        const diff = new THREE.Vector3();
        for (let i = 0; i < worldAtoms.length; i++) {
          const ai = worldAtoms[i];
          for (let j = i + 1; j < worldAtoms.length; j++) {
            const aj = worldAtoms[j];
            const dAng = Math.hypot(ai.atom.x - aj.atom.x, ai.atom.y - aj.atom.y, ai.atom.z - aj.atom.z);
            const isMetalCoord = (ai.atom.element === 'FE' || aj.atom.element === 'FE' ||
              ai.atom.element === 'MG' || aj.atom.element === 'MG') && dAng <= 2.35;
            if ((dAng >= 0.85 && dAng <= 1.92) || isMetalCoord) {
              diff.subVectors(aj.world, ai.world);
              const wLen = diff.length();
              const bond = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.082, wLen, 8), bondMat);
              bond.position.copy(ai.world).lerp(aj.world, 0.5);
              bond.quaternion.setFromUnitVectors(upVec, diff.divideScalar(wLen));
              this.atomDetails.add(bond);
            }
          }
        }
      }

      ligCenter.divideScalar(lig.atoms.length);

      if ((isHeroCofactor || isIon) && lightsAdded < 4) {
        const lightHex = lig.resName === 'CRO' ? '#10b981' : (lig.resName.startsWith('HE') ? '#fb7185' : '#4ade80');
        const ptLight = new THREE.PointLight(lightHex, isHeroCofactor ? 16 : 10, 38, 1.5);
        ptLight.position.copy(ligCenter);
        this.atomDetails.add(ptLight);

        const label = makeTextBannerSprite(
          lig.resName === 'CRO' ? 'GFP CHROMOPHORE (CRO)' : `COFACTOR ${lig.resName}`,
          `Chain ${lig.chain} • Res ${lig.resSeq}`,
          lightHex,
          this.maxAnisotropy
        );
        label.position.copy(ligCenter).add(new THREE.Vector3(0, 2.7, 0));
        label.scale.set(3.2, 0.90, 1);
        this.atomDetails.add(label);
        this.fadingSigns.push(label);
        lightsAdded++;
      }
    }

    // D. Disulfide Bridges (SSBOND) as glowing golden energy cables
    for (const sb of structure.ssbonds) {
      if (sb.chain1 === track.chain.id && sb.chain2 === track.chain.id) {
        const i1 = track.residues.findIndex(r => r.resSeq === sb.resSeq1);
        const i2 = track.residues.findIndex(r => r.resSeq === sb.resSeq2);
        if (i1 >= 0 && i2 >= 0) {
          const p1 = track.rawPoints[i1];
          const p2 = track.rawPoints[i2];
          const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
          const dist = p1.distanceTo(p2);
          const cable = new THREE.Mesh(
            new THREE.CylinderGeometry(0.11, 0.11, dist, 10),
            new THREE.MeshStandardMaterial({ color: '#facc15', emissive: '#eab308', emissiveIntensity: 0.85, metalness: 0.4, roughness: 0.25 })
          );
          cable.position.copy(mid);
          cable.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3().subVectors(p2, p1).normalize());
          this.atomDetails.add(cable);
        }
      }
    }
  }

  _buildLandmarks(track) {
    const { residues, nRes } = track;

    const isChromosome = track.chain.isChromosome;
    const firstRes = residues[0];
    const startSample = sampleTrackAtU(track, 0);
    const startSubtitle = isChromosome ? genomicInterval(firstRes) : `${firstRes.resName} ${firstRes.resSeq} (Chain ${track.chain.id})`;
    this._addTrackGate(startSample, isChromosome ? 'MODEL START' : track.chain.isNucleic ? 'START · 5′' : 'START · N-TERMINUS', startSubtitle, '#22c55e');

    // Find sample closest to C-terminus (resIdx = nRes - 1 before lift hill)
    let cSampleIdx = track.M - 1;
    for (let i = 0; i < track.M; i++) {
      if (track.sampleMeta[i].isLift) {
        cSampleIdx = Math.max(0, i - 1);
        break;
      }
    }
    const cU = cSampleIdx / (track.closeLoop ? track.M : Math.max(1, track.M - 1));
    const endSample = sampleTrackAtU(track, cU);
    const lastRes = residues[nRes - 1];
    const endSubtitle = isChromosome ? genomicInterval(lastRes) : `${lastRes.resName} ${lastRes.resSeq} (${nRes} ${track.chain.isNucleic ? 'nt' : 'residues'})`;
    this._addTrackGate(endSample, isChromosome ? 'MODEL END' : track.chain.isNucleic ? 'FINISH · 3′' : 'FINISH · C-TERMINUS', endSubtitle, '#f43f5e');

    // Use at most a dozen chromosomal milestones, including on chromosome-wide models.
    const stepRes = isChromosome ? Math.max(1, Math.ceil(nRes / 12)) : (nRes > 180 ? 30 : 20);
    const endMargin = isChromosome ? stepRes : 10;
    let bestI = 0;
    for (let rIdx = stepRes; rIdx < nRes - endMargin; rIdx += stepRes) {
      while (bestI < cSampleIdx &&
          Math.abs(track.sampleMeta[bestI + 1].resFloat - rIdx) <= Math.abs(track.sampleMeta[bestI].resFloat - rIdx)) {
        bestI++;
      }
      const res = residues[rIdx];
      let sign;
      if (isChromosome) {
        const type = res.compartment;
        const subtitle = type && type !== 'NA' ? `Compartment ${type}` : 'Unannotated';
        sign = makeTextBannerSprite(genomicInterval(res), subtitle, compartmentColor(type), this.maxAnisotropy);
      } else {
        const accent = res.ss === 'DNA' ? '#a855f7' : res.ss === 'HELIX' ? '#ff3d8b' : (res.ss === 'SHEET' ? '#ffb703' : '#22d3ee');
        sign = makeTextBannerSprite(
          `${res.resName} ${res.resSeq}`,
          res.ss === 'DNA' ? 'Nucleotide' : res.ss === 'HELIX' ? 'α-Helix' : (res.ss === 'SHEET' ? 'β-Strand' : 'Loop / Turn'),
          accent,
          this.maxAnisotropy
        );
      }
      const pos = track.points[bestI].clone()
        .addScaledVector(track.normals[bestI], 2.55)
        .addScaledVector(track.binormals[bestI], 2.2);
      sign.position.copy(pos);
      sign.scale.set(2.9, 0.82, 1);
      this.landmarksGroup.add(sign);
      this.fadingSigns.push(sign);
    }
  }

  _addTrackGate(sample, title, subtitle, colorHex) {
    const gate = new THREE.Group();
    const negT = sample.tangent.clone().negate();
    const basis = new THREE.Matrix4().makeBasis(sample.binormal, sample.normal, negT);
    gate.quaternion.setFromRotationMatrix(basis);
    gate.position.copy(sample.position);

    // Architectural dark gunmetal steel coaster gantry arch + inner luminous LED guide ring
    const frameMat = new THREE.MeshPhysicalMaterial({
      color: '#1e293b',
      metalness: 0.84,
      roughness: 0.24,
      clearcoat: 0.45
    });
    const outerFrame = new THREE.Mesh(new THREE.TorusGeometry(2.14, 0.072, 14, 44, Math.PI), frameMat);
    outerFrame.castShadow = true;
    gate.add(outerFrame);

    const innerGlow = new THREE.Mesh(
      new THREE.TorusGeometry(2.03, 0.034, 10, 44, Math.PI),
      new THREE.MeshStandardMaterial({ color: colorHex, emissive: colorHex, emissiveIntensity: 1.55, roughness: 0.2 })
    );
    gate.add(innerGlow);

    // Base mounting brackets anchoring the gantry to the cross-tie plane
    for (const side of [-1, 1]) {
      const stanchion = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 0.24), frameMat);
      stanchion.position.set(side * 2.10, -0.04, 0);
      gate.add(stanchion);
    }

    // Compact overhead header sign elevated above the arch so Chase & Mobile views stay wide open
    const banner = makeTextBannerSprite(title, subtitle, colorHex, this.maxAnisotropy);
    banner.position.set(0, 2.95, 0);
    banner.scale.set(3.05, 0.84, 1);
    gate.add(banner);

    this.landmarksGroup.add(gate);
  }

  applyVisibilityFlags() {
    this.frames.invalidate();
    this.previewRails.visible = this.boarding && !this.sourcePreview;
    this.leadCar.visible = this.landmarksGroup.visible = this.molecularGroup.visible = !this.boarding;
    this.supportsGroup.visible = this.showSupports && !this.boarding;
    this.trailCar.visible = !this.boarding;
    updateTrainCoupler(this.trainCoupler, this.leadCar, this.trailCar, !this.boarding);
    // Build optional overlays only on first use for this track.
    if (this.track && (this.showAtoms || this.showOtherChains) && !this.molecularGroup.children.length) {
      this._buildMolecularLayer(this.structure, this.track);
    }
    if (this.atomDetails) this.atomDetails.visible = this.showAtoms;
    for (const child of this.molecularGroup.children) {
      if (child.name === 'activeAtoms') child.visible = this.showAtoms;
      if (child.name === 'otherChains') child.visible = this.showOtherChains;
    }
  }

  beginApproach() {
    if (this.cameraMode !== 'chase' || this.quality.reducedMotion || this.renderer.xr.isPresenting) return;
    this.approach = 1;
    this.lastRideMode = null;
  }

  setRideTelemetry(gForce = 1.0) {
    this.currentGForce = gForce;
  }

  updateCartAndCamera(u, dt = 0) {
    if (!this.track) return null;

    if (u !== this.lastRideU) this.frames.invalidate();
    const leadSample = sampleTrackAtU(this.track, u);
    this._placeCarOnSample(this.leadCar, leadSample);
    sampleSeatFrame(this.track, this.seatFrames, u, this.seatOrientation);
    // Keep the rig on its seat while letting camera banking turn more gently than the wheels.
    // The XR camera's local transform is reserved for the headset.
    this.xrRig.quaternion.copy(this.leadCar.quaternion).invert().multiply(this.seatOrientation);
    this.xrRig.position.copy(this.seatOffset).applyQuaternion(this.xrRig.quaternion);

    // Place trailing Car 2 ~2.85 meters behind Lead Car
    const duTrail = 2.85 / Math.max(10, this.track.totalLength);
    let uTrail = u - duTrail;
    if (!this.track.closeLoop) uTrail = Math.max(0, uTrail);
    const trailSample = sampleTrackAtU(this.track, uTrail);
    this._placeCarOnSample(this.trailCar, trailSample);
    this.trailCar.visible = !this.boarding && (this.track.closeLoop || u > duTrail * 0.8);

    // Spin bogie wheels at exact track arc speed, animate suspension travel, and link drawbar coupler
    const arcMeters = u * this.track.totalLength;
    const lateralCurv = leadSample.curvature ? leadSample.curvature.dot(leadSample.binormal) : 0;
    const reduced = this.quality.reducedMotion;
    const showContact = this.quality.preset.contactShadows;
    animateCartDynamics(this.leadBody, arcMeters, this.currentGForce, lateralCurv * 6, reduced, showContact);
    animateCartDynamics(this.trailBody, arcMeters - 2.85, this.currentGForce, lateralCurv * 5, reduced, showContact);
    updateTrainCoupler(this.trainCoupler, this.leadCar, this.trailCar, !this.boarding);

    // Subtle comfort-clamped head turn anticipation into curves in First Person (off in reduced motion)
    const targetAnticipation = (!reduced && dt > 0)
      ? THREE.MathUtils.clamp(-lateralCurv * 0.24, -0.042, 0.042)
      : 0;
    this.turnAnticipationYaw = dt > 0
      ? THREE.MathUtils.damp(this.turnAnticipationYaw, targetAnticipation, 8, dt)
      : 0;

    // Keep the desktop view ready for the frame after the headset session ends.
    if (this.cameraMode === 'cockpit' || this.cameraMode === 'stereo') {
      if (this.rideCamera.parent !== this.xrRig) {
        this.xrRig.add(this.rideCamera);
      }
      this.rideCamera.position.set(0, 0, 0);
      this.rideCamera.quaternion.setFromEuler(
        this.lookEuler.set(this.lookPitch, this.lookYaw + this.turnAnticipationYaw, 0, 'YXZ')
      );
      this.rideCamera.quaternion.multiply(this.motionLook.rotation);
    } else if (this.cameraMode === 'chase') {
      if (this.rideCamera.parent !== this.scene) {
        this.scene.add(this.rideCamera);
      }
      this.chaseStepPosition.copy(this.chasePosition);
      this.chaseStepOrientation.copy(this.chaseOrientation);
      // Follow the last axle's heading so the train stays in view through
      // the loops. Ease in from a higher trailing position on boarding only.
      sampleSeatFrame(this.track, this.seatFrames, uTrail, this.chaseOrientation, 0);
      if (reduced || (dt === 0 && this.lastRideU !== u)) this.approach = 0;
      this.approach = Math.max(0, this.approach - dt / 1.25);
      const sweep = this.approach ** 3;
      const narrow = Math.max(0, 1 - this.rideCamera.aspect);
      const x = (reduced ? 0 : .86 + 1.1 * sweep) * (1 - narrow);
      const y = 2.56 + 1.18 * sweep;
      const z = 6.88 + 1.6 * narrow + 2.18 * sweep;
      this.chasePosition.set(x, y, z).applyQuaternion(this.chaseOrientation).add(leadSample.position);
      this.chasePitch.setFromEuler(this.chaseAim.set(-Math.atan2(y-1.05, z), Math.atan2(x, z-1.3), 0, 'YXZ'));
      this.chaseOrientation.multiply(this.chasePitch);
      if (this.lastRideMode !== 'chase' || (dt <= 0 && u !== this.lastRideU)) {
        this.rideCamera.position.copy(this.chasePosition);
        this.chaseViewOrientation.copy(this.chaseOrientation);
      } else if (dt > 0) {
        // Integrate exponential damping over the movement of the target during this frame.
        const elapsed = dt / (this.track.chain.isChromosome ? .14 : .11);
        const gain = -Math.expm1(-elapsed);
        const fraction = elapsed < 1e-4 ? 0.5 : 1 / gain - 1 / elapsed;
        this.chaseStepPosition.lerp(this.chasePosition, fraction);
        this.chaseStepOrientation.slerp(this.chaseOrientation, fraction);
        this.rideCamera.position.lerp(this.chaseStepPosition, gain);
        this.chaseViewOrientation.slerp(this.chaseStepOrientation, gain);
      }
      this.touchLook.setFromEuler(this.lookEuler.set(this.lookPitch - DEFAULT_COCKPIT_PITCH, this.lookYaw, 0, 'YXZ'));
      this.rideCamera.quaternion.copy(this.chaseViewOrientation).multiply(this.touchLook).multiply(this.motionLook.rotation);
    }

    this.lastRideMode = this.cameraMode;
    this.lastRideU = u;
    return leadSample;
  }

  _placeCarOnSample(carMesh, sample) {
    // Basis: +X = binormal (right), +Y = normal (up), +Z = -tangent (backward, so -Z is forward!)
    const negT = sample.tangent.clone().negate();
    const rotMat = new THREE.Matrix4().makeBasis(sample.binormal, sample.normal, negT);
    carMesh.quaternion.setFromRotationMatrix(rotMat);
    carMesh.position.copy(sample.position);
  }

  render(dt = 1 / 60, isContinuousMotion = false) {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;

    // Advance subtle cellular membrane & cytosolic drift only during active rendered frames (respecting reduced motion)
    if (!this.quality.reducedMotion && dt > 0) {
      this.ambientElapsed += dt;
    }
    this.fitScenery?.advance?.(this.ambientElapsed, this.renderer.getPixelRatio(),
      this.renderer.xr.isPresenting || this.cameraMode !== 'orbit');

    const orbiting = !this.renderer.xr.isPresenting && this.cameraMode === 'orbit' && !!this.track;
    this.chaseMask.value = !this.renderer.xr.isPresenting && this.cameraMode === 'chase' ? 1 : 0;
    const sourcePreview = this.boarding && this.sourcePreview;
    const distant = orbiting && this.controls.getDistance() >= this.overviewDistance * 0.65;
    const metersPerPixel = orbiting
      ? 2 * this.controls.getDistance() * Math.tan(THREE.MathUtils.degToRad(this.orbitCamera.fov / 2)) / h : 0;
    this.chromosomeMap.visible = !sourcePreview && orbiting && this.track.chain.isChromosome && (this.boarding ||
      2 * RAIL_HALF_GAUGE / metersPerPixel < 2.8 ||
      (this.track.nRes >= 80 && this.controls.getDistance() >= this.overviewDistance * 0.82)
    );
    // Use the legible station rails from afar. Restore the detailed track as the
    // rider zooms in for a closer look, or returns to an on-board camera.
    this.previewRails.visible = this.boarding ? !sourcePreview : distant && !this.track.chain.isChromosome;
    this.trackGroup.visible = !this.boarding && !this.previewRails.visible && !this.chromosomeMap.visible;
    if (this.tieSystem?.usesStreaming) {
      const closeOrbit = orbiting && !this.boarding && !distant && !this.chromosomeMap.visible;
      this.tieSystem.updateNearField(this.lastRideU || 0, !this.boarding && (this.cameraMode !== 'orbit' || closeOrbit));
    }
    this.landmarksGroup.visible = !this.boarding && !distant;
    if (this.landmarksGroup.visible) {
      const cam = this.renderer.xr.isPresenting ? this.headsetCamera : orbiting ? this.orbitCamera : this.rideCamera;
      const eye = cam.getWorldPosition(this.signEye ??= new THREE.Vector3());
      // Gate signs stay on their arches. Only progress and cofactor labels fade.
      for (const obj of this.fadingSigns) {
        const distance = obj.position.distanceTo(eye);
        obj.material.opacity = THREE.MathUtils.smoothstep(distance, 1.6, 4) *
          (1 - THREE.MathUtils.smoothstep(distance, 12, 24));
        obj.visible = obj.material.opacity > .01;
      }
    }
    this.supportsGroup.visible = this.showSupports && !this.boarding && !distant;
    this.trainCoupler.visible = !this.boarding && this.leadCar.visible && this.trailCar.visible;
    this.cartLocator.visible = orbiting && !this.boarding;
    if (this.cartLocator.visible && !this.contactPair) {
      this.cartLocator.follow(this.track, this.lastRideU, this.leadCar.position, metersPerPixel);
    }

    this._updateShadowFrustum();

    if (this.renderer.xr.isPresenting) {
      this.renderer.render(this.scene, this.headsetCamera);
      return;
    }

    if (this.cameraMode !== 'orbit' && this.rideCamera.zoom !== this.targetRideZoom) {
      const zoom = THREE.MathUtils.damp(this.rideCamera.zoom, this.targetRideZoom, 14, dt);
      this.rideCamera.zoom = Math.abs(zoom - this.targetRideZoom) < 0.0001 ? this.targetRideZoom : zoom;
      this.stereoCamL.zoom = this.stereoCamR.zoom = this.rideCamera.zoom;
      this.rideCamera.updateProjectionMatrix();
      this.stereoCamL.updateProjectionMatrix();
      this.stereoCamR.updateProjectionMatrix();
    }

    if (this.cameraMode === 'stereo') {
      // Split-screen Stereoscopic VR Mode (works on any monitor or smartphone VR viewer!)
      this.rideCamera.updateMatrixWorld(true);
      const ipdHalf = 0.032; // 64 mm interpupillary distance

      const worldPos = new THREE.Vector3();
      const worldQuat = new THREE.Quaternion();
      this.rideCamera.getWorldPosition(worldPos);
      this.rideCamera.getWorldQuaternion(worldQuat);

      const rightVec = new THREE.Vector3(1, 0, 0).applyQuaternion(worldQuat);

      this.stereoCamL.position.copy(worldPos).addScaledVector(rightVec, -ipdHalf);
      this.stereoCamL.quaternion.copy(worldQuat);

      this.stereoCamR.position.copy(worldPos).addScaledVector(rightVec, +ipdHalf);
      this.stereoCamR.quaternion.copy(worldQuat);

      this.renderer.setScissorTest(true);

      this.renderer.setViewport(0, 0, w * 0.5, h);
      this.renderer.setScissor(0, 0, w * 0.5, h);
      this.renderer.render(this.scene, this.stereoCamL);

      this.renderer.setViewport(w * 0.5, 0, w * 0.5, h);
      this.renderer.setScissor(w * 0.5, 0, w * 0.5, h);
      this.renderer.render(this.scene, this.stereoCamR);

      this.renderer.setScissorTest(false);
      this.renderer.setViewport(0, 0, w, h);
    } else if (this.cameraMode === 'orbit') {
      this.controls.update(dt);
      if (this.cartLocator.visible && this.contactPair) {
        this.cartLocator.showPair(this.contactPair, this.orbitCamera, w, h);
      }
      const usePost = this.postPipeline && !this.boarding && !this.previewRails.visible && !this.chromosomeMap.visible;
      if (usePost) this.postPipeline.render(this.orbitCamera);
      else this.renderer.render(this.scene, this.orbitCamera);
    } else if (this.postPipeline) {
      this.postPipeline.render(this.rideCamera);
    } else {
      this.renderer.render(this.scene, this.rideCamera);
    }

    if (isContinuousMotion) {
      this.quality.recordFrame(dt, true);
    }
  }

  _rideViewport(w, h) {
    const box = id => document.getElementById(id)?.getBoundingClientRect();
    let left = 15, right = w - 15;
    let top = box('top-hud').bottom + 14;
    let bottom = box('bottom-scrubber').top - 14;
    const panel = box('control-panel');
    if (panel.width && panel.right < w * 0.65) left = panel.right + 14;
    // Frame beside overlay cards on desktop, above them on portrait phones.
    for (const id of ['ride-guide', 'contact-map']) {
      const card = box(id);
      if (!card || card.height <= 60) continue;
      if (card.top - top > Math.max(110, right - left - card.width)) {
        bottom = Math.min(bottom, card.top - (id === 'contact-map' ? 28 : 14));
      } else if (right - left - card.width > 80) {
        if (id === 'ride-guide') left = Math.max(left, card.right + 14);
        else right = Math.min(right, card.left - 14);
      }
    }
    const picker = box('btn-chromosome-picker');
    if (picker.height && picker.right > left) {
      if (right - picker.right > bottom - top) left = picker.right + 10;
      else if (bottom - picker.bottom > 100) top = picker.bottom + 8;
    }
    return { left, right, top, bottom, width: right - left, height: bottom - top };
  }

  frameParkOverview() {
    if (!this.parkCenter) return;
    const camera = this.orbitCamera;
    const w = this.container.clientWidth, h = this.container.clientHeight;
    const stage = this.boarding ? document.getElementById('park-stage').getBoundingClientRect() : this._rideViewport(w, h);
    if (stage.width <= 0 || stage.height <= 0) return;
    // Fit projected bounds in the free space between the title and the controls.
    // Show the barrel and the smaller globular folds broadside to the rider.
    const angles = {
      '1UBQ': [-.87, -.33, .36], '1EMA': [.55, -.20, -.81], '1CLL': [.98, -.20, .07],
      '1HK0': [.98, -.20, -.08], '1AOI': [-.42, -.33, -.85], '1TIM': [-.76, -.20, .62]
    };
    const angle = this.track.chain.isChromosome
      ? (!this.boarding && [.85, .65, .85]) : angles[this.structure.pdbId];
    const back = new THREE.Vector3(...(angle || [.72, -.23, 1])).normalize();
    const rotating = this.boarding && this.controls.autoRotate;
    if (rotating) back.setY(0.11).normalize();
    const right = new THREE.Vector3().crossVectors(camera.up, back).normalize();
    const up = new THREE.Vector3().crossVectors(back, right);
    const f = h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    const delta = new THREE.Vector3();
    let points = this.track.points;
    if (this.boarding) {
      if (this.sourcePreview) points = this.track.rawPoints;
    } else {
      if (this.showAtoms) points = points.concat(this.track.rawPoints);
      if (this.showOtherChains) points = points.concat(this.otherChainPoints);
    }
    const center = points === this.track.points ? this.parkCenter : new THREE.Box3().setFromPoints(points).getCenter(new THREE.Vector3());
    let distance = 12, cx = 0, cy = 0;
    if (rotating) distance = orbitDistance(points, center, back.y, f, stage.width, stage.height);
    for (let pass = 0; !rotating && pass < 4; pass++) {
      let xmin = Infinity, ymin = Infinity, xmax = -Infinity, ymax = -Infinity;
      for (const point of points) {
        delta.subVectors(point, center);
        const z = delta.dot(back);
        const x = delta.dot(right), y = delta.dot(up);
        if (!pass) {
          distance = Math.max(distance, z + f * 2.08 * Math.max(Math.abs(x) / stage.width, Math.abs(y) / stage.height));
        } else {
          const k = f / Math.max(1, distance - z);
          xmin = Math.min(xmin, x*k); xmax = Math.max(xmax, x*k);
          ymin = Math.min(ymin, y*k); ymax = Math.max(ymax, y*k);
        }
      }
      if (!pass) continue;
      cx = (xmax + xmin) / 2;
      cy = (ymax + ymin) / 2;
      if (pass < 3) distance *= 1 + 0.67 * (1.04 * Math.max((xmax-xmin)/stage.width, (ymax-ymin)/stage.height) - 1);
    }
    this.frames.invalidate();
    camera.setViewOffset(w, h, (w-stage.left-stage.right)/2 + cx, (h-stage.top-stage.bottom)/2 - cy, w, h);
    if (this.boarding) {
      for (const line of this.chromosomeMap.children) {
        const width = THREE.MathUtils.clamp(stage.width / (this.track.nRes < 500 ? 75 : 180), 2, 8);
        line.material.linewidth = line.material.vertexColors ? width : 1.6;
      }
    } else this.overviewDistance = distance;
    this.controls.maxDistance = Math.max(600, distance * 2);
    camera.far = Math.max(2500, this.controls.maxDistance + 4.5 * this.parkRadius);
    this.rideCamera.far = camera.far;
    this.stereoCamL.far = this.stereoCamR.far = camera.far;
    camera.updateProjectionMatrix();
    this.rideCamera.updateProjectionMatrix();
    this.stereoCamL.updateProjectionMatrix();
    this.stereoCamR.updateProjectionMatrix();
    this.controls.target.copy(center);
    camera.position.copy(center).addScaledVector(back, distance);
    this.controls.update();
  }

  onResize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h || this.renderer.xr.isPresenting) return;
    this.frames.invalidate();
    this.renderer.setSize(w, h);
    this.postPipeline?.resize(w, h, this.renderer.getPixelRatio());
    this.orbitCamera.aspect = w / h;
    if (this.cameraMode === 'orbit') this.frameParkOverview();
    else this.orbitCamera.updateProjectionMatrix();
    this.rideCamera.aspect = w / h;
    this.rideCamera.updateProjectionMatrix();
    this.stereoCamL.aspect = this.stereoCamR.aspect = w * .5 / h;
    this.stereoCamL.updateProjectionMatrix();
    this.stereoCamR.updateProjectionMatrix();
  }
}
