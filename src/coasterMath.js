import * as THREE from 'three';

export const WORLD_SCALE = 1.65; // 1 Ångström = 1.65 meters in Coaster World
export const MIN_GROUND_CLEARANCE = 4.5; // meters above theme park ground (y = 0)

// Gaussian smoothing along the sequence, with the termini fixed in place.
export function smoothBackbonePoints(rawPoints, smoothing = 0.62) {
  const n = rawPoints.length;
  if (smoothing <= 0.001 || n < 4) {
    return rawPoints.map(p => p.clone());
  }

  const sigma = 2.8 * smoothing;
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const weights = [];
  for (let k = -radius; k <= radius; k++) {
    weights.push(Math.exp(-(k * k) / (2 * sigma * sigma)));
  }

  const out = [];
  for (let i = 0; i < n; i++) {
    let sx = 0, sy = 0, sz = 0, wSum = 0;
    for (let k = -radius; k <= radius; k++) {
      let idx = i + k;
      if (idx < 0) idx = Math.min(n - 1, -idx);
      if (idx >= n) idx = Math.max(0, 2 * (n - 1) - idx);
      const w = weights[k + radius];
      sx += rawPoints[idx].x * w;
      sy += rawPoints[idx].y * w;
      sz += rawPoints[idx].z * w;
      wSum += w;
    }
    const smoothed = new THREE.Vector3(sx / wSum, sy / wSum, sz / wSum);
    if (i === 0 || i === n - 1) {
      smoothed.copy(rawPoints[i]);
    } else if (i === 1 || i === n - 2) {
      smoothed.lerp(rawPoints[i], 0.35);
    }
    out.push(smoothed);
  }
  return out;
}

// Transport vector v perpendicular to t1 into plane perpendicular to t2
function parallelTransportVec(v, t1, t2) {
  const axis = new THREE.Vector3().crossVectors(t1, t2);
  const sinA = axis.length();
  const cosA = THREE.MathUtils.clamp(t1.dot(t2), -1, 1);
  const out = v.clone();
  if (sinA > 1e-6) {
    axis.divideScalar(sinA);
    const angle = Math.atan2(sinA, cosA);
    out.applyAxisAngle(axis, angle);
  }
  out.addScaledVector(t2, -out.dot(t2));
  return out;
}

// Raised-cosine envelope in [0, 1] tapering smoothly to 0 with zero derivative at m=0 and m=L
function helixEnvelope(m, L, taperRes) {
  if (L <= 0) return 0;
  const tIn = THREE.MathUtils.clamp(m / Math.max(0.25, taperRes), 0, 1);
  const tOut = THREE.MathUtils.clamp((L - m) / Math.max(0.25, taperRes), 0, 1);
  const eIn = 0.5 * (1 - Math.cos(Math.PI * tIn));
  const eOut = 0.5 * (1 - Math.cos(Math.PI * tOut));
  return eIn * eOut;
}

/**
 * Builds control points along the polypeptide chain, expanding every α-helix (HELIX, len >= 4)
 * into dense, circular 360-degree roller-coaster corkscrew loops around the true α-helix axis!
 */
function buildProteinControlPointsWithHelixLoops(residues, rawPoints, smoothing, helixLoopScale) {
  const n = residues.length;
  // Base path for non-helical regions (β-sheets, turns/coils)
  const basePoints = smoothBackbonePoints(rawPoints, smoothing);
  // Deeply smoothed centerline (sigma ~ 2.4 residues) extracts the exact cylindrical axis of α-helices!
  const axisPoints = smoothBackbonePoints(rawPoints, 0.88);

  // Detect contiguous HELIX runs of >= 4 residues
  const helixRuns = new Map(); // startIdx -> endIdx
  const inHelixMask = new Float64Array(n);
  let idx = 0;
  while (idx < n) {
    if (residues[idx].ss === 'HELIX') {
      let end = idx;
      while (end + 1 < n && residues[end + 1].ss === 'HELIX') end++;
      if (end - idx + 1 >= 4 && helixLoopScale > 0.05) {
        helixRuns.set(idx, end);
        for (let k = idx; k <= end; k++) inHelixMask[k] = 1.0;
        idx = end + 1;
        continue;
      }
    }
    idx++;
  }

  // Smoothly blend basePoints -> axisPoints across ±2 residues around helix caps so axis entry/exit is collinear!
  let maskSmooth = Float64Array.from(inHelixMask);
  for (let pass = 0; pass < 4; pass++) {
    const next = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      const prev = maskSmooth[Math.max(0, k - 1)];
      const nxt = maskSmooth[Math.min(n - 1, k + 1)];
      next[k] = Math.max(inHelixMask[k], 0.5 * maskSmooth[k] + 0.25 * prev + 0.25 * nxt);
    }
    maskSmooth = next;
  }

  const guidePoints = new Array(n);
  for (let k = 0; k < n; k++) {
    guidePoints[k] = new THREE.Vector3().lerpVectors(basePoints[k], axisPoints[k], maskSmooth[k]);
  }

  const controlPoints = [];
  const ctrlMeta = [];

  let i = 0;
  while (i < n) {
    if (!helixRuns.has(i)) {
      controlPoints.push(guidePoints[i].clone());
      ctrlMeta.push({
        resFloat: i,
        isLift: false,
        loopWeight: 0,
        inwardDir: null
      });
      i++;
      continue;
    }

    // Build high-resolution 360-degree circular coaster loops for HELIX [startIdx .. endIdx]
    const startIdx = i;
    const endIdx = helixRuns.get(i);
    const L = endIdx - startIdx; // span in residue steps (>= 3)

    // Extract smooth axis slice including 1 flanking guide residue on each side for C^1 tangent continuity
    const axisSlice = [];
    for (let k = startIdx; k <= endIdx; k++) {
      axisSlice.push(guidePoints[k].clone());
    }

    const axisCurve = new THREE.CatmullRomCurve3(axisSlice, false, 'centripetal', 0.5);

    // Sample axis tangents and parallel-transport basis (U, V) at integer residues first to phase-lock to real Cα atoms
    const intTangents = [];
    const intU = [];
    const intV = [];
    for (let m = 0; m <= L; m++) {
      const s = m / L;
      const t = axisCurve.getTangent(s).normalize();
      intTangents.push(t);
      if (m === 0) {
        const ref = Math.abs(t.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
        const u0 = ref.clone().addScaledVector(t, -ref.dot(t)).normalize();
        intU.push(u0);
        intV.push(new THREE.Vector3().crossVectors(t, u0).normalize());
      } else {
        const um = parallelTransportVec(intU[m - 1], intTangents[m - 1], t).normalize();
        intU.push(um);
        intV.push(new THREE.Vector3().crossVectors(t, um).normalize());
      }
    }

    // Measure actual atomic radius, handedness, and initial phase phi0 from real PDB Cα coordinates!
    let rSum = 0, rCount = 0;
    let handedSum = 0;
    for (let m = 1; m < L; m++) {
      const axPt = axisCurve.getPoint(m / L);
      const d = new THREE.Vector3().subVectors(rawPoints[startIdx + m], axPt);
      d.addScaledVector(intTangents[m], -d.dot(intTangents[m]));
      const rLen = d.length();
      if (rLen > 0.4) {
        rSum += rLen;
        rCount++;
      }
      if (m + 1 <= L) {
        const axNext = axisCurve.getPoint((m + 1) / L);
        const dNext = new THREE.Vector3().subVectors(rawPoints[startIdx + m + 1], axNext);
        handedSum += new THREE.Vector3().crossVectors(d, dNext).dot(intTangents[m]);
      }
    }

    const atomicRadius = rCount > 0 ? THREE.MathUtils.clamp(rSum / rCount, 3.2, 4.8) : 3.8;
    const handedSign = handedSum >= 0 ? 1 : -1;
    // Standard α-helix: 3.6 residues per 360-degree turn!
    const omega = handedSign * ((2 * Math.PI) / 3.6);

    // Circular mean to phase-lock coaster loops to the real Cα azimuth
    let cosSum = 0, sinSum = 0;
    for (let m = 1; m < L; m++) {
      const axPt = axisCurve.getPoint(m / L);
      const d = new THREE.Vector3().subVectors(rawPoints[startIdx + m], axPt);
      const x = d.dot(intU[m]);
      const y = d.dot(intV[m]);
      if (x * x + y * y > 0.1) {
        const psi = Math.atan2(y, x) - omega * m;
        cosSum += Math.cos(psi);
        sinSum += Math.sin(psi);
      }
    }
    const phi0 = (cosSum * cosSum + sinSum * sinSum > 1e-4) ? Math.atan2(sinSum, cosSum) : 0;

    // Coaster loop radius: e.g. at helixLoopScale = 1.45, R_loop ~ 5.5m (11-meter-diameter coaster loops!)
    const loopRadius = atomicRadius * helixLoopScale;

    // Emit 4 sub-samples per residue (~14.4 points per 360° circle) for ultra-round coaster loops!
    const subPerRes = 4;
    const totalSub = L * subPerRes;
    const loopTaper = Math.min(2.2, L * 0.35);

    let prevTan = intTangents[0].clone();
    let curU = intU[0].clone();

    for (let step = 0; step <= totalSub; step++) {
      const m = step / subPerRes; // 0 .. L
      const s = step / totalSub;  // 0 .. 1
      const axPt = axisCurve.getPoint(s);
      const tan = axisCurve.getTangent(s).normalize();
      if (step > 0) {
        curU = parallelTransportVec(curU, prevTan, tan).normalize();
        prevTan.copy(tan);
      }
      const curV = new THREE.Vector3().crossVectors(tan, curU).normalize();

      const phase = phi0 + omega * m;
      const radialOut = curU.clone().multiplyScalar(Math.cos(phase)).addScaledVector(curV, Math.sin(phase)).normalize();
      const env = helixEnvelope(m, L, loopTaper);

      const pt = axPt.clone().addScaledVector(radialOut, env * loopRadius);

      controlPoints.push(pt);
      ctrlMeta.push({
        resFloat: startIdx + m,
        isLift: false,
        // Rider normal locks to inward centripetal direction (-radialOut) throughout the loop body!
        loopWeight: env,
        inwardDir: radialOut.clone().negate()
      });
    }

    i = endIdx + 1;
  }

  return roundTrackCorners(controlPoints, ctrlMeta, smoothing);
}

// Keep guide points where the path departs from local linear interpolation
// in genomic order. The tolerance is in bead spacings. Bounding each span
// prevents distantly related loci that happen to coincide from being merged.
function buildChromosomeControlPoints(rawPoints, smoothing) {
  const n = rawPoints.length;
  const backbone = smoothBackbonePoints(rawPoints, 0.30 * smoothing);
  const knot = resFloat => ({resFloat, isLift: false, loopWeight: 0, inwardDir: null});
  if (smoothing <= 0.001) {
    return {controlPoints: backbone, ctrlMeta: backbone.map((_, i) => knot(i))};
  }
  const indices = [0];
  const spacing = [];
  const spacingStride = Math.max(1, Math.ceil((n - 1) / 2048));
  for (let i = 1; i < n; i += spacingStride) {
    const distance = rawPoints[i].distanceTo(rawPoints[i - 1]);
    if (distance > 0) spacing.push(distance);
  }
  spacing.sort((a, b) => a - b);
  const beadStep = spacing[Math.floor(spacing.length / 2)] || 1;
  const tolerance = 1.15 * smoothing * beadStep;
  const interpolated = new THREE.Vector3();

  function keepSpan(start, end) {
    let maxError = tolerance * tolerance;
    let split = -1;
    for (let i = start + 1; i < end; i++) {
      const fraction = (i - start) / (end - start);
      interpolated.lerpVectors(backbone[start], backbone[end], fraction);
      const error = interpolated.distanceToSquared(backbone[i]);
      if (error > maxError) {
        maxError = error;
        split = i;
      }
    }
    if (split < 0) {
      indices.push(end);
      return;
    }
    keepSpan(start, split);
    keepSpan(split, end);
  }

  if (n < 8) {
    for (let i = 1; i < n; i++) indices.push(i);
  } else {
    const maxSpan = 28;
    for (let i = 0; i < n - 1; i += maxSpan) keepSpan(i, Math.min(n - 1, i + maxSpan));
  }
  // When the end beads coincide, preserve an excursion even when the entire
  // segment fits within the simplification tolerance.
  if (indices.length === 2 && backbone[0].distanceToSquared(backbone[n - 1]) < 1e-12) {
    let farthest = 1;
    for (let i = 2; i < n - 1; i++) {
      if (backbone[i].distanceToSquared(backbone[0]) > backbone[farthest].distanceToSquared(backbone[0])) farthest = i;
    }
    indices.splice(1, 0, farthest);
  }
  const points = indices.map(i => backbone[i]);
  const meta = indices.map(knot);
  return roundTrackCorners(points, meta, smoothing, 4.8 * beadStep, 1.28 * beadStep);
}

// The gradient of the angle between adjacent chords distributes a tight turn
// over its three vertices. Anchor the endpoints, loop bodies and local fold.
function widenTightBends(anchors, meta, radius, budget) {
  const points = anchors.map(point => point.clone());
  const gradients = Array.from({length: 3}, () => new THREE.Vector3());
  const aDir = new THREE.Vector3(), bDir = new THREE.Vector3(), offset = new THREE.Vector3();
  for (let pass = 0; pass < 10; pass++) {
    for (let j = 1; j < points.length - 1; j++) {
      const k = pass % 2 ? points.length - 1 - j : j;
      if (meta[k].inwardDir) continue;
      aDir.subVectors(points[k], points[k - 1]);
      bDir.subVectors(points[k + 1], points[k]);
      const lA = aDir.length(), lB = bDir.length();
      if (Math.min(lA, lB) < 0.01) continue;
      aDir.divideScalar(lA);
      bDir.divideScalar(lB);
      const cos = THREE.MathUtils.clamp(aDir.dot(bDir), -1, 1);
      const turn = Math.acos(cos);
      const limit = 2 * Math.atan(0.45 * Math.min(lA, lB) / radius);
      if (turn <= limit) continue;
      const sin = Math.max(0.01, Math.sin(turn));
      gradients[0].copy(bDir).addScaledVector(aDir, -cos).divideScalar(lA * sin);
      gradients[2].copy(bDir).multiplyScalar(cos).sub(aDir).divideScalar(lB * sin);
      gradients[1].addVectors(gradients[0], gradients[2]).negate();
      let norm = 0;
      for (let side = 0; side < 3; side++) {
        const index = k - 1 + side;
        if (index === 0 || index === points.length - 1 || meta[index].inwardDir) gradients[side].set(0, 0, 0);
        norm += gradients[side].lengthSq();
      }
      if (norm < 1e-8) continue;
      for (let side = 0; side < 3; side++) {
        const index = k - 1 + side;
        points[index].addScaledVector(gradients[side], -0.55 * (turn - limit) / norm);
        offset.subVectors(points[index], anchors[index]).clampLength(0, budget);
        points[index].copy(anchors[index]).add(offset);
      }
    }
  }
  return points;
}

// Trim each bend by at most half of either adjoining segment. A rational
// quadratic Bézier traces the circular fillet tangent to both straight spans.
// Fractional residue indices follow the arc, even when it cuts inside a bead.
function roundTrackCorners(anchors, meta, smoothing, radius = 10, maxShift = 5) {
  const strength = THREE.MathUtils.smoothstep(smoothing, 0.15, 0.55);
  if (!strength) return {controlPoints: anchors, ctrlMeta: meta};
  const points = widenTightBends(anchors, meta, radius * smoothing, maxShift * smoothing * strength);
  const original = strength < 1 ? new THREE.CatmullRomCurve3(anchors) : null;
  const controlPoints = [points[0]];
  const ctrlMeta = [meta[0]];
  const incoming = new THREE.Vector3();
  const outgoing = new THREE.Vector3();
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1], corner = points[i], next = points[i + 1];
    incoming.subVectors(corner, prev);
    outgoing.subVectors(next, corner);
    const before = incoming.length(), after = outgoing.length();
    if (meta[i - 1].inwardDir || meta[i].inwardDir || meta[i + 1].inwardDir || Math.min(before, after) < 0.01) {
      controlPoints.push(corner);
      ctrlMeta.push(meta[i]);
      continue;
    }
    incoming.divideScalar(before);
    outgoing.divideScalar(after);
    const turn = Math.acos(THREE.MathUtils.clamp(incoming.dot(outgoing), -1, 1));
    const trim = Math.min(before, after) * Math.min(0.48, smoothing * 0.68);
    if (turn < 0.15 || trim < 0.02) {
      controlPoints.push(corner);
      ctrlMeta.push(meta[i]);
      continue;
    }
    const a = corner.clone().addScaledVector(incoming, -trim);
    const b = corner.clone().addScaledVector(outgoing, trim);
    const from = THREE.MathUtils.lerp(meta[i].resFloat, meta[i-1].resFloat, trim / before);
    const to = THREE.MathUtils.lerp(meta[i].resFloat, meta[i+1].resFloat, trim / after);
    const weight = Math.cos(turn / 2);
    const steps = Math.max(2, Math.ceil(turn / 0.4));
    for (let j = 0; j <= steps; j++) {
      const t = j / steps, v = 1 - t;
      const wA = v * v, wC = 2 * v * t * weight, wB = t * t;
      const p = a.clone().multiplyScalar(wA).addScaledVector(corner, wC)
        .addScaledVector(b, wB).divideScalar(wA + wC + wB);
      if (original) {
        const knot = i + THREE.MathUtils.lerp(-trim / before, trim / after, t);
        p.lerp(original.getPoint(knot / (points.length - 1)), 1 - strength);
      }
      controlPoints.push(p);
      ctrlMeta.push({...meta[i], resFloat: THREE.MathUtils.lerp(from, to, t)});
    }
  }
  controlPoints.push(points.at(-1));
  ctrlMeta.push(meta.at(-1));
  return {controlPoints, ctrlMeta};
}

// Builds scenic exterior C-ter -> N-ter return lift-hill waypoints
function buildExteriorReturnWaypoints(points) {
  const n = points.length;
  const pN = points[0];
  const pC = points[n - 1];

  const center = new THREE.Vector3();
  for (const p of points) center.add(p);
  center.divideScalar(n);

  let maxR = 8;
  let maxY = -Infinity;
  for (const p of points) {
    maxR = Math.max(maxR, p.distanceTo(center));
    maxY = Math.max(maxY, p.y);
  }

  const tanC = new THREE.Vector3().subVectors(pC, points[n - 2]).normalize();
  const tanN = new THREE.Vector3().subVectors(points[1], pN).normalize();

  const dirC = new THREE.Vector3().subVectors(pC, center);
  if (dirC.lengthSq() < 1) dirC.copy(tanC);
  dirC.normalize();

  const dirN = new THREE.Vector3().subVectors(pN, center);
  if (dirN.lengthSq() < 1) dirN.copy(tanN).negate();
  dirN.normalize();

  let midDir = new THREE.Vector3().addVectors(dirC, dirN);
  if (midDir.lengthSq() < 0.08) {
    const up = new THREE.Vector3(0, 1, 0);
    midDir.crossVectors(dirC, up);
    if (midDir.lengthSq() < 0.05) midDir.set(1, 0, 0);
    midDir.addScaledVector(up, 0.65);
  }
  midDir.normalize();

  const archRadius = maxR * 1.22 + 8.0;
  const summit = center.clone().addScaledVector(midDir, archRadius);
  summit.y = Math.max(summit.y, maxY + 6.5);

  const handleLen1 = Math.max(14.0, pC.distanceTo(summit) * 0.45);
  const handleLen2 = Math.max(14.0, summit.distanceTo(pN) * 0.45);

  const summitTan = new THREE.Vector3().subVectors(pN, pC);
  summitTan.addScaledVector(midDir, -summitTan.dot(midDir));
  if (summitTan.lengthSq() < 1e-3) summitTan.set(1, 0, 0);
  summitTan.normalize();

  const bez1 = new THREE.CubicBezierCurve3(
    pC.clone(),
    pC.clone().addScaledVector(tanC, handleLen1 * 1.6).addScaledVector(dirC, handleLen1 * 0.15),
    summit.clone().addScaledVector(summitTan, -handleLen1 * 0.45),
    summit.clone()
  );
  const bez2 = new THREE.CubicBezierCurve3(
    summit.clone(),
    summit.clone().addScaledVector(summitTan, handleLen2 * 0.45),
    pN.clone().addScaledVector(tanN, -handleLen2 * 1.6).addScaledVector(dirN, handleLen2 * 0.15),
    pN.clone()
  );

  const nSub1 = Math.max(4, Math.round(bez1.getLength() / 6.5));
  const nSub2 = Math.max(4, Math.round(bez2.getLength() / 6.5));
  const waypoints = [];
  for (let k = 1; k <= nSub1; k++) {
    const pt = bez1.getPoint(k / nSub1);
    pt.y = Math.max(MIN_GROUND_CLEARANCE, pt.y);
    waypoints.push(pt);
  }
  for (let k = 1; k < nSub2; k++) {
    const pt = bez2.getPoint(k / nSub2);
    pt.y = Math.max(MIN_GROUND_CLEARANCE, pt.y);
    waypoints.push(pt);
  }
  return waypoints;
}

// Brake before a bend instead of changing speed at its apex. The backward
// pass bounds the deceleration over each interval using v² = v0² + 2as.
// A second traversal on a circuit carries the limit across the return seam.
function bendSpeedLimits(curvatures, ds, closed, smoothing) {
  const count = curvatures.length;
  const lateralAcceleration = 60 / Math.max(0.001, smoothing);
  const limits = Float64Array.from(curvatures, k =>
    Math.sqrt(lateralAcceleration / Math.max(0.001, k.length())));
  for (let j = (closed ? 2 * count : count - 1) - 1; j >= 0; j--) {
    const i = j % count, next = (i + 1) % count;
    limits[i] = Math.min(limits[i], Math.sqrt(limits[next] ** 2 + 2 * 5 * ds));
  }
  return limits;
}

/**
 * Builds the complete 3D Roller Coaster Track representation for a selected chain.
 */
export function buildCoasterTrack(structure, chainId, options = {}) {
  const {
    smoothing = 0.62,
    helixLoopScale = 1.45, // 1.45x atomic radius -> sweeping 11m diameter 360° corkscrew loops on every α-helix!
    closeLoop = true,
    bankingStrength = 1.15
  } = options;

  const chain = structure.chains.find(c => c.id === chainId) || structure.chains[0];
  const residues = chain.residues;
  const nRes = residues.length;

  // Determine global minimum Y across all chains + potential loop expansion so loops stay above ground
  let minRawY = Infinity;
  for (const c of structure.chains) {
    for (const r of c.residues) {
      const wy = (r.y - structure.center.y) * WORLD_SCALE;
      if (wy < minRawY) minRawY = wy;
    }
  }
  const extraClearance = Math.max(0, (helixLoopScale - 0.8) * 3.5);
  const yShift = MIN_GROUND_CLEARANCE + extraClearance - minRawY;

  const toWorld = (pt) => new THREE.Vector3(
    (pt.x - structure.center.x) * WORLD_SCALE,
    (pt.y - structure.center.y) * WORLD_SCALE + yShift,
    (pt.z - structure.center.z) * WORLD_SCALE
  );

  const rawPoints = residues.map(r => toWorld(r));

  const chromosome = chain.isChromosome || structure.isChromosome;
  const { controlPoints, ctrlMeta } = chromosome
    ? buildChromosomeControlPoints(rawPoints, smoothing)
    : buildProteinControlPointsWithHelixLoops(residues, rawPoints, smoothing, helixLoopScale);

  // Ensure every expanded helix loop clears the theme-park ground by >= 2.5m without flattening circles
  let minCtrlY = Infinity;
  for (const pt of controlPoints) {
    if (pt.y < minCtrlY) minCtrlY = pt.y;
  }
  let liftUp = 0;
  if (minCtrlY < 2.8) {
    liftUp = 2.8 - minCtrlY;
    for (const pt of controlPoints) pt.y += liftUp;
    for (const pt of rawPoints) pt.y += liftUp;
  }
  const totalYShift = yShift + liftUp;

  const nProteinCtrl = controlPoints.length;
  if (closeLoop) {
    const returnWaypoints = buildExteriorReturnWaypoints(controlPoints);
    for (const wp of returnWaypoints) {
      controlPoints.push(wp);
      ctrlMeta.push({
        resFloat: nRes - 1,
        isLift: true,
        loopWeight: 0,
        inwardDir: null
      });
    }
  }

  const curve = new THREE.CatmullRomCurve3(controlPoints, closeLoop, 'centripetal', 0.5);
  const spanCount = controlPoints.length - (closeLoop ? 0 : 1);
  // Align lookup-table entries to guide points. Extremely long imports get
  // at least one division per span without allocating 14 times the bead count.
  const divisionsPerSpan = Math.max(1, Math.min(14, Math.floor(65536 / spanCount)));
  curve.arcLengthDivisions = chromosome
    ? spanCount * Math.max(divisionsPerSpan, Math.ceil(1200 / spanCount))
    : Math.max(3200, controlPoints.length * 14);
  const totalLength = curve.getLength();
  const nativeEndU = chromosome && closeLoop
    ? curve.getLengths()[Math.round((nProteinCtrl - 1) * curve.arcLengthDivisions / spanCount)] / totalLength
    : 1;

  const numSamples = chromosome
    ? Math.min(16384, Math.max(320, Math.ceil(2.2 * totalLength), nRes * 3))
    : THREE.MathUtils.clamp(Math.round(totalLength * 3.2), 600, 5600);
  const points = curve.getSpacedPoints(numSamples);
  if (closeLoop && points.length > 1) {
    points.pop();
  }
  const M = points.length;
  const ds = totalLength / (closeLoop ? M : Math.max(1, M - 1));

  const ctrlCount = controlPoints.length;
  const totalSegs = closeLoop ? ctrlCount : ctrlCount - 1;
  const sampleMeta = new Array(M);
  let maxTrackY = -Infinity;
  let minTrackY = Infinity;

  for (let i = 0; i < M; i++) {
    const u = i / (closeLoop ? M : Math.max(1, M - 1));
    const t = curve.getUtoTmapping(u);
    const segFloat = t * totalSegs;

    const k0 = Math.min(ctrlCount - 1, Math.floor(segFloat));
    const k1 = closeLoop ? (k0 + 1) % ctrlCount : Math.min(ctrlCount - 1, k0 + 1);
    const frac = segFloat - Math.floor(segFloat);

    const cm0 = ctrlMeta[k0];
    const cm1 = ctrlMeta[k1];
    const isLift = closeLoop && (chromosome ? segFloat > nProteinCtrl - 1 + 1e-9 : segFloat >= nProteinCtrl - 0.5);

    let resFloat;
    if (isLift) {
      resFloat = nRes - 1;
    } else if (k1 >= nProteinCtrl) {
      resFloat = cm0.resFloat;
    } else {
      resFloat = THREE.MathUtils.lerp(cm0.resFloat, cm1.resFloat, frac);
    }
    resFloat = THREE.MathUtils.clamp(resFloat, 0, nRes - 1);
    const resIdx = Math.round(resFloat);
    const residue = residues[resIdx];

    // Interpolate helix inward loop direction & loop weight for 360-degree corkscrew inversions!
    const loopWeight = isLift ? 0 : THREE.MathUtils.lerp(cm0.loopWeight || 0, cm1.loopWeight || 0, frac);
    let inwardDir = null;
    if (loopWeight > 0.01) {
      if (cm0.inwardDir && cm1.inwardDir) {
        inwardDir = new THREE.Vector3().lerpVectors(cm0.inwardDir, cm1.inwardDir, frac).normalize();
      } else {
        inwardDir = (cm0.inwardDir || cm1.inwardDir)?.clone() || null;
      }
    }

    if (points[i].y > maxTrackY) maxTrackY = points[i].y;
    if (points[i].y < minTrackY) minTrackY = points[i].y;

    sampleMeta[i] = {
      u,
      t,
      segFloat,
      resFloat,
      resIdx,
      residue,
      isLift,
      loopWeight,
      inwardDir,
      ss: isLift ? 'LIFT' : residue.ss
    };
  }

  // Compute smooth tangents and curvatures
  const tangents = new Array(M);
  for (let i = 0; i < M; i++) {
    const prev = closeLoop ? (i - 1 + M) % M : Math.max(0, i - 1);
    const next = closeLoop ? (i + 1) % M : Math.min(M - 1, i + 1);
    tangents[i] = new THREE.Vector3().subVectors(points[next], points[prev]).normalize();
    if (tangents[i].lengthSq() < 0.5) tangents[i].set(0, 0, 1);
  }

  const curvatures = new Array(M);
  for (let i = 0; i < M; i++) {
    const prev = closeLoop ? (i - 1 + M) % M : Math.max(0, i - 1);
    const next = closeLoop ? (i + 1) % M : Math.min(M - 1, i + 1);
    const span = (next !== prev) ? ((closeLoop || (i > 0 && i < M - 1)) ? 2 * ds : ds) : ds;
    curvatures[i] = new THREE.Vector3().subVectors(tangents[next], tangents[prev]).divideScalar(Math.max(0.05, span));
  }

  // 1. Periodic Parallel Transport (Bishop) reference basis (e1_i, e2_i)
  const e1 = new Array(M);
  const e2 = new Array(M);
  const initUp = Math.abs(tangents[0].y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  e1[0] = initUp.clone().addScaledVector(tangents[0], -initUp.dot(tangents[0])).normalize();
  e2[0] = new THREE.Vector3().crossVectors(tangents[0], e1[0]).normalize();

  for (let i = 1; i < M; i++) {
    e1[i] = parallelTransportVec(e1[i - 1], tangents[i - 1], tangents[i]).normalize();
    e2[i] = new THREE.Vector3().crossVectors(tangents[i], e1[i]).normalize();
  }

  if (closeLoop && M > 2) {
    const e1EndAt0 = parallelTransportVec(e1[M - 1], tangents[M - 1], tangents[0]).normalize();
    const holonomy = Math.atan2(e1EndAt0.dot(e2[0]), e1EndAt0.dot(e1[0]));
    for (let i = 0; i < M; i++) {
      const twist = -(i / M) * holonomy;
      const c = Math.cos(twist);
      const s = Math.sin(twist);
      const ne1 = e1[i].clone().multiplyScalar(c).addScaledVector(e2[i], s).normalize();
      const ne2 = new THREE.Vector3().crossVectors(tangents[i], ne1).normalize();
      e1[i] = ne1;
      e2[i] = ne2;
    }
  }

  // 2. Compute smooth roll angle theta_i on S^1:
  //    - Outside helices: upright horizon + centripetal banking
  //    - Inside α-helix corkscrew loops: radially INWARD toward the helix axis -> true 360° upside-down loop inversions!
  const wrapPi = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const worldUp = new THREE.Vector3(0, 1, 0);
  const targetPsi = new Float64Array(M);
  const targetWeight = new Float64Array(M);
  const maxRateArr = new Float64Array(M);

  for (let i = 0; i < M; i++) {
    const meta = sampleMeta[i];
    const uprightDes = worldUp.clone().addScaledVector(curvatures[i], bankingStrength * 12.0);
    uprightDes.addScaledVector(tangents[i], -uprightDes.dot(tangents[i]));

    let desired = uprightDes;
    const lw = meta.loopWeight || 0;
    if (lw > 0.02 && meta.inwardDir) {
      const inwardPerp = meta.inwardDir.clone().addScaledVector(tangents[i], -meta.inwardDir.dot(tangents[i]));
      if (inwardPerp.lengthSq() > 1e-4) {
        inwardPerp.normalize();
        // Smoothly lock rider's head toward the center of the α-helix loop!
        const loopUp = inwardPerp.multiplyScalar(2.4);
        desired = uprightDes.clone().multiplyScalar(1 - lw).addScaledVector(loopUp, lw);
      }
    }

    const mag = desired.length();
    targetPsi[i] = mag > 1e-4 ? Math.atan2(desired.dot(e2[i]), desired.dot(e1[i])) : 0;
    const x = THREE.MathUtils.clamp((mag - 0.22) / 0.48, 0, 1);
    targetWeight[i] = Math.max(lw, x * x * (3 - 2 * x));
    // Allow full 360° corkscrew roll rate inside helix loops while keeping non-helix transitions gentle
    maxRateArr[i] = THREE.MathUtils.lerp(0.08, 0.65, lw) * ds;
  }

  let thetaCur = targetPsi[0];
  if (closeLoop) {
    for (let i = 0; i < M; i++) {
      const lw = sampleMeta[i].loopWeight || 0;
      const gain = THREE.MathUtils.lerp(Math.min(0.35, 0.14 * ds + 0.04), 0.72, lw);
      const diff = wrapPi(targetPsi[i] - thetaCur);
      const step = THREE.MathUtils.clamp(diff * gain * targetWeight[i], -maxRateArr[i], maxRateArr[i]);
      thetaCur += step;
    }
  }

  const thetaUnwrapped = new Float64Array(M);
  thetaUnwrapped[0] = thetaCur;
  for (let i = 1; i < M; i++) {
    const lw = sampleMeta[i].loopWeight || 0;
    const gain = THREE.MathUtils.lerp(Math.min(0.35, 0.14 * ds + 0.04), 0.72, lw);
    const diff = wrapPi(targetPsi[i] - thetaCur);
    const step = THREE.MathUtils.clamp(diff * gain * targetWeight[i], -maxRateArr[i], maxRateArr[i]);
    thetaCur += step;
    thetaUnwrapped[i] = thetaCur;
  }

  let totalShift = 0;
  if (closeLoop && M > 2) {
    const lw0 = sampleMeta[0].loopWeight || 0;
    const gain0 = THREE.MathUtils.lerp(Math.min(0.35, 0.14 * ds + 0.04), 0.72, lw0);
    const stepEnd = THREE.MathUtils.clamp(
      wrapPi(targetPsi[0] - thetaUnwrapped[M - 1]) * gain0 * targetWeight[0],
      -maxRateArr[0],
      maxRateArr[0]
    );
    const endPred = thetaUnwrapped[M - 1] + stepEnd;
    const seamErr = wrapPi(thetaUnwrapped[0] - endPred);
    totalShift = Math.round((endPred + seamErr - thetaUnwrapped[0]) / (2 * Math.PI)) * 2 * Math.PI;
    for (let i = 0; i < M; i++) {
      thetaUnwrapped[i] += (i / M) * seamErr;
    }
  }

  let thetaSmooth = Float64Array.from(thetaUnwrapped);
  for (let pass = 0; pass < 14; pass++) {
    const next = new Float64Array(M);
    for (let i = 0; i < M; i++) {
      let prevVal, nextVal;
      if (closeLoop) {
        prevVal = i === 0 ? thetaSmooth[M - 1] - totalShift : thetaSmooth[i - 1];
        nextVal = i === M - 1 ? thetaSmooth[0] + totalShift : thetaSmooth[i + 1];
      } else {
        prevVal = thetaSmooth[Math.max(0, i - 1)];
        nextVal = thetaSmooth[Math.min(M - 1, i + 1)];
      }
      next[i] = 0.5 * thetaSmooth[i] + 0.25 * prevVal + 0.25 * nextVal;
    }
    thetaSmooth = next;
  }

  const normals = new Array(M);
  const binormals = new Array(M);
  for (let i = 0; i < M; i++) {
    const c = Math.cos(thetaSmooth[i]);
    const s = Math.sin(thetaSmooth[i]);
    normals[i] = e1[i].clone().multiplyScalar(c).addScaledVector(e2[i], s).normalize();
    binormals[i] = new THREE.Vector3().crossVectors(tangents[i], normals[i]).normalize();
  }

  const toWorldFinal = (pt) => new THREE.Vector3(
    (pt.x - structure.center.x) * WORLD_SCALE,
    (pt.y - structure.center.y) * WORLD_SCALE + totalYShift,
    (pt.z - structure.center.z) * WORLD_SCALE
  );

  return {
    chain,
    residues,
    nRes,
    closeLoop,
    smoothing,
    helixLoopScale,
    yShift: totalYShift,
    toWorld: toWorldFinal,
    rawPoints,
    controlPoints,
    nativeEndU: chromosome ? nativeEndU : undefined,
    // Inverse mapping for the exact bead under the cart, independent of
    // render sampling. Only biological knots enter this lookup.
    genomicKnots: chromosome ? Float64Array.from(ctrlMeta.slice(0, nProteinCtrl), m => m.resFloat) : null,
    curve,
    totalLength,
    ds,
    M,
    points,
    tangents,
    normals,
    binormals,
    curvatures,
    bendSpeeds: bendSpeedLimits(curvatures, ds, closeLoop, smoothing),
    sampleMeta,
    minTrackY,
    maxTrackY
  };
}

/**
 * Interpolates position, orthonormal frame { tangent, normal, binormal }, curvature,
 * and residue metadata at normalized arc-length progress u in [0, 1].
 */
export function sampleTrackAtU(track, uRaw) {
  const { M, closeLoop, points, tangents, normals, binormals, curvatures, sampleMeta } = track;
  let u = uRaw;
  if (closeLoop) {
    u = ((u % 1) + 1) % 1;
  } else {
    u = THREE.MathUtils.clamp(u, 0, 1);
  }

  const f = u * (closeLoop ? M : M - 1);
  const i0 = Math.floor(f) % M;
  const i1 = closeLoop ? (i0 + 1) % M : Math.min(M - 1, i0 + 1);
  const alpha = f - Math.floor(f);

  let position, tangent;
  let meta = alpha < 0.5 ? sampleMeta[i0] : sampleMeta[i1];
  let resFloat = sampleMeta[i0].isLift || sampleMeta[i1].isLift
    ? meta.resFloat
    : THREE.MathUtils.lerp(sampleMeta[i0].resFloat, sampleMeta[i1].resFloat, alpha);

  if (track.genomicKnots) {
    const spans = track.controlPoints.length - (closeLoop ? 0 : 1);
    const t = track.curve.getUtoTmapping(u);
    // Evaluate the centerline itself so the cart does not move along chords
    // at the sampled-ring boundaries. The tangent step is local to one knot.
    position = track.curve.getPoint(t);
    const delta = 0.001 / spans;
    const before = t - delta;
    const after = t + delta;
    const ta = before < 0 ? (closeLoop ? 1 + before : 0) : before;
    const tb = after > 1 ? (closeLoop ? after - 1 : 1) : after;
    tangent = track.curve.getPoint(tb).sub(track.curve.getPoint(ta)).normalize();
    if (tangent.lengthSq() === 0) tangent.copy(tangents[i0]);

    const knot = t * spans;
    const lastNative = track.genomicKnots.length - 1;
    const lo = Math.min(lastNative, Math.floor(knot));
    const hi = Math.min(lastNative, lo + 1);
    const isLift = closeLoop && knot > lastNative + 1e-9;
    resFloat = THREE.MathUtils.lerp(track.genomicKnots[lo], track.genomicKnots[hi], knot - lo);
    const resIdx = Math.round(resFloat);
    const residue = track.residues[resIdx];
    meta = {...meta, u, t, segFloat: knot, resFloat, resIdx, residue, isLift, ss: isLift ? 'LIFT' : residue.ss};
  } else {
    position = new THREE.Vector3().lerpVectors(points[i0], points[i1], alpha);
    tangent = new THREE.Vector3().lerpVectors(tangents[i0], tangents[i1], alpha).normalize();
  }

  const normal = new THREE.Vector3().lerpVectors(normals[i0], normals[i1], alpha);
  normal.addScaledVector(tangent, -normal.dot(tangent)).normalize();
  const binormal = new THREE.Vector3().crossVectors(tangent, normal).normalize();
  const curvature = new THREE.Vector3().lerpVectors(curvatures[i0], curvatures[i1], alpha);

  return {
    u,
    position,
    tangent,
    normal,
    binormal,
    curvature,
    meta,
    resFloat
  };
}

/**
 * Computes coaster cart speed (in m/s) and vertical/lateral G-forces.
 */
export function stepCoasterPhysics(track, state, dt, params) {
  const {
    speedMultiplier: targetMultiplier = 1.0,
    physicsMode = 'physics'
  } = params;

  // Ease changes in the user's speed setting independently of gravity and
  // braking. A downhill cart should also slow down when the rider turns it down.
  const previousMultiplier = state.appliedMultiplier ?? targetMultiplier;
  const speedMultiplier = Math.abs(targetMultiplier - previousMultiplier) < 0.001
    ? targetMultiplier : THREE.MathUtils.damp(previousMultiplier, targetMultiplier, 9, dt);
  state.appliedMultiplier = speedMultiplier;
  const baseCruiseSpeed = 17.5 * speedMultiplier; // brisk speed to power smoothly through 360° helix loops!
  const sample = sampleTrackAtU(track, state.u);

  const previousSpeed = state.speed ? state.speed * (speedMultiplier / previousMultiplier) : baseCruiseSpeed;
  let speed = previousSpeed;

  if (physicsMode === 'constant') {
    speed = baseCruiseSpeed;
  } else {
    const g = 9.81 * 1.35;
    const inHelixLoop = (sample.meta.loopWeight || 0) > 0.25;
    if (sample.meta.isLift || (sample.tangent.y > 0.18 && speed < baseCruiseSpeed * (inHelixLoop ? 0.92 : 0.68))) {
      // LSM magnetic boost entering/climbing vertical loops or return lift so loops never stall at the apex!
      const liftSpeed = baseCruiseSpeed * (inHelixLoop ? 0.96 : (sample.meta.isLift ? 0.92 : 0.70));
      speed = THREE.MathUtils.lerp(speed, Math.max(speed, liftSpeed), Math.min(1, dt * 4.5));
    } else {
      const slopeAccel = -g * sample.tangent.y * speedMultiplier;
      const targetTop = baseCruiseSpeed * 1.15;
      const drag = 0.22 * (speed - targetTop);
      speed += (slopeAccel - drag) * dt;
    }
    const minSpeed = Math.max(3.5, (inHelixLoop ? 11.5 : 5.5) * speedMultiplier);
    const maxSpeed = 52.0 * Math.max(0.6, speedMultiplier);
    speed = THREE.MathUtils.clamp(speed, minSpeed, maxSpeed);
    const distance = sample.u * (track.closeLoop ? track.M : track.M - 1);
    const i = Math.floor(distance), next = track.closeLoop ? (i + 1) % track.M : Math.min(i + 1, track.M - 1);
    const bendSpeed = THREE.MathUtils.lerp(track.bendSpeeds[i], track.bendSpeeds[next], distance - i) * speedMultiplier;
    const stepScale = dt * speedMultiplier * speedMultiplier;
    speed = Math.min(speed, Math.max(bendSpeed, previousSpeed - 6 * stepScale), previousSpeed + 9 * stepScale);
  }

  const du = (speed * dt) / Math.max(1, track.totalLength);
  let nextU = state.u + du;
  let reachedEnd = false;
  if (track.closeLoop) {
    nextU = ((nextU % 1) + 1) % 1;
  } else if (nextU >= 1) {
    nextU = 1;
    reachedEnd = true;
  }

  const worldUp = new THREE.Vector3(0, 1, 0);
  const centripetalAcc = sample.curvature.clone().multiplyScalar(speed * speed);
  const perceivedUpAcc = centripetalAcc.addScaledVector(worldUp, 9.81);
  const gForce = THREE.MathUtils.clamp(perceivedUpAcc.dot(sample.normal) / 9.81, -1.5, 5.5);

  state.u = nextU;
  state.speed = speed;
  state.gForce = THREE.MathUtils.lerp(state.gForce ?? 1.0, gForce, Math.min(1, dt * 10));
  state.isOnLift = sample.meta.isLift || (physicsMode === 'physics' && !((sample.meta.loopWeight || 0) > 0.25) && sample.tangent.y > 0.25 && speed <= baseCruiseSpeed * 0.72);

  return { reachedEnd, sample: sampleTrackAtU(track, state.u) };
}
