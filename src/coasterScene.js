import { CARTS, createCartMesh } from './rideVehicles.js';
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

export const RAIL_HALF_GAUGE = 0.48; // meters from track centerline to left/right rail
export const SPINE_DEPTH = 0.42;     // meters below centerline for heavy lower spine tube

const DEFAULT_COCKPIT_PITCH = -0.10;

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

// Fast single-mesh procedural vertex-colored tube extruded along precomputed track frames
function buildExtrudedRailGeometry(track, rings, colors, offsetSide, offsetUp, radius, radialSegs) {
  const { points, normals, binormals, closeLoop } = track;
  const M = rings ? rings.length : points.length;
  const ringCount = closeLoop ? M + 1 : M;
  const vertCount = ringCount * (radialSegs + 1);

  const positions = new Float32Array(vertCount * 3);
  const vNormals = new Float32Array(vertCount * 3);
  const vColors = new Float32Array(vertCount * 3);
  const IndexArray = vertCount > 65535 ? Uint32Array : Uint16Array;
  const indices = new IndexArray((ringCount - 1) * radialSegs * 6);
  let indexOffset = 0;

  const cosTable = new Float32Array(radialSegs + 1);
  const sinTable = new Float32Array(radialSegs + 1);
  for (let j = 0; j <= radialSegs; j++) {
    const a = (j / radialSegs) * Math.PI * 2;
    cosTable[j] = Math.cos(a);
    sinTable[j] = Math.sin(a);
  }

  const center = new THREE.Vector3();
  const radialDir = new THREE.Vector3();

  for (let r = 0; r < ringCount; r++) {
    const i = rings ? rings[r % M] : r % M;
    const p = points[i];
    const n = normals[i];
    const b = binormals[i];
    const col = colors[i];

    center.copy(p).addScaledVector(b, offsetSide).addScaledVector(n, offsetUp);

    for (let j = 0; j <= radialSegs; j++) {
      const idx = (r * (radialSegs + 1) + j) * 3;
      radialDir.copy(b).multiplyScalar(cosTable[j]).addScaledVector(n, sinTable[j]);

      positions[idx]     = center.x + radialDir.x * radius;
      positions[idx + 1] = center.y + radialDir.y * radius;
      positions[idx + 2] = center.z + radialDir.z * radius;

      vNormals[idx]     = radialDir.x;
      vNormals[idx + 1] = radialDir.y;
      vNormals[idx + 2] = radialDir.z;

      vColors[idx]     = col.r;
      vColors[idx + 1] = col.g;
      vColors[idx + 2] = col.b;
    }
  }

  for (let r = 0; r < ringCount - 1; r++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = r * (radialSegs + 1) + j;
      const b = (r + 1) * (radialSegs + 1) + j;
      const c = (r + 1) * (radialSegs + 1) + (j + 1);
      const d = r * (radialSegs + 1) + (j + 1);
      indices[indexOffset++] = a;
      indices[indexOffset++] = b;
      indices[indexOffset++] = d;
      indices[indexOffset++] = b;
      indices[indexOffset++] = c;
      indices[indexOffset++] = d;
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(vNormals, 3));
  geom.setAttribute('color', new THREE.BufferAttribute(vColors, 3));
  geom.setIndex(new THREE.BufferAttribute(indices, 1));
  return geom;
}

function makeTextBannerSprite(titleText, subText, accentHex = '#22d3ee') {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');

  // Rounded glass pill background
  ctx.fillStyle = 'rgba(10, 15, 30, 0.88)';
  ctx.strokeStyle = accentHex;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.roundRect(8, 8, 496, 144, 24);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = accentHex;
  ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(titleText, 256, 66, 456);

  ctx.fillStyle = '#e2e8f0';
  ctx.font = '600 24px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(subText, 256, 114, 456);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(4.8, 1.5, 1);
  return sprite;
}

export class CoasterWorld {
  constructor(container, theme = 'night') {
    this.container = container;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.xr.enabled = true;
    // The cart rig is already at eye level. A seated local space uses the initial head pose as its origin.
    this.renderer.xr.setReferenceSpaceType('local');
    this.xrTransitionPending = false;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    // Main camera + OrbitControls for Park Overview mode
    this.orbitCamera = new THREE.PerspectiveCamera(62, container.clientWidth / container.clientHeight, 0.1, 2500);
    this.orbitCamera.position.set(45, 38, 55);

    // Cockpit / Chase camera mounted or driven dynamically
    this.rideCamera = new THREE.PerspectiveCamera(76, container.clientWidth / container.clientHeight, 0.08, 2500);

    // Stereo VR left/right eye sub-cameras (for Cardboard / Split-Screen Stereo VR in any browser!)
    this.stereoCamL = new THREE.PerspectiveCamera(82, (container.clientWidth * 0.5) / container.clientHeight, 0.08, 2500);
    this.stereoCamR = new THREE.PerspectiveCamera(82, (container.clientWidth * 0.5) / container.clientHeight, 0.08, 2500);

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
    this.scene.add(this.chromosomeMap, this.cartLocator);
    this.molecularGroup = new THREE.Group();
    this.supportsGroup = new THREE.Group();
    this.landmarksGroup = new THREE.Group();
    this.scene.add(this.envGroup, this.trackGroup, this.molecularGroup, this.supportsGroup, this.landmarksGroup);

    // 2-Car Coaster Train + WebXR Rider Rig
    this.leadCar = new THREE.Group();
    this.trailCar = new THREE.Group();
    this.leadBody = new THREE.Group();
    this.trailBody = new THREE.Group();
    this.leadCar.add(this.leadBody);
    this.trailCar.add(this.trailBody);
    this.setCart(new URLSearchParams(location.search).get('cart'));
    this.previewRails = new THREE.Group();
    this.scene.add(this.previewRails);
    this.scene.add(this.leadCar, this.trailCar);

    // Headlight spotlight mounted to leadCar
    this.headlight = new THREE.SpotLight('#fef9c3', 45, 75, Math.PI / 4.2, 0.45, 1.2);
    this.headlight.position.set(0, 0.45, -1.5);
    this.headlightTarget = new THREE.Object3D();
    this.headlightTarget.position.set(0, -0.3, -14);
    this.leadCar.add(this.headlight, this.headlightTarget);
    this.headlight.target = this.headlightTarget;

    // WebXR Camera Rig inside Lead Car seat!
    this.xrRig = new THREE.Group();
    this.seatOffset = new THREE.Vector3(0, 1.12, -0.10);
    this.seatOrientation = new THREE.Quaternion();
    this.chasePosition = new THREE.Vector3();
    this.chaseOrientation = new THREE.Quaternion();
    this.chaseViewOrientation = new THREE.Quaternion();
    this.chaseStepPosition = new THREE.Vector3();
    this.chaseStepOrientation = new THREE.Quaternion();
    this.chasePitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.32);
    this.xrRig.position.copy(this.seatOffset);
    this.leadCar.add(this.xrRig);
    // WebXR writes the headset pose into the camera it renders. Keep it on the seat in every desktop mode.
    this.headsetCamera = this.rideCamera.clone();
    this.xrRig.add(this.rideCamera, this.headsetCamera);

    this.cameraMode = 'cockpit'; // 'cockpit' | 'chase' | 'orbit' | 'stereo'
    this.theme = theme;
    this.colorMode = 'ss';       // 'ss' | 'rainbow' | 'hydro' | 'bfactor'
    this.showAtoms = true;
    this.showSupports = true;
    this.showOtherChains = true;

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
      if (obj.isInstancedMesh) obj.dispose();
    });
    group.clear();
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) {
      material.map?.dispose();
      material.dispose();
    }
  }

  _buildEnvironment() {
    this._disposeGroup(this.envGroup);
    this.fitScenery = installScenery(this.theme, this.scene, this.envGroup, this.headlight);
    this.frames.environmentChanged();
    if (this.fitScenery) {
      if (this.parkCenter) this.fitScenery(this.parkCenter, this.parkRadius);
      return;
    }

    if (this.theme === 'black') {
      this.scene.background = new THREE.Color(0x000000);
      this.scene.fog = null;
      const fill = new THREE.HemisphereLight('#ffffff', '#9aa9b8', 1.45);
      const key = new THREE.DirectionalLight('#ffffff', 1.9);
      key.position.set(70, 100, 65);
      this.envGroup.add(fill, key);
      this.headlight.intensity = 16;
    } else if (this.theme === 'day') {
      this.scene.background = new THREE.Color('#7dd3fc');
      this.scene.fog = new THREE.FogExp2('#bae6fd', 0.0018);

      const hemi = new THREE.HemisphereLight('#ffffff', '#86efac', 1.25);
      const sun = new THREE.DirectionalLight('#fffbeb', 2.2);
      sun.position.set(80, 140, 60);
      this.envGroup.add(hemi, sun);

      const ground = new THREE.Mesh(
        new THREE.CircleGeometry(650, 64),
        new THREE.MeshStandardMaterial({ color: '#15803d', roughness: 0.9, metalness: 0.05 })
      );
      ground.rotation.x = -Math.PI / 2;
      this.envGroup.add(ground);

      const grid = new THREE.GridHelper(500, 50, '#22c55e', '#166534');
      grid.position.y = 0.04;
      this.envGroup.add(grid);
      this.headlight.intensity = 5;
    } else if (this.theme === 'lab') {
      this.scene.background = new THREE.Color('#0f172a');
      this.scene.fog = new THREE.FogExp2('#0f172a', 0.0015);

      const hemi = new THREE.HemisphereLight('#e2e8f0', '#1e293b', 1.1);
      const dir1 = new THREE.DirectionalLight('#ffffff', 1.6);
      dir1.position.set(60, 110, 80);
      const dir2 = new THREE.DirectionalLight('#38bdf8', 0.8);
      dir2.position.set(-70, 50, -60);
      this.envGroup.add(hemi, dir1, dir2);

      const grid = new THREE.GridHelper(500, 60, '#334155', '#1e293b');
      grid.position.y = 0.02;
      this.envGroup.add(grid);
      this.headlight.intensity = 18;
    } else {
      // 'night' — Bioluminescent Molecular Theme Park!
      this.scene.background = new THREE.Color('#050816');
      this.scene.fog = new THREE.FogExp2('#050816', 0.0019);

      const hemi = new THREE.HemisphereLight('#60a5fa', '#0f172a', 0.85);
      const moon = new THREE.DirectionalLight('#c7d2fe', 1.25);
      moon.position.set(70, 130, 50);
      const accent = new THREE.DirectionalLight('#ec4899', 0.55);
      accent.position.set(-80, 40, -70);
      this.envGroup.add(hemi, moon, accent);

      // Reflective dark park plaza + neon cyan grid
      const ground = new THREE.Mesh(
        new THREE.CircleGeometry(650, 64),
        new THREE.MeshStandardMaterial({ color: '#080d1f', roughness: 0.35, metalness: 0.65 })
      );
      ground.rotation.x = -Math.PI / 2;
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
    this.structure = structure;
    this.track = track;
    this.contactPair = null;
    this.seatFrames = buildSeatFrames(track);
    this.lastRideMode = null;

    this._disposeGroup(this.previewRails);
    this._disposeGroup(this.trackGroup);
    this._disposeGroup(this.chromosomeMap);
    this._disposeGroup(this.molecularGroup);
    this._disposeGroup(this.supportsGroup);
    this._disposeGroup(this.landmarksGroup);

    const colors = this._computeSampleColors(track);
    if (track.chain.isChromosome) this._buildChromosomeMap(track, colors);
    const { points, tangents, normals, binormals, M, ds } = track;

    // 1. Extrude Left Rail, Right Rail, and Lower Spine Tube
    const railMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      metalness: 0.68,
      roughness: 0.24
    });
    const spineMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      metalness: 0.55,
      roughness: 0.35
    });

    const rings = chromosomeRailRings(track);
    const radialSegs = track.chain.isChromosome && M > 8192 ? 6 : 8;
    const leftGeom = buildExtrudedRailGeometry(track, rings, colors, -RAIL_HALF_GAUGE, 0, 0.068, radialSegs);
    const rightGeom = buildExtrudedRailGeometry(track, rings, colors, +RAIL_HALF_GAUGE, 0, 0.068, radialSegs);
    const spineGeom = buildExtrudedRailGeometry(track, rings, colors, 0, -SPINE_DEPTH, 0.125, radialSegs);

    this.trackGroup.add(
      new THREE.Mesh(leftGeom, railMat),
      new THREE.Mesh(rightGeom, railMat),
      new THREE.Mesh(spineGeom, spineMat)
    );

    // 2. Instanced Steel Cross-Ties (Sleepers & V-ribs connecting Spine -> Left & Right Rails)
    const minimumStep = track.chain.isChromosome ? Math.ceil(M / 4800) : 1;
    const tieStep = Math.max(minimumStep, Math.round(1.05 / ds));
    const tieIndices = [];
    for (let i = 0; i < M; i += tieStep) tieIndices.push(i);

    const denseChromosome = track.chain.isChromosome && track.nRes > 1000;
    const crossbarGeom = new THREE.CylinderGeometry(0.036, 0.036, RAIL_HALF_GAUGE * 2, 6, 1, denseChromosome);
    crossbarGeom.rotateZ(Math.PI / 2); // aligned along X (binormal)
    const strutLen = Math.hypot(RAIL_HALF_GAUGE, SPINE_DEPTH);
    const strutAngle = Math.atan2(SPINE_DEPTH, RAIL_HALF_GAUGE);
    const tieMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', metalness: 0.6, roughness: 0.35 });

    const crossInst = new THREE.InstancedMesh(crossbarGeom, tieMat, tieIndices.length);
    const strutGeom = new THREE.CylinderGeometry(0.032, 0.032, strutLen, 6, 1, denseChromosome);
    strutGeom.rotateZ(Math.PI / 2);
    const strutLInst = new THREE.InstancedMesh(strutGeom, tieMat, tieIndices.length);
    const strutRInst = new THREE.InstancedMesh(strutGeom, tieMat, tieIndices.length);

    const basisMat = new THREE.Matrix4();
    const localRotL = new THREE.Matrix4().makeRotationZ(-strutAngle);
    const localRotR = new THREE.Matrix4().makeRotationZ(+strutAngle);
    const tmpMat = new THREE.Matrix4();
    const posTmp = new THREE.Vector3();

    tieIndices.forEach((idx, k) => {
      const p = points[idx];
      const t = tangents[idx];
      const n = normals[idx];
      const b = binormals[idx];

      // Basis: X = b, Y = n, Z = -t (right-handed!)
      const negT = t.clone().negate();
      basisMat.makeBasis(b, n, negT);

      // Top horizontal tie slightly below rail top
      posTmp.copy(p).addScaledVector(n, -0.03);
      basisMat.setPosition(posTmp);
      crossInst.setMatrixAt(k, basisMat);

      // Left V-strut midpoint: (-RAIL_HALF_GAUGE/2, -SPINE_DEPTH/2)
      tmpMat.copy(basisMat).multiply(localRotL);
      posTmp.copy(p).addScaledVector(b, -RAIL_HALF_GAUGE * 0.5).addScaledVector(n, -SPINE_DEPTH * 0.5);
      tmpMat.setPosition(posTmp);
      strutLInst.setMatrixAt(k, tmpMat);

      // Right V-strut midpoint: (+RAIL_HALF_GAUGE/2, -SPINE_DEPTH/2)
      tmpMat.copy(basisMat).multiply(localRotR);
      posTmp.copy(p).addScaledVector(b, +RAIL_HALF_GAUGE * 0.5).addScaledVector(n, -SPINE_DEPTH * 0.5);
      tmpMat.setPosition(posTmp);
      strutRInst.setMatrixAt(k, tmpMat);
    });

    crossInst.instanceMatrix.needsUpdate = true;
    strutLInst.instanceMatrix.needsUpdate = true;
    strutRInst.instanceMatrix.needsUpdate = true;
    this.trackGroup.add(crossInst, strutLInst, strutRInst);

    // 3. Support Columns dropping cleanly to y = 0 (collision-checked against lower track passes!)
    if (!track.chain.isChromosome) {
      // Slightly widen the rails at a distance so their shape and colors stay legible.
      const enamel = new THREE.ShaderMaterial({
        vertexColors: true,
        toneMapped: false,
        vertexShader: `
          varying vec3 tint;
          varying vec3 n;
          varying vec3 eye;
          void main() {
            tint = color;
            n = normalMatrix * normal;
            vec4 view = modelViewMatrix * vec4(position, 1.);
            eye = -view.xyz;
            gl_Position = projectionMatrix * view;
          }`,
        fragmentShader: `
          varying vec3 tint;
          varying vec3 n;
          varying vec3 eye;
          void main() {
            vec3 N = normalize(n);
            vec3 E = normalize(eye);
            float shine = pow(max(dot(N, normalize(E + vec3(-.4, .83, .35))), 0.), 16.);
            float rim = pow(1. - abs(dot(N, E)), 3.);
            float diffuse = .73 + .52 * dot(N, vec3(-.37, .76, .52));
            gl_FragColor = vec4(tint * (diffuse + .8 * rim) + .48 * shine + .18 * rim, 1.);
            #include <colorspace_fragment>
          }`
      });
      for (const side of [-0.67, 0.67]) {
        const geometry = buildExtrudedRailGeometry(track, rings, colors, side, 0, 0.205, 8);
        this.previewRails.add(new THREE.Mesh(geometry, enamel));
      }
      const ties = new THREE.InstancedMesh(new THREE.BoxGeometry(1.46, 0.13, 0.2),
        new THREE.MeshBasicMaterial({ toneMapped: false, fog: false, color: 0xc6c6ce }), tieIndices.length);
      tieIndices.forEach((i, k) => {
        ties.setMatrixAt(k, basisMat.makeBasis(binormals[i], normals[i], posTmp.copy(tangents[i]).negate()).setPosition(points[i]));
        ties.setColorAt(k, colors[i]);
      });
      this.previewRails.add(ties);
    }
    this._buildSupportColumns(track);

    // 4. Molecular Authenticity Layer (True CA Spheres + Ghost Backbone + Background Chains + Glowing Ligands)
    this._buildMolecularLayer(structure, track);

    // 5. Station Gates (N-TER, C-TER) & Residue Milestone Signs
    this._buildLandmarks(track);

    // Frame OrbitControls nicely around the protein park
    const box = new THREE.Box3().setFromPoints(points);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const radius = Math.max(size.x, size.y, size.z) * 0.65;
    this.parkCenter = center;
    this.parkRadius = radius;
    this.fitScenery?.(center, radius);
    this.controls.target.copy(center);

    this.applyVisibilityFlags();
  }

  _buildChromosomeMap(track, colors) {
    // Store a solid color per segment so adjacent subcompartments keep a sharp boundary.
    const path = [], palette = [], lift = [];
    const count = track.closeLoop ? track.M : track.M - 1;
    for (let i = 0; i < count; i++) {
      const next = (i + 1) % track.M;
      const isReturn = track.sampleMeta[i].isLift;
      const coords = isReturn ? lift : path;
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
      this.chromosomeMap.add(new LineSegments2(geometry, material));
    }
  }

  _buildSupportColumns(track) {
    const { points, normals, M, ds } = track;
    const pillarStep = Math.max(12, Math.round(26.0 / ds));
    const pillarLocations = [];

    for (let i = 0; i < M; i += pillarStep) {
      const anchor = points[i].clone().addScaledVector(normals[i], -SPINE_DEPTH);
      if (anchor.y < 1.2 || anchor.y > 95) continue;

      // Check that vertical cylinder at (anchor.x, anchor.z) from y=0..anchor.y-1.5 doesn't clip another track segment!
      let blocked = false;
      for (let j = 0; j < M; j += 4) {
        if (Math.abs(j - i) < 18) continue;
        const pj = points[j];
        if (pj.y < anchor.y - 1.2) {
          const dx = pj.x - anchor.x;
          const dz = pj.z - anchor.z;
          if (dx * dx + dz * dz < 4.8) { // 2.2m horizontal safety clearance around lower tracks!
            blocked = true;
            break;
          }
        }
      }
      if (!blocked) {
        pillarLocations.push(anchor);
      }
    }

    if (pillarLocations.length === 0) return;

    const colGeom = new THREE.CylinderGeometry(0.16, 0.24, 1.0, 10);
    const colMat = new THREE.MeshStandardMaterial({
      color: '#334155',
      metalness: 0.7,
      roughness: 0.35,
      transparent: true,
      opacity: 0.85
    });
    const footGeom = new THREE.CylinderGeometry(0.65, 0.8, 0.35, 12);
    const footMat = new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.5, roughness: 0.5 });

    const colInst = new THREE.InstancedMesh(colGeom, colMat, pillarLocations.length);
    const footInst = new THREE.InstancedMesh(footGeom, footMat, pillarLocations.length);

    const mat = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();

    pillarLocations.forEach((anchor, idx) => {
      const h = anchor.y;
      pos.set(anchor.x, h * 0.5, anchor.z);
      scale.set(1, h, 1);
      mat.compose(pos, quat, scale);
      colInst.setMatrixAt(idx, mat);

      pos.set(anchor.x, 0.175, anchor.z);
      scale.set(1, 1, 1);
      mat.compose(pos, quat, scale);
      footInst.setMatrixAt(idx, mat);
    });

    colInst.instanceMatrix.needsUpdate = true;
    footInst.instanceMatrix.needsUpdate = true;
    this.supportsGroup.add(colInst, footInst);
  }

  _buildMolecularLayer(structure, track) {
    // A. Exact atomic CA/C4' spheres + translucent backbone trace for the active coaster chain
    const { rawPoints, residues } = track;
    const isChromosome = track.chain.isChromosome;
    const segments = isChromosome && rawPoints.length > 500 ? 6 : 12;
    const sphereGeom = new THREE.SphereGeometry(0.32, segments, segments === 6 ? 4 : segments);
    const sphereMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      metalness: 0.25,
      roughness: 0.3
    });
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
    // A coarsely sampled interpolated tube through them creates spurious chords
    // across the smoothed ride, especially for whole chromosomes.
    if (!isChromosome && rawPoints.length >= 2) {
      const rawCurve = new THREE.CatmullRomCurve3(rawPoints, false, 'centripetal');
      const ghostTube = new THREE.Mesh(
        new THREE.TubeGeometry(rawCurve, Math.min(1200, rawPoints.length * 6), 0.14, 8, false),
        new THREE.MeshStandardMaterial({
          color: '#94a3b8',
          transparent: true,
          opacity: 0.32,
          roughness: 0.3,
          metalness: 0.2
        })
      );
      ghostTube.name = 'activeAtoms';
      this.molecularGroup.add(ghostTube);
    }

    // B. Other polymer chains in multi-chain complexes (e.g. Histone octamer in 1AOI, dimer partner in 1TIM!)
    this.otherChainPoints = [];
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
        new THREE.TubeGeometry(chCurve, Math.min(900, pts.length * 5), ch.isNucleic ? 0.55 : 0.42, 10, false),
        new THREE.MeshPhysicalMaterial({
          color: colHex,
          transparent: true,
          opacity: 0.48,
          roughness: 0.25,
          metalness: 0.15
        })
      );
      tubeMesh.name = 'otherChains';
      this.molecularGroup.add(tubeMesh);
    });

    if (isChromosome) return;

    // C. Glowing Cofactors, Chromophores & Metal Ions (HEM, CRO, CA, MN, ZN, FE)
    let lightsAdded = 0;
    for (const lig of structure.ligands) {
      const isHeroCofactor = ['HEM', 'HEC', 'CRO', 'ATP', 'GTP', 'FAD', 'NAD'].includes(lig.resName);
      const isIon = lig.atoms.length === 1;
      const atomRadius = isIon ? 0.85 : (isHeroCofactor ? 0.38 : 0.28);

      const ligCenter = new THREE.Vector3();
      for (const a of lig.atoms) {
        const wPt = track.toWorld(a);
        ligCenter.add(wPt);
        const hex = lig.resName === 'CRO'
          ? '#10b981'
          : (ELEMENT_COLORS[a.element] || (isHeroCofactor ? '#f43f5e' : '#38bdf8'));

        const atomMesh = new THREE.Mesh(
          new THREE.SphereGeometry(atomRadius, 14, 14),
          new THREE.MeshStandardMaterial({
            color: hex,
            emissive: hex,
            emissiveIntensity: isHeroCofactor || isIon ? 0.85 : 0.35,
            roughness: 0.2,
            metalness: 0.3
          })
        );
        atomMesh.position.copy(wPt);
        this.landmarksGroup.add(atomMesh);
      }
      ligCenter.divideScalar(lig.atoms.length);

      if ((isHeroCofactor || isIon) && lightsAdded < 4) {
        const lightHex = lig.resName === 'CRO' ? '#10b981' : (lig.resName.startsWith('HE') ? '#fb7185' : '#4ade80');
        const ptLight = new THREE.PointLight(lightHex, isHeroCofactor ? 35 : 14, 45, 1.4);
        ptLight.position.copy(ligCenter);
        this.landmarksGroup.add(ptLight);

        const label = makeTextBannerSprite(
          lig.resName === 'CRO' ? 'GFP CHROMOPHORE (CRO)' : `COFACTOR ${lig.resName}`,
          `Chain ${lig.chain} • Res ${lig.resSeq}`,
          lightHex
        );
        label.position.copy(ligCenter).add(new THREE.Vector3(0, 2.6, 0));
        label.scale.set(3.8, 1.2, 1);
        this.landmarksGroup.add(label);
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
            new THREE.CylinderGeometry(0.11, 0.11, dist, 8),
            new THREE.MeshStandardMaterial({ color: '#facc15', emissive: '#eab308', emissiveIntensity: 0.7 })
          );
          cable.position.copy(mid);
          cable.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3().subVectors(p2, p1).normalize());
          this.landmarksGroup.add(cable);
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
    this._addTrackGate(startSample, isChromosome ? 'CHROMOSOME START' : 'START • N-TERMINUS', startSubtitle, '#22c55e');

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
    const endSubtitle = isChromosome ? genomicInterval(lastRes) : `${lastRes.resName} ${lastRes.resSeq} (${nRes} residues)`;
    this._addTrackGate(endSample, isChromosome ? 'CHROMOSOME END' : 'FINISH • C-TERMINUS', endSubtitle, '#f43f5e');

    // Use at most a dozen chromosomal milestones, including on chromosome-wide models.
    const stepRes = isChromosome ? Math.max(1, Math.ceil(nRes / 12)) : (nRes > 180 ? 30 : 20);
    const endMargin = isChromosome ? stepRes : 10;
    let bestI = 0;
    for (let rIdx = stepRes; rIdx < nRes - endMargin; rIdx += stepRes) {
      // Genomic and residue indices are ordered on the outward track; skip the return arch.
      while (bestI < cSampleIdx &&
          Math.abs(track.sampleMeta[bestI + 1].resFloat - rIdx) <= Math.abs(track.sampleMeta[bestI].resFloat - rIdx)) {
        bestI++;
      }
      const res = residues[rIdx];
      let sign;
      if (isChromosome) {
        const type = res.compartment;
        const subtitle = type && type !== 'NA' ? `Compartment ${type}` : 'Unannotated';
        sign = makeTextBannerSprite(genomicInterval(res), subtitle, compartmentColor(type));
      } else {
        const accent = res.ss === 'HELIX' ? '#ff3d8b' : (res.ss === 'SHEET' ? '#ffb703' : '#22d3ee');
        sign = makeTextBannerSprite(`${res.resName} ${res.resSeq}`, res.ss === 'HELIX' ? 'α-Helix' : (res.ss === 'SHEET' ? 'β-Strand' : 'Loop / Turn'), accent);
      }
      const pos = track.points[bestI].clone()
        .addScaledVector(track.normals[bestI], 2.5)
        .addScaledVector(track.binormals[bestI], 2.1);
      sign.position.copy(pos);
      sign.scale.set(3.2, 1.0, 1);
      this.landmarksGroup.add(sign);
    }
  }

  _addTrackGate(sample, title, subtitle, colorHex) {
    const gate = new THREE.Group();
    const negT = sample.tangent.clone().negate();
    const basis = new THREE.Matrix4().makeBasis(sample.binormal, sample.normal, negT);
    gate.quaternion.setFromRotationMatrix(basis);
    gate.position.copy(sample.position);

    const archTor = new THREE.Mesh(
      new THREE.TorusGeometry(1.75, 0.11, 12, 32, Math.PI),
      new THREE.MeshStandardMaterial({ color: colorHex, emissive: colorHex, emissiveIntensity: 0.75 })
    );
    gate.add(archTor);

    const banner = makeTextBannerSprite(title, subtitle, colorHex);
    banner.position.set(0, 2.65, 0);
    gate.add(banner);

    this.landmarksGroup.add(gate);
  }

  applyVisibilityFlags() {
    this.frames.invalidate();
    this.previewRails.visible = this.boarding && !this.sourcePreview;
    this.leadCar.visible = this.landmarksGroup.visible = this.molecularGroup.visible = !this.boarding;
    this.supportsGroup.visible = this.showSupports && !this.boarding;
    this.trailCar.visible = !this.boarding;
    for (const child of this.molecularGroup.children) {
      if (child.name === 'activeAtoms') child.visible = this.showAtoms;
      if (child.name === 'otherChains') child.visible = this.showOtherChains;
    }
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

    // Keep the desktop view ready for the frame after the headset session ends.
    if (this.cameraMode === 'cockpit' || this.cameraMode === 'stereo') {
      if (this.rideCamera.parent !== this.xrRig) {
        this.xrRig.add(this.rideCamera);
      }
      this.rideCamera.position.set(0, 0, 0);
      this.rideCamera.quaternion.setFromEuler(this.lookEuler.set(this.lookPitch, this.lookYaw, 0, 'YXZ'));
      this.rideCamera.quaternion.multiply(this.motionLook.rotation);
    } else if (this.cameraMode === 'chase') {
      if (this.rideCamera.parent !== this.scene) {
        this.scene.add(this.rideCamera);
      }
      this.chaseStepPosition.copy(this.chasePosition);
      this.chaseStepOrientation.copy(this.chaseOrientation);
      // Aim at the lead car from the rear car's heading. Looking ahead from the
      // front seat puts the camera behind the rails on tight helix loops.
      sampleSeatFrame(this.track, this.seatFrames, uTrail, this.chaseOrientation, 0);
      this.chasePosition.set(0, 3.1, 5.8).applyQuaternion(this.chaseOrientation).add(leadSample.position);
      this.chaseOrientation.multiply(this.chasePitch);
      if (this.lastRideMode !== 'chase' || (dt <= 0 && u !== this.lastRideU)) {
        this.rideCamera.position.copy(this.chasePosition);
        this.chaseViewOrientation.copy(this.chaseOrientation);
      } else if (dt > 0) {
        // Integrate exponential damping over the movement of the target during this frame.
        const elapsed = dt / 0.12;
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

  render(dt = 1 / 60) {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;

    const orbiting = !this.renderer.xr.isPresenting && this.cameraMode === 'orbit' && !!this.track;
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
    this.landmarksGroup.visible = !this.boarding && !distant;
    this.supportsGroup.visible = this.showSupports && !this.boarding && !distant;
    this.cartLocator.visible = orbiting && !this.boarding;
    if (this.cartLocator.visible && !this.contactPair) {
      this.cartLocator.follow(this.track, this.lastRideU, this.leadCar.position, metersPerPixel);
    }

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
      this.renderer.render(this.scene, this.orbitCamera);
    } else {
      this.renderer.render(this.scene, this.rideCamera);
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
    camera.far = Math.max(2500, this.controls.maxDistance + 2 * this.parkRadius);
    camera.updateProjectionMatrix();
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
