import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { sampleTrackAtU } from './coasterMath.js';

// Extrudes a tubular steel rail or spine along precomputed Bishop/banked track frames,
// emitting (u = circumferential angle 0..1, v = cumulative arc length in meters)
// for dual-finish brushed-steel running strips, butt-weld seams, and self-occlusion.
export function buildExtrudedRailGeometry(track, rings, colors, offsetSide, offsetUp, radius, radialSegs) {
  const { points, normals, binormals, closeLoop } = track;
  const M = rings ? rings.length : points.length;
  const ringCount = closeLoop ? M + 1 : M;
  const vertCount = ringCount * (radialSegs + 1);

  const positions = new Float32Array(vertCount * 3);
  const vNormals = new Float32Array(vertCount * 3);
  const vColors = new Float32Array(vertCount * 3);
  const vUvs = new Float32Array(vertCount * 2);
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
  const prevCenter = new THREE.Vector3();
  const radialDir = new THREE.Vector3();
  let arcMeters = 0;

  for (let r = 0; r < ringCount; r++) {
    const i = rings ? rings[r % M] : r % M;
    const p = points[i];
    const n = normals[i];
    const b = binormals[i];
    const col = colors[i];

    center.copy(p).addScaledVector(b, offsetSide).addScaledVector(n, offsetUp);
    if (r > 0) arcMeters += center.distanceTo(prevCenter);
    prevCenter.copy(center);

    for (let j = 0; j <= radialSegs; j++) {
      const vIdx = r * (radialSegs + 1) + j;
      const idx = vIdx * 3;
      const uvIdx = vIdx * 2;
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

      vUvs[uvIdx]     = j / radialSegs;
      vUvs[uvIdx + 1] = arcMeters;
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
  geom.setAttribute('uv', new THREE.BufferAttribute(vUvs, 2));
  geom.setIndex(new THREE.BufferAttribute(indices, 1));
  return geom;
}

// Physically based clearcoat structural enamel rail material with burnished bare-steel
// wheel contact strips, longitudinal brushed micro-grain, weld joints, and underside AO.
export function createPBRRailMaterial({ isSpine = false, railSide = 0 } = {}) {
  const mat = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    metalness: isSpine ? 0.56 : 0.64,
    roughness: isSpine ? 0.28 : 0.21,
    clearcoat: isSpine ? 0.55 : 0.78,
    clearcoatRoughness: 0.13,
    reflectivity: 0.95,
    envMapIntensity: isSpine ? 1.15 : 1.35
  });

  mat.customProgramCacheKey = () => `foldpark-rail-${isSpine ? 'spine' : railSide}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uIsSpine = { value: isSpine ? 1.0 : 0.0 };
    shader.uniforms.uRailSide = { value: railSide };

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vRailUv;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvRailUv = uv;');

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vRailUv;
        uniform float uIsSpine;
        uniform float uRailSide;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float railAng = vRailUv.x * 6.2831853;
        float upDot = sin(railAng);
        float outDot = cos(railAng) * uRailSide;

        // Cylindrical self-occlusion on the lower shadow side toward the cross-ties
        float tubeAo = mix(0.76, 1.03, smoothstep(-0.95, 0.45, upDot));

        // Precision butt-weld ring seam every 5.5 meters along the tubular steel
        float weldPhase = abs(fract(vRailUv.y / 5.5 + 0.5) - 0.5) * 5.5;
        float weldGroove = 1.0 - 0.22 * exp(-weldPhase * weldPhase / 0.00045);

        float vWearStrip = 0.0;
        if (uIsSpine < 0.5) {
          // Top road-wheel contact crown + outer guide-wheel contact band
          float topWear = smoothstep(0.72, 0.93, upDot);
          float sideWear = smoothstep(0.78, 0.95, outDot) * 0.68;
          vWearStrip = clamp(max(topWear, sideWear), 0.0, 1.0);
          float brushGrain = 0.95 + 0.05 * sin(vRailUv.y * 62.0 + railAng * 28.0);
          vec3 bareSteel = mix(diffuseColor.rgb, vec3(0.88, 0.92, 0.97), 0.76) * brushGrain;
          diffuseColor.rgb = mix(diffuseColor.rgb, bareSteel, vWearStrip);
        }
        diffuseColor.rgb *= tubeAo * weldGroove;`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        if (uIsSpine < 0.5) {
          float rAng = vRailUv.x * 6.2831853;
          float rWear = max(smoothstep(0.72, 0.93, sin(rAng)), smoothstep(0.78, 0.95, cos(rAng) * uRailSide) * 0.68);
          float grainRough = 0.025 * sin(vRailUv.y * 88.0 + rAng * 22.0);
          roughnessFactor = clamp(mix(roughnessFactor, 0.115 + grainRough, rWear), 0.07, 0.55);
        }`
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
        if (uIsSpine < 0.5) {
          float mAng = vRailUv.x * 6.2831853;
          float mWear = max(smoothstep(0.72, 0.93, sin(mAng)), smoothstep(0.78, 0.95, cos(mAng) * uRailSide) * 0.68);
          metalnessFactor = mix(metalnessFactor, 0.96, mWear);
        }`
      );
  };

  return mat;
}

// Helper to tint & bake ambient occlusion into a sub-geometry before merging into a single draw call.
function paintSubGeometry(geom, hexColor, aoTop = 1.0, aoBottom = 0.78) {
  const g = geom.index ? geom.toNonIndexed() : geom.clone();
  g.deleteAttribute('uv');
  const pos = g.getAttribute('position');
  const norm = g.getAttribute('normal');
  const base = new THREE.Color(hexColor);
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const ny = norm ? norm.getY(i) : 0;
    const shade = THREE.MathUtils.lerp(aoBottom, aoTop, THREE.MathUtils.clamp(ny * 0.5 + 0.5, 0, 1));
    colors[i * 3]     = base.r * shade;
    colors[i * 3 + 1] = base.g * shade;
    colors[i * 3 + 2] = base.b * shade;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

// Builds ONE merged structural steel tie assembly in track cross-section coordinates:
// X = binormal (±gauge at left/right rail centers), Y = normal (0 at rail centers, -spineDepth at spine center), Z = -tangent.
// Rail shoes cradle the inner-lower quadrant of each rail so road, side-guide, and up-stop bogie wheels clear 100%.
export function createDetailedTieGeometry(gauge = 0.48, spineDepth = 0.42, detail = 'ultra') {
  const parts = [];
  const ultra = detail === 'ultra';

  const steelFlange = '#96aac2';
  const steelWeb = '#2b3a52';
  const gunmetal = '#1d283a';
  const fastenerChrome = '#f4f8ff';
  const conduitDark = '#131c2e';

  function pushPart(geom, hex, matrix = null, aoTop = 1.02, aoBot = 0.76) {
    if (matrix) geom.applyMatrix4(matrix);
    parts.push(paintSubGeometry(geom, hex, aoTop, aoBot));
    geom.dispose();
  }

  const m = new THREE.Matrix4();
  const rotZ = (a) => new THREE.Matrix4().makeRotationZ(a);
  const rotX = (a) => new THREE.Matrix4().makeRotationX(a);

  // 1. Horizontal I-Beam Cross-Tie just below rail plane (Y = -0.056)
  const crossSpan = (gauge - 0.042) * 2;
  // Top & bottom flanges
  pushPart(new THREE.BoxGeometry(crossSpan, 0.018, 0.088), steelFlange, m.makeTranslation(0, -0.036, 0));
  pushPart(new THREE.BoxGeometry(crossSpan * 0.96, 0.016, 0.084), steelFlange, m.makeTranslation(0, -0.078, 0));
  // Recessed dark structural web
  pushPart(new THREE.BoxGeometry(crossSpan * 0.98, 0.032, 0.038), steelWeb, m.makeTranslation(0, -0.057, 0), 0.86, 0.68);

  // Center track sensor / LSM spline plate
  pushPart(new THREE.BoxGeometry(0.15, 0.020, 0.125), conduitDark, m.makeTranslation(0, -0.024, 0));
  if (ultra) {
    for (const bx of [-0.048, 0.048]) {
      const bolt = new THREE.CylinderGeometry(0.011, 0.011, 0.016, 6);
      pushPart(bolt, fastenerChrome, m.makeTranslation(bx, -0.012, 0), 1.08, 0.88);
    }
  }

  // 2. Sculpted I-Section V-Struts from Spine Collar (0, -spineDepth) to Rail Pedestals (±(gauge - 0.045), -0.058)
  const targetX = gauge - 0.045;
  const targetY = -0.058;
  const startY = -spineDepth + 0.045;
  const dx = targetX;
  const dy = targetY - startY;
  const strutLen = Math.hypot(dx, dy);
  const strutAng = Math.atan2(dy, dx);

  for (const side of [-1, 1]) {
    const midX = side * dx * 0.5;
    const midY = startY + dy * 0.5;
    const orient = new THREE.Matrix4().makeTranslation(midX, midY, 0).multiply(rotZ(side * strutAng));

    if (ultra) {
      // Flanged I-section V-rib
      const flangeF = new THREE.BoxGeometry(strutLen, 0.013, 0.072);
      const flangeB = new THREE.BoxGeometry(strutLen, 0.013, 0.072);
      const web = new THREE.BoxGeometry(strutLen, 0.028, 0.028);
      flangeF.translate(0, 0.018, 0);
      flangeB.translate(0, -0.018, 0);
      pushPart(flangeF, steelFlange, orient);
      pushPart(flangeB, steelFlange, orient);
      pushPart(web, steelWeb, orient, 0.85, 0.66);
    } else {
      const box = new THREE.BoxGeometry(strutLen, 0.046, 0.058);
      pushPart(box, steelFlange, orient);
    }

    // 3. Forged Rail Pedestal Shoe & Inner-Lower C-Clamp Jaw + Fasteners at each Running Rail
    // Cradles inner-bottom quadrant of the r=0.068 rail centered at (side * gauge, 0, 0)
    const shoeX = side * (gauge - 0.026);
    const shoeY = -0.056;
    const shoeMat = new THREE.Matrix4().makeTranslation(shoeX, shoeY, 0).multiply(rotZ(side * 0.36));
    pushPart(new THREE.BoxGeometry(0.088, 0.036, 0.132), gunmetal, shoeMat);

    // Baseplate flange & gusset triangle under rail seat
    pushPart(
      new THREE.BoxGeometry(0.096, 0.016, 0.148),
      steelFlange,
      new THREE.Matrix4().makeTranslation(side * (gauge - 0.038), -0.076, 0)
    );

    if (ultra) {
      // Twin machined stainless hex bolts + washers clamping each rail shoe along Z
      for (const bz of [-0.044, 0.044]) {
        const washer = new THREE.CylinderGeometry(0.016, 0.016, 0.006, 8);
        const hexHead = new THREE.CylinderGeometry(0.0115, 0.0115, 0.018, 6);
        const bMat = new THREE.Matrix4()
          .makeTranslation(side * (gauge - 0.052), -0.022, bz)
          .multiply(rotZ(-side * 0.25));
        pushPart(washer, gunmetal, bMat);
        hexHead.translate(0, 0.010, 0);
        pushPart(hexHead, fastenerChrome, bMat, 1.12, 0.9);
      }
    }
  }

  // 4. Heavy Lower Spine Clamp Collar & Flange Fasteners at (0, -spineDepth, 0)
  const collarSleeve = new THREE.CylinderGeometry(0.144, 0.144, 0.165, ultra ? 14 : 8);
  pushPart(collarSleeve, gunmetal, new THREE.Matrix4().makeTranslation(0, -spineDepth, 0).multiply(rotX(Math.PI / 2)));

  if (ultra) {
    for (const rz of [-0.068, 0.068]) {
      const ring = new THREE.CylinderGeometry(0.156, 0.156, 0.020, 14);
      pushPart(ring, steelFlange, new THREE.Matrix4().makeTranslation(0, -spineDepth, rz).multiply(rotX(Math.PI / 2)));
    }
    // Split-collar side ears + 4 stainless hex flange bolts
    for (const side of [-1, 1]) {
      pushPart(
        new THREE.BoxGeometry(0.052, 0.048, 0.162),
        gunmetal,
        new THREE.Matrix4().makeTranslation(side * 0.152, -spineDepth + 0.012, 0)
      );
      for (const bz of [-0.046, 0.046]) {
        const bolt = new THREE.CylinderGeometry(0.011, 0.011, 0.024, 6);
        pushPart(
          bolt,
          fastenerChrome,
          new THREE.Matrix4().makeTranslation(side * 0.164, -spineDepth + 0.042, bz),
          1.12,
          0.88
        );
      }
    }
  }

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return merged;
}

// One arc-length lattice for both detail levels. On long chromosomes the
// overview samples a subset of those same slots, never a separate grid.
export function createTrackTieSystem(track, gauge, spineDepth, detailTieBudget = 240) {
  const { totalLength, closeLoop } = track;
  const intervals = Math.max(1, Math.round(totalLength / 1.08));
  const slots = closeLoop ? intervals : intervals + 1;
  const pool = Math.min(slots, Math.max(1, Math.floor(detailTieBudget)));
  const group = new THREE.Group();
  const material = new THREE.MeshPhysicalMaterial({
    vertexColors: true, metalness: 0.78, roughness: 0.27,
    clearcoat: 0.42, clearcoatRoughness: 0.22, envMapIntensity: 1.25
  });
  function makeMesh(detail, count) {
    const geometry = createDetailedTieGeometry(gauge, spineDepth, detail);
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = detail === 'ultra';
    if (pool < slots) {
      // The initial full GPU upload does not consume pending update ranges.
      const attr = mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      attr.onUpload(() => attr.clearUpdateRanges());
    }
    group.add(mesh);
    return mesh;
  }

  const matrix = new THREE.Matrix4();
  const backward = new THREE.Vector3();
  function frameAt(slot) {
    const sample = sampleTrackAtU(track, slot / intervals);
    backward.copy(sample.tangent).negate();
    return matrix.makeBasis(sample.binormal, sample.normal, backward).setPosition(sample.position);
  }

  if (pool === slots) {
    const ties = makeMesh('ultra', slots);
    for (let i = 0; i < slots; i++) ties.setMatrixAt(i, frameAt(i));
    return { group, usesStreaming: false, updateNearField() {} };
  }

  const capacity = Math.min(slots, 4200);
  const compact = makeMesh('compact', capacity);
  const detail = makeMesh('ultra', pool);
  const slotAt = new Uint32Array(capacity);
  const indexOf = new Map();
  for (let i = 0; i < capacity; i++) {
    // Include both endpoints for open tracks. A loop has no duplicate endpoint.
    const slot = Math.round(i * intervals / (closeLoop ? capacity : capacity - 1));
    slotAt[i] = slot;
    indexOf.set(slot, i);
    compact.setMatrixAt(i, frameAt(slot));
  }

  // Three merges adjacent ranges on upload. Collapse larger seeks into a
  // single transfer, bounding the pending list even while a mesh is hidden.
  function changed(mesh, i) {
    const attr = mesh.instanceMatrix;
    if (attr.updateRanges[0]?.count === attr.array.length) return;
    if (attr.updateRanges.length >= 32) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, attr.array.length);
    } else {
      attr.addUpdateRange(i * 16, 16);
    }
    attr.needsUpdate = true;
  }

  // Keep visible compact ties packed at the front of the buffer. The tail
  // retains the displaced transforms for exact restoration, with no draw cost.
  const swap = new THREE.Matrix4();
  function showCompact(slot, visible) {
    const i = indexOf.get(slot);
    if (i === undefined) return;
    const edge = visible ? compact.count++ : --compact.count;
    if (i === edge) return;
    compact.getMatrixAt(i, matrix);
    compact.getMatrixAt(edge, swap);
    compact.setMatrixAt(i, swap);
    compact.setMatrixAt(edge, matrix);
    indexOf.set(slotAt[edge], i);
    indexOf.set(slot, edge);
    slotAt[i] = slotAt[edge];
    slotAt[edge] = slot;
    changed(compact, i);
    changed(compact, edge);
  }

  const wrap = THREE.MathUtils.euclideanModulo;
  let first = null;
  let head = 0;
  function updateNearField(u, active = true) {
    detail.visible = active;
    if (!active) {
      compact.count = capacity;
      first = null;
      return;
    }
    const start = Math.round(u * intervals) - Math.floor(pool * 0.42);
    const next = closeLoop ? wrap(start, slots) : THREE.MathUtils.clamp(start, 0, slots - pool);
    if (next === first) return;

    // Treat a seam crossing as a single step. Only the ties entering or
    // leaving the circular buffer need new transforms, even in reverse.
    let delta = first === null ? pool : next - first;
    if (first !== null && closeLoop && Math.abs(delta) > slots / 2) {
      delta -= Math.sign(delta) * slots;
    }
    const count = Math.min(pool, Math.abs(delta));
    if (count === pool) {
      compact.count = capacity;
      head = 0;
    } else {
      const leaving = delta > 0 ? first : first + pool - count;
      for (let k = 0; k < count; k++) showCompact(wrap(leaving + k, slots), true);
      head = wrap(head + delta, pool);
    }
    first = next;
    const entering = delta > 0 ? pool - count : 0;
    for (let k = entering; k < entering + count; k++) {
      const slot = wrap(first + k, slots);
      if (indexOf.has(slot)) {
        showCompact(slot, false);
        compact.getMatrixAt(compact.count, matrix);
      } else {
        frameAt(slot);
      }
      const i = (head + k) % pool;
      detail.setMatrixAt(i, matrix);
      changed(detail, i);
    }
  }

  updateNearField(0);
  return { group, usesStreaming: true, updateNearField };
}

function makeSoftShadowTexture() {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) / size * 2 - 1;
      const dy = (y + 0.5) / size * 2 - 1;
      const r2 = dx * dx + dy * dy;
      const alpha = Math.max(0, Math.exp(-3.4 * r2) - Math.exp(-3.4));
      const o = (y * size + x) * 4;
      data[o] = 4;
      data[o + 1] = 8;
      data[o + 2] = 20;
      data[o + 3] = Math.round(255 * Math.min(1, alpha * 0.72));
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// Architectural tubular steel support towers with spine-yoke capitals, intermediate flange joints,
// bolted concrete/steel anchor footings, and soft ground contact shadows.
export function buildSupportTowers(track, spineDepth, supportsGroup, includeContactShadows = true, structure = null) {
  const { points, normals, sampleMeta, M, ds } = track;
  const pillarStep = Math.max(12, Math.round(25.0 / ds));
  const pillarLocations = [];

  // Collect ligand atom world positions so columns never pierce cofactors (e.g. Heme in 1MBN)
  const avoidPoints = [];
  if (structure?.ligands) {
    for (const lig of structure.ligands) {
      for (const a of lig.atoms) avoidPoints.push(track.toWorld(a));
    }
  }

  for (let i = 0; i < M; i += pillarStep) {
    const upY = normals[i].y;
    const loopW = sampleMeta?.[i]?.loopWeight || 0;
    // Only drop vertical towers from upright non-loop track spans so columns never slice through 360° helix loops!
    if (upY < 0.72 || loopW > 0.12) continue;

    const anchor = points[i].clone().addScaledVector(normals[i], -spineDepth);
    if (anchor.y < 1.6 || anchor.y > 105) continue;

    let blocked = false;
    for (let j = 0; j < M; j += 2) {
      if (Math.abs(j - i) <= 10) continue;
      const pj = points[j];
      if (pj.y < anchor.y + 1.8) {
        const dx = pj.x - anchor.x;
        const dz = pj.z - anchor.z;
        if (dx * dx + dz * dz < 11.5) { // 3.4m horizontal safety clearance around lower/nearby tracks
          blocked = true;
          break;
        }
      }
    }
    if (!blocked) {
      for (const lp of avoidPoints) {
        const dx = lp.x - anchor.x;
        const dz = lp.z - anchor.z;
        if (lp.y < anchor.y + 2.0 && dx * dx + dz * dz < 9.0) {
          blocked = true;
          break;
        }
      }
    }
    if (!blocked) pillarLocations.push(anchor);
  }

  if (pillarLocations.length === 0) return;

  const colGeom = new THREE.CylinderGeometry(0.18, 0.27, 1.0, 14);
  const colMat = new THREE.MeshPhysicalMaterial({
    color: '#2c3d55',
    metalness: 0.78,
    roughness: 0.28,
    clearcoat: 0.35,
    clearcoatRoughness: 0.25
  });

  // Merged footing plinth + steel base flange + 6 anchor bolts + upper spine cradle yoke
  const footParts = [];
  const m = new THREE.Matrix4();
  footParts.push(paintSubGeometry(new THREE.CylinderGeometry(0.74, 0.90, 0.30, 8), '#1a2436'));
  const plate = new THREE.CylinderGeometry(0.42, 0.46, 0.08, 12);
  plate.translate(0, 0.19, 0);
  footParts.push(paintSubGeometry(plate, '#475973'));
  for (let b = 0; b < 6; b++) {
    const ang = (b / 6) * Math.PI * 2;
    const bolt = new THREE.CylinderGeometry(0.028, 0.028, 0.07, 6);
    bolt.applyMatrix4(m.makeTranslation(Math.cos(ang) * 0.33, 0.25, Math.sin(ang) * 0.33));
    footParts.push(paintSubGeometry(bolt, '#e2ebf5', 1.1, 0.85));
  }
  const footGeom = mergeGeometries(footParts, false);
  for (const p of footParts) p.dispose();

  const headParts = [];
  const headCap = new THREE.CylinderGeometry(0.28, 0.19, 0.42, 12);
  headCap.translate(0, -0.21, 0);
  headParts.push(paintSubGeometry(headCap, '#3b4e6b'));
  const headRing = new THREE.CylinderGeometry(0.32, 0.32, 0.07, 12);
  headRing.translate(0, -0.42, 0);
  headParts.push(paintSubGeometry(headRing, '#9fb3c8'));
  const headGeom = mergeGeometries(headParts, false);
  for (const p of headParts) p.dispose();

  const hardwareMat = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    metalness: 0.72,
    roughness: 0.34,
    clearcoat: 0.25
  });

  const colInst = new THREE.InstancedMesh(colGeom, colMat, pillarLocations.length);
  const footInst = new THREE.InstancedMesh(footGeom, hardwareMat, pillarLocations.length);
  const headInst = new THREE.InstancedMesh(headGeom, hardwareMat, pillarLocations.length);
  colInst.castShadow = true;
  colInst.receiveShadow = true;
  footInst.receiveShadow = true;

  const mat = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();

  pillarLocations.forEach((anchor, idx) => {
    const h = Math.max(0.5, anchor.y - 0.15);
    pos.set(anchor.x, 0.15 + h * 0.5, anchor.z);
    scale.set(1, h, 1);
    mat.compose(pos, quat, scale);
    colInst.setMatrixAt(idx, mat);

    pos.set(anchor.x, 0.15, anchor.z);
    scale.set(1, 1, 1);
    mat.compose(pos, quat, scale);
    footInst.setMatrixAt(idx, mat);

    pos.set(anchor.x, anchor.y, anchor.z);
    mat.compose(pos, quat, scale);
    headInst.setMatrixAt(idx, mat);
  });

  colInst.instanceMatrix.needsUpdate = true;
  footInst.instanceMatrix.needsUpdate = true;
  headInst.instanceMatrix.needsUpdate = true;
  supportsGroup.add(colInst, footInst, headInst);

  if (includeContactShadows) {
    const shadowTex = makeSoftShadowTexture();
    const shadowGeom = new THREE.PlaneGeometry(3.4, 3.4);
    shadowGeom.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1
    });
    const shadowInst = new THREE.InstancedMesh(shadowGeom, shadowMat, pillarLocations.length);
    pillarLocations.forEach((anchor, idx) => {
      pos.set(anchor.x, 0.025, anchor.z);
      scale.set(1, 1, 1);
      mat.compose(pos, quat, scale);
      shadowInst.setMatrixAt(idx, mat);
    });
    shadowInst.instanceMatrix.needsUpdate = true;
    shadowInst.renderOrder = -5;
    supportsGroup.add(shadowInst);
  }
}
