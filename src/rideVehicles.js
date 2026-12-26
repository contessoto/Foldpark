import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const CARTS = [
  { id: 'comet', name: 'Comet', thumbnail: './carts/comet.webp' },
  { id: 'pulse', name: 'Pulse', thumbnail: './carts/pulse.webp' },
  { id: 'nova', name: 'Nova', thumbnail: './carts/nova.webp' },
  { id: 'jet', name: 'Skylark', thumbnail: './carts/jet.webp' },
  { id: 'capsule', name: 'Orbit', thumbnail: './carts/capsule.webp' }
];

// High-resolution lofted aerodynamic body shell with Catmull-Rom longitudinal smoothing
// so curved hoods and sidepods reflect crisp clearcoat highlights without polygonal faceting.
function shell(sections, ringSize = 36, subSteps = 3) {
  const dense = [];
  if (sections.length >= 3 && subSteps > 1) {
    const curves = [0, 1, 2, 3].map((col) =>
      new THREE.CatmullRomCurve3(sections.map((s, idx) => new THREE.Vector3(idx, s[col], 0)))
    );
    const total = (sections.length - 1) * subSteps;
    for (let step = 0; step <= total; step++) {
      const t = step / total;
      dense.push([
        curves[0].getPoint(t).y,
        Math.max(0.005, curves[1].getPoint(t).y),
        curves[2].getPoint(t).y,
        curves[3].getPoint(t).y
      ]);
    }
  } else {
    dense.push(...sections);
  }

  const positions = [];
  const faces = [];
  const rounded = (v) => Math.sign(v) * Math.pow(Math.abs(v), 0.56);
  for (const [z, width, bottom, top] of dense) {
    const start = positions.length / 3;
    for (let i = 0; i < ringSize; i++) {
      const angle = (2 * Math.PI * i) / ringSize;
      const x = width * rounded(Math.cos(angle));
      const y = (top + bottom + (top - bottom) * rounded(Math.sin(angle))) / 2;
      positions.push(x, y, z);
      if (!start) continue;
      const a = start + i;
      const b = start + ((i + 1) % ringSize);
      faces.push(a - ringSize, b - ringSize, a, a, b - ringSize, b);
    }
  }
  const last = positions.length / 3 - ringSize;
  for (let i = 1; i < ringSize - 1; i++) {
    faces.push(0, i + 1, i, last, last + i, last + i + 1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(faces);
  geometry.computeVertexNormals();
  return geometry;
}

const LIVERIES = {
  comet:   { body: '#e52521', accent: '#f8fafc', spring: '#f59e0b', lamp: '#e0f7ff', tail: '#ff2442' },
  pulse:   { body: '#00c8e8', accent: '#1e3a8a', spring: '#38bdf8', lamp: '#ccfaff', tail: '#ff2e63' },
  nova:    { body: '#f59e0b', accent: '#fef8e6', spring: '#ef4444', lamp: '#fff5cc', tail: '#ff2a3c' },
  jet:     { body: '#1d4ed8', accent: '#f1f5f9', spring: '#fbbf24', lamp: '#d8f8ff', tail: '#ff3355' },
  capsule: { body: '#7e22ce', accent: '#f3e8ff', spring: '#e879f9', lamp: '#f0e6ff', tail: '#ff3de0' }
};

function makeCartShadowTexture() {
  const w = 64, h = 128;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w * 2 - 1;
      const v = (y + 0.5) / h * 2 - 1;
      // Stronger occlusion along the left/right rail bands (|u| ~ 0.68) + soft central chassis shadow
      const railMask = Math.exp(-16 * (Math.abs(u) - 0.66) ** 2) * Math.exp(-2.1 * v * v);
      const bodyMask = Math.exp(-2.8 * u * u - 2.2 * v * v);
      const alpha = Math.min(1, Math.max(0, 0.62 * railMask + 0.44 * bodyMask - 0.04));
      const idx = (y * w + x) * 4;
      data[idx] = 3;
      data[idx + 1] = 6;
      data[idx + 2] = 16;
      data[idx + 3] = Math.round(alpha * 255);
    }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function buildSpokedWheelUnit(tireRadius, tireWidth, tireMat, alloyMat, darkMat, capColorMat, verticalAxis = false) {
  const wheelGroup = new THREE.Group();
  const rotZ = verticalAxis ? 0 : Math.PI / 2;

  const tire = new THREE.Mesh(new THREE.CylinderGeometry(tireRadius, tireRadius, tireWidth, 22), tireMat);
  tire.rotation.z = rotZ;
  wheelGroup.add(tire);

  const rimR = tireRadius * 0.72;
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(rimR, rimR, tireWidth * 1.04, 18), alloyMat);
  rim.rotation.z = rotZ;
  wheelGroup.add(rim);

  const recess = new THREE.Mesh(new THREE.CylinderGeometry(rimR * 0.76, rimR * 0.76, tireWidth * 1.06, 14), darkMat);
  recess.rotation.z = rotZ;
  wheelGroup.add(recess);

  // 5 machined spokes so wheel rotation is visibly crisp in Chase & close views
  const spokeGeom = new THREE.BoxGeometry(
    verticalAxis ? rimR * 1.42 : tireWidth * 1.1,
    verticalAxis ? tireWidth * 1.1 : rimR * 1.42,
    tireRadius * 0.16
  );
  for (let s = 0; s < 3; s++) {
    const spoke = new THREE.Mesh(spokeGeom, alloyMat);
    if (verticalAxis) spoke.rotation.y = (s / 3) * Math.PI;
    else spoke.rotation.x = (s / 3) * Math.PI;
    wheelGroup.add(spoke);
  }

  const cap = new THREE.Mesh(new THREE.CylinderGeometry(tireRadius * 0.28, tireRadius * 0.28, tireWidth * 1.16, 10), capColorMat);
  cap.rotation.z = rotZ;
  wheelGroup.add(cap);

  return wheelGroup;
}

function buildHelicalSpringGeometry(p0, p1, radius = 0.036, turns = 5.5) {
  const dir = new THREE.Vector3().subVectors(p1, p0);
  const len = dir.length();
  dir.normalize();
  const ref = Math.abs(dir.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const u = new THREE.Vector3().crossVectors(dir, ref).normalize();
  const v = new THREE.Vector3().crossVectors(dir, u).normalize();

  const pts = [];
  const samples = 44;
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const ang = t * turns * Math.PI * 2;
    const taper = Math.sin(Math.min(1, t * 8) * Math.PI * 0.5) * Math.sin(Math.min(1, (1 - t) * 8) * Math.PI * 0.5);
    const r = radius * (0.55 + 0.45 * taper);
    const pt = p0.clone()
      .addScaledVector(dir, t * len)
      .addScaledVector(u, Math.cos(ang) * r)
      .addScaledVector(v, Math.sin(ang) * r);
    pts.push(pt);
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  return new THREE.TubeGeometry(curve, 44, 0.0085, 6, false);
}

export function createCartMesh(id = 'comet', isLead = true, gauge = 0.48) {
  const liv = LIVERIES[id] || LIVERIES.comet;

  // Physically based automotive clearcoat, satin carbon-fiber, billet alloy, polyurethane, and optical visor
  const paint = new THREE.MeshPhysicalMaterial({
    color: liv.body,
    roughness: 0.17,
    metalness: 0.42,
    clearcoat: 1.0,
    clearcoatRoughness: 0.065,
    reflectivity: 1.0,
    envMapIntensity: 1.38,
    emissive: liv.body,
    emissiveIntensity: 0.018
  });
  const graphite = new THREE.MeshPhysicalMaterial({
    color: '#111827',
    roughness: 0.34,
    metalness: 0.24,
    clearcoat: 0.32,
    clearcoatRoughness: 0.26,
    envMapIntensity: 1.15
  });
  const rubber = new THREE.MeshStandardMaterial({
    color: '#151c2c',
    roughness: 0.62,
    metalness: 0.08
  });
  const metal = new THREE.MeshPhysicalMaterial({
    color: '#d4e0ee',
    roughness: 0.19,
    metalness: 0.91,
    clearcoat: 0.35,
    envMapIntensity: 1.35
  });
  const gunmetal = new THREE.MeshStandardMaterial({
    color: '#263449',
    roughness: 0.32,
    metalness: 0.78
  });
  const accent = new THREE.MeshPhysicalMaterial({
    color: liv.accent,
    roughness: 0.20,
    metalness: 0.22,
    clearcoat: 0.88,
    clearcoatRoughness: 0.09,
    envMapIntensity: 1.25
  });
  const springMat = new THREE.MeshStandardMaterial({
    color: liv.spring,
    roughness: 0.24,
    metalness: 0.52
  });
  const visorGlass = new THREE.MeshPhysicalMaterial({
    color: '#7dd3fc',
    transparent: true,
    opacity: 0.28,
    roughness: 0.05,
    metalness: 0.12,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.6,
    depthWrite: false
  });
  const headlamp = new THREE.MeshStandardMaterial({
    color: liv.lamp,
    emissive: liv.lamp,
    emissiveIntensity: 1.85,
    roughness: 0.12
  });
  const taillamp = new THREE.MeshStandardMaterial({
    color: liv.tail,
    emissive: liv.tail,
    emissiveIntensity: 1.85,
    roughness: 0.12
  });

  // Separate Track-Locked Bogies from Suspended Coachwork so suspension can breathe under G-load
  const bogieParts = new Map();
  const bodyParts = new Map();

  function addTo(targetMap, material, geometry, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    const part = geometry.index ? geometry.toNonIndexed() : geometry;
    part.deleteAttribute('uv');
    part.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z);
    if (!targetMap.has(material)) targetMap.set(material, []);
    targetMap.get(material).push(part);
  }

  const add = (mat, geom, ...args) => addTo(bodyParts, mat, geom, ...args);
  const addBogie = (mat, geom, ...args) => addTo(bogieParts, mat, geom, ...args);

  function box(material, size, position, radius = 0.025, ...rotation) {
    add(material, new RoundedBoxGeometry(...size, 2, radius), ...position, ...rotation);
  }
  function bogieBox(material, size, position, radius = 0.018, ...rotation) {
    addBogie(material, new RoundedBoxGeometry(...size, 2, radius), ...position, ...rotation);
  }
  function rail(material, radius, points, toBogie = false) {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
    (toBogie ? addBogie : add)(material, new THREE.TubeGeometry(curve, points.length * 4, radius, 10, false));
  }
  function disc(material, radius, length, x, y, z, front = false) {
    const angle = Math.PI / 2;
    add(
      material,
      new THREE.CylinderGeometry(radius, radius, length, 24),
      x,
      y,
      z,
      front ? angle : 0,
      0,
      front ? 0 : angle
    );
  }

  const rootGroup = new THREE.Group();
  rootGroup.name = id;
  if (!isLead) rootGroup.scale.z = 0.88;

  const bogiesGroup = new THREE.Group();
  const bodyGroup = new THREE.Group();
  rootGroup.add(bogiesGroup, bodyGroup);

  const roadWheels = [];
  const upstopWheels = [];
  const guideWheels = [];

  const sides = [-1, 1];
  const rRail = 0.068;
  const rRoad = 0.096;
  const rUpstop = 0.066;
  const rGuide = 0.064;

  // 1. Articulated Tri-Wheel Coaster Bogies + Tandem Road Wheels + Coil-Over Shocks at 4 Corners
  for (const side of sides) {
    for (const zBogie of [-0.72, 0.72]) {
      const outerCarrierX = side * (gauge + 0.168);

      // CNC billet outer bogie side-frame & tandem rocker beam (proudly outboard so visible in Chase view!)
      bogieBox(metal, [0.052, 0.078, 0.36], [outerCarrierX, 0.172, zBogie], 0.016);
      bogieBox(gunmetal, [0.056, 0.34, 0.122], [outerCarrierX, 0.018, zBogie], 0.02);
      // Lower up-stop caliper jaw wrapping under the outer-bottom of the rail
      bogieBox(gunmetal, [0.155, 0.048, 0.11], [side * (gauge + 0.092), -0.138, zBogie], 0.014);
      // Upper bridge arm linking bogie carrier to lower chassis pivot
      bogieBox(metal, [0.185, 0.044, 0.105], [side * (gauge + 0.065), 0.228, zBogie], 0.014, 0, 0, -side * 0.16);

      // Tandem Top Road Wheels riding directly on top of the burnished steel rail crown (y = +0.068 + rRoad)
      for (const dz of [-0.122, 0.122]) {
        const w = buildSpokedWheelUnit(rRoad, 0.072, rubber, metal, graphite, paint, false);
        w.position.set(side * (gauge + 0.018), rRail + rRoad - 0.003, zBogie + dz);
        bogiesGroup.add(w);
        roadWheels.push({ mesh: w, radius: rRoad });
        // Axle bolt cap on outer carrier
        addBogie(
          metal,
          new THREE.CylinderGeometry(0.020, 0.020, 0.052, 8),
          outerCarrierX + side * 0.022,
          rRail + rRoad - 0.003,
          zBogie + dz,
          0,
          0,
          Math.PI / 2
        );
      }

      // Bottom Up-Stop Wheel clamped beneath outer-lower rail quadrant (clears inner-bottom rail shoes)
      const upWheel = buildSpokedWheelUnit(rUpstop, 0.056, rubber, metal, graphite, gunmetal, false);
      upWheel.position.set(side * (gauge + 0.020), -(rRail + rUpstop - 0.004), zBogie);
      bogiesGroup.add(upWheel);
      upstopWheels.push({ mesh: upWheel, radius: rUpstop });

      // Horizontal Outer Side-Guide Wheel rolling along the outer rail cheek
      const gWheel = buildSpokedWheelUnit(rGuide, 0.048, rubber, metal, graphite, paint, true);
      gWheel.position.set(side * (gauge + rRail + rGuide - 0.004), 0.008, zBogie);
      bogiesGroup.add(gWheel);
      guideWheels.push({ mesh: gWheel, radius: rGuide, side });

      // Inclined Outboard Coil-Over Shock Absorber (Helical Spring + Chrome Damper Piston + Reservoir)
      const pLower = new THREE.Vector3(side * (gauge + 0.152), 0.218, zBogie);
      const pUpper = new THREE.Vector3(side * 0.495, 0.455, zBogie * 0.90);
      const shockDir = new THREE.Vector3().subVectors(pUpper, pLower);
      const shockLen = shockDir.length();
      const shockMid = pLower.clone().lerp(pUpper, 0.5);
      const shockQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), shockDir.clone().normalize());
      const shockEuler = new THREE.Euler().setFromQuaternion(shockQuat);

      // Chrome damper shaft + upper anodized body
      addBogie(
        metal,
        new THREE.CylinderGeometry(0.013, 0.013, shockLen, 10),
        shockMid.x,
        shockMid.y,
        shockMid.z,
        shockEuler.x,
        shockEuler.y,
        shockEuler.z
      );
      const upperCan = pLower.clone().lerp(pUpper, 0.72);
      addBogie(
        gunmetal,
        new THREE.CylinderGeometry(0.025, 0.025, shockLen * 0.46, 10),
        upperCan.x,
        upperCan.y,
        upperCan.z,
        shockEuler.x,
        shockEuler.y,
        shockEuler.z
      );
      addBogie(springMat, buildHelicalSpringGeometry(
        pLower.clone().lerp(pUpper, 0.14),
        pLower.clone().lerp(pUpper, 0.84),
        0.035,
        5.5
      ));
    }
  }

  // 2. Sealed Carbon-Fiber Chassis Monocoque Tub, Cockpit Coaming, Aero Wind-Visor & Rear Diffuser
  box(graphite, [1.12, 0.14, 2.16], [0, 0.26, 0.01], 0.055);
  // Sealed cockpit floorwell & front bulkhead so track/spine never leaks through cockpit floor
  box(graphite, [0.92, 0.24, 1.32], [0, 0.36, -0.05], 0.04);
  // Sculpted carbon cockpit dash coaming + brushed alloy instrument lip (visible at lower edge of First Person!)
  box(graphite, [0.94, 0.13, 0.32], [0, 0.61, -0.53], 0.048, 0.22);
  rail(metal, 0.016, [
    [-0.44, 0.56, -0.45],
    [-0.36, 0.655, -0.58],
    [0, 0.675, -0.64],
    [0.36, 0.655, -0.58],
    [0.44, 0.56, -0.45]
  ]);
  // Subtle illuminated cockpit horizon sync strip recessed into dash coaming
  box(headlamp, [0.24, 0.012, 0.018], [0, 0.652, -0.56], 0.004);

  // Curved Low-Profile Smoked Polycarbonate Aero Wind-Deflector Lip (sits comfortably below eye horizon)
  const visorPts = [
    [-0.41, 0.61, -0.47],
    [-0.33, 0.695, -0.60],
    [0, 0.725, -0.66],
    [0.33, 0.695, -0.60],
    [0.41, 0.61, -0.47]
  ];
  const visorShape = new THREE.BufferGeometry();
  const vVerts = [];
  const vIdx = [];
  const lowCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.42, 0.56, -0.46),
    new THREE.Vector3(-0.34, 0.63, -0.59),
    new THREE.Vector3(0, 0.65, -0.65),
    new THREE.Vector3(0.34, 0.63, -0.59),
    new THREE.Vector3(0.42, 0.56, -0.46)
  ]);
  const highCurve = new THREE.CatmullRomCurve3(visorPts.map((p) => new THREE.Vector3(...p)));
  const vSegs = 24;
  for (let i = 0; i <= vSegs; i++) {
    const t = i / vSegs;
    const pL = lowCurve.getPoint(t);
    const pH = highCurve.getPoint(t);
    vVerts.push(pL.x, pL.y, pL.z, pH.x, pH.y, pH.z);
    if (i < vSegs) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      vIdx.push(a, c, b, b, c, d, a, b, c, b, d, c);
    }
  }
  visorShape.setAttribute('position', new THREE.Float32BufferAttribute(vVerts, 3));
  visorShape.setIndex(vIdx);
  visorShape.computeVertexNormals();
  const visorMesh = new THREE.Mesh(visorShape, visorGlass);
  visorMesh.renderOrder = 4;
  bodyGroup.add(visorMesh);

  // Bucket Seat, Bolstered Backrest, Alloy Roll Hoop & Hydraulic Over-Lap Restraint Bar
  box(rubber, [0.84, 0.13, 0.96], [0, 0.40, 0.12], 0.05);
  box(graphite, [0.84, 0.80, 0.21], [0, 0.76, 0.60], 0.085, -0.16);
  box(paint, [0.58, 0.34, 0.21], [0, 1.12, 0.68], 0.09);
  box(rubber, [0.46, 0.22, 0.11], [0, 1.12, 0.585], 0.052);
  // Brushed alloy twin roll-bar hoop behind headrest (looks heroic in Chase view!)
  rail(metal, 0.026, [
    [-0.31, 0.88, 0.70],
    [-0.27, 1.27, 0.75],
    [0, 1.31, 0.76],
    [0.27, 1.27, 0.75],
    [0.31, 0.88, 0.70]
  ]);

  for (const side of sides) {
    box(paint, [0.14, 0.62, 0.33], [0.36 * side, 0.755, 0.49], 0.06, -0.18);
    box(metal, [0.12, 0.055, 0.03], [0.19 * side, 0.965, 0.511], 0.008);
    box(graphite, [0.13, 0.14, 1.06], [side * 0.435, 0.525, 0.01], 0.055);
    // Hydraulic lap-bar damper cylinders
    disc(metal, 0.022, 0.26, side * 0.38, 0.54, -0.43, false);
    if (id === 'jet') {
      box(graphite, [0.25, 0.078, 0.055], [side * 0.238, 0.538, 1.122], 0.016);
      box(taillamp, [0.21, 0.044, 0.035], [side * 0.238, 0.538, 1.142], 0.01);
    } else {
      box(graphite, [0.34, 0.082, 0.062], [side * 0.355, 0.465, 1.045], 0.018);
      box(taillamp, [0.29, 0.044, 0.036], [side * 0.355, 0.465, 1.066], 0.01);
    }
  }

  // Brushed billet lap-restraint bar + sculpted grip bolster
  rail(metal, 0.028, [
    [-0.43, 0.44, -0.43],
    [-0.39, 0.64, -0.47],
    [-0.26, 0.67, -0.48],
    [0.26, 0.67, -0.48],
    [0.39, 0.64, -0.47],
    [0.43, 0.44, -0.43]
  ]);
  box(rubber, [0.60, 0.08, 0.086], [0, 0.67, -0.48], 0.038);

  // Rear painted valence + sculpted carbon Venturi diffuser fins + rear coupler hitch
  box(paint, [1.10, 0.29, 0.38], [0, 0.45, 0.875], 0.075);
  box(graphite, [0.92, 0.12, 0.24], [0, 0.27, 0.98], 0.03);
  for (const fx of [-0.30, -0.10, 0.10, 0.30]) {
    box(graphite, [0.024, 0.13, 0.22], [fx, 0.25, 1.02], 0.006);
  }
  // Front & rear forged coupler clevis lugs
  bogieBox(metal, [0.12, 0.065, 0.14], [0, 0.23, 1.08], 0.015);
  bogieBox(metal, [0.11, 0.065, 0.14], [0, 0.23, -1.12], 0.015);

  // 3. Distinct Coachwork for all 5 Vehicles (Comet, Pulse, Nova, Skylark/jet, Orbit/capsule)
  if (id === 'jet') {
    function foil(material, outline, depth, x, y, z, ...angles) {
      const shape = new THREE.Shape(outline.map(([a, b]) => new THREE.Vector2(a, b)));
      const panel = new THREE.ExtrudeGeometry(shape, {
        depth, bevelSegments: 3, bevelThickness: 0.01, bevelSize: 0.012
      });
      add(material, panel.translate(0, 0, -depth / 2), x, y, z, ...angles);
    }
    const fuselage = [
      [-1.64, 0.03, 0.314, 0.35],
      [-1.43, 0.178, 0.275, 0.448],
      [-1.10, 0.338, 0.246, 0.544],
      [-0.75, 0.504, 0.244, 0.628],
      [-0.465, 0.57, 0.256, 0.626],
      [-0.37, 0.566, 0.301, 0.50]
    ];
    add(accent, shell(fuselage));
    add(paint, shell(fuselage.map(([z, w, , top]) => [z, w * 0.30, top - 0.03, top + 0.014])));
    add(paint, shell([
      [0.59, 0.54, 0.31, 0.76], [0.78, 0.56, 0.33, 0.89], [1.13, 0.44, 0.42, 0.76]
    ]));
    for (const s of sides) {
      box(accent, [0.174, 0.32, 1.42], [s * 0.51, 0.472, 0.17], 0.074);
      box(paint, [0.113, 0.055, 1.39], [s * 0.518, 0.617, 0.15], 0.022);
      foil(accent, [[s * 0.37, -0.415], [s * 1.42, 0.258], [s * 1.4, 0.695], [s * 0.37, 0.59]],
        0.058, 0, 0.55, 0, Math.PI / 2);
      foil(paint, [[s * 1.31, 0.179], [s * 1.61, 0.38], [s * 1.59, 0.72], [s * 1.31, 0.693]],
        0.072, 0, 0.55, 0, Math.PI / 2);
      box(taillamp, [0.06, 0.075, 0.225], [s * 1.59, 0.578, 0.47]);
      foil(paint, [[-0.47, 0.61], [-0.98, 1.32], [-1.16, 1.32], [-1.08, 0.6]],
        0.065, s * 0.35, 0, 0, 0, Math.PI / 2, -s * 0.21);
      foil(accent, [[-0.887, 1.197], [-0.94, 1.265], [-1.15, 1.265], [-1.14, 1.197]],
        0.077, s * 0.35, 0, 0, 0, Math.PI / 2, -s * 0.21);

      const x = s * 0.857;
      disc(paint, 0.207, 0.986, x, 0.504, 0.167, true);
      disc(metal, 0.215, 0.071, x, 0.504, -0.33, true);
      disc(rubber, 0.176, 0.012, x, 0.504, -0.365, true);
      for (let blade = 0; blade < 12; blade++) {
        const angle = (blade / 6) * Math.PI;
        add(metal, new THREE.BoxGeometry(0.026, 0.115, 0.012),
          x - 0.106 * Math.sin(angle), 0.504 + 0.106 * Math.cos(angle), -0.376, 0, 0, angle + 0.28);
      }
      disc(headlamp, 0.055, 0.026, x, 0.504, -0.38, true);
      disc(graphite, 0.175, 0.156, x, 0.504, 0.716, true);
      disc(headlamp, 0.131, 0.014, x, 0.504, 0.797, true);
      disc(paint, 0.092, 0.012, x, 0.504, 0.808, true);
      rail(headlamp, 0.022, [[s * 0.216, 0.528, -1.06], [s * 0.31, 0.576, -0.859], [s * 0.42, 0.617, -0.67]]);
    }
  } else if (id === 'capsule') {
    const nose = (material, width, height, depth) => {
      const dome = new THREE.SphereGeometry(1, 40, 22, Math.PI, Math.PI);
      add(material, dome.scale(width, height, depth), 0, 0.448, -0.46);
    };
    nose(paint, 0.675, 0.25, 0.913);
    nose(graphite, 0.692, 0.121, 0.94);
    nose(headlamp, 0.696, 0.036, 0.95);
    add(accent, new THREE.TorusGeometry(0.616, 0.081, 14, 56), 0, 0.789, 0.819);
    add(taillamp, new THREE.TorusGeometry(0.614, 0.024, 10, 56), 0, 0.789, 0.749);
    disc(graphite, 0.32, 0.2, 0, 0.728, 0.957, true);
    disc(accent, 0.246, 0.11, 0, 0.728, 1.042, true);
    disc(paint, 0.191, 0.09, 0, 0.728, 1.061, true);
    for (const s of sides) {
      const x = s * 0.611;
      add(paint, new THREE.SphereGeometry(1, 28, 20).scale(0.217, 0.242, 1.06), x, 0.497, -0.004);
      add(accent, new THREE.SphereGeometry(1, 28, 20).scale(0.21, 0.177, 0.903), s * 0.661, 0.507, -0.114);
      disc(metal, 0.195, 0.115, s * 0.836, 0.522, 0.055);
      disc(graphite, 0.147, 0.042, s * 0.879, 0.522, 0.055);
      disc(taillamp, 0.101, 0.025, s * 0.895, 0.522, 0.055);
      disc(paint, 0.064, 0.025, s * 0.9, 0.522, 0.055);
      disc(paint, 0.235, 0.472, x, 0.621, 0.789, true);
      disc(accent, 0.236, 0.086, x, 0.621, 1.026, true);
      disc(graphite, 0.193, 0.114, x, 0.621, 1.073, true);
      disc(taillamp, 0.153, 0.035, x, 0.621, 1.121, true);
      disc(headlamp, 0.092, 0.027, x, 0.621, 1.13, true);
      rail(taillamp, 0.018, [[s * 0.602, 0.628, -0.878], [s * 0.635, 0.709, -0.56], [s * 0.624, 0.734, -0.194]]);
      rail(accent, 0.04, [[s * 0.25, 0.656, -0.537], [s * 0.174, 0.663, -0.907], [s * 0.079, 0.536, -1.244]]);
    }
  } else if (id === 'nova') {
    box(paint, [1.32, 0.43, 0.95], [0, 0.46, -0.771], 0.2);
    box(metal, [1.36, 0.11, 0.39], [0, 0.29, -1.129], 0.055);
    box(graphite, [0.52, 0.19, 0.075], [0, 0.476, -1.23], 0.035);
    for (const y of [0.43, 0.48, 0.53]) box(metal, [0.43, 0.015, 0.028], [0, y, -1.266]);
    for (const s of sides) {
      box(paint, [0.22, 0.44, 1.78], [s * 0.557, 0.483, 0.18], 0.107);
      box(accent, [0.05, 0.14, 1.88], [s * 0.648, 0.49, 0.053]);
      box(metal, [0.048, 0.041, 1.95], [s * 0.647, 0.57, 0.047]);
      disc(metal, 0.142, 0.115, s * 0.42, 0.507, -1.18, true);
      disc(graphite, 0.118, 0.045, s * 0.42, 0.507, -1.225, true);
      disc(headlamp, 0.098, 0.036, s * 0.42, 0.507, -1.242, true);
      box(metal, [0.062, 0.024, 0.66], [s * 0.075, 0.675, -0.765], 0.008);
      rail(metal, 0.029, [
        [s * 0.56, 0.67, -0.17],
        [s * 0.55, 0.756, 0],
        [s * 0.55, 0.78, 0.63],
        [s * 0.52, 0.65, 0.858]
      ]);
    }
  } else if (id === 'pulse') {
    add(
      accent,
      shell([
        [-1.44, 0.12, 0.26, 0.30],
        [-1.10, 0.36, 0.23, 0.52],
        [-0.58, 0.46, 0.25, 0.63],
        [-0.43, 0.46, 0.30, 0.53]
      ])
    );
    for (const s of sides) {
      add(
        paint,
        shell([
          [-1.40, 0.045, 0.35, 0.419],
          [-1.19, 0.126, 0.279, 0.53],
          [-0.69, 0.174, 0.265, 0.70],
          [0.253, 0.156, 0.29, 0.58],
          [0.785, 0.168, 0.32, 0.837],
          [1.13, 0.112, 0.48, 0.965]
        ]),
        s * 0.523
      );
      add(
        accent,
        shell([
          [-1.03, 0.038, 0.35, 0.429],
          [-0.28, 0.118, 0.32, 0.558],
          [0.88, 0.124, 0.38, 0.599],
          [1.09, 0.064, 0.458, 0.578]
        ]),
        s * 0.608
      );
      rail(headlamp, 0.022, [
        [s * 0.43, 0.483, -1.22],
        [s * 0.556, 0.489, -1.278],
        [s * 0.636, 0.52, -1.149],
        [s * 0.671, 0.547, -0.854]
      ]);
      box(headlamp, [0.042, 0.03, 1.36], [s * 0.729, 0.471, 0.173], 0.014, 0.058);
      box(taillamp, [0.096, 0.31, 0.038], [s * 0.522, 0.745, 1.134], 0.012);
    }
    box(metal, [0.76, 0.072, 0.10], [0, 0.648, -0.68], 0.03);
  } else {
    // Comet: Sculpted Grand-Prix Launch Coaster Nose, Carbon Front Splitter, Recessed LED Projector & Bi-Plane Rear Wing
    const hood = [
      [-1.51, 0.165, 0.255, 0.345],
      [-1.34, 0.258, 0.224, 0.438],
      [-0.96, 0.335, 0.238, 0.555],
      [-0.64, 0.475, 0.254, 0.632],
      [-0.46, 0.538, 0.262, 0.638],
      [-0.35, 0.548, 0.272, 0.515]
    ];
    add(paint, shell(hood));
    add(accent, shell(hood.map(([z, w, , top]) => [z, w * 0.215, top - 0.026, top + 0.010])));
    // Carbon front aero splitter + machined tie-rods
    box(graphite, [1.38, 0.064, 0.30], [0, 0.226, -1.295], 0.028);
    for (const s of sides) {
      disc(metal, 0.008, 0.11, s * 0.28, 0.285, -1.36, false);
    }
    // Sculpted rear GT wing + carbon swan-neck pylons + endplates
    box(paint, [1.40, 0.072, 0.25], [0, 0.94, 0.97], 0.032, -0.12);
    box(graphite, [1.36, 0.024, 0.09], [0, 0.968, 1.05], 0.01, -0.24);
    for (const s of sides) {
      box(graphite, [0.056, 0.51, 0.115], [s * 0.345, 0.71, 0.905], 0.018, 0.24);
      box(graphite, [0.044, 0.22, 0.33], [s * 0.695, 0.94, 0.96], 0.016);
      box(paint, [0.068, 0.18, 0.34], [s * 0.665, 0.298, -1.29], 0.018);
      add(
        paint,
        shell([
          [-1.22, 0.062, 0.27, 0.35],
          [-1.00, 0.122, 0.22, 0.488],
          [-0.45, 0.172, 0.237, 0.594],
          [0.20, 0.154, 0.25, 0.564],
          [0.73, 0.166, 0.255, 0.704],
          [1.03, 0.136, 0.26, 0.595]
        ]),
        s * 0.495
      );
      // Recessed dark projector headlamp bezel + crisp LED DRL blade (replaces flat cyan block!)
      box(graphite, [0.182, 0.072, 0.135], [s * 0.478, 0.468, -0.995], 0.026, -0.28);
      box(headlamp, [0.146, 0.034, 0.085], [s * 0.478, 0.474, -1.022], 0.014, -0.28);
      box(accent, [0.034, 0.066, 0.84], [s * 0.638, 0.462, 0.19], 0.015, -0.1);
      for (const z of [-0.34, -0.46, -0.58]) {
        box(graphite, [0.038, 0.146, 0.048], [s * 0.648, 0.392, z], 0.014, 0.44);
      }
    }
  }

  for (const [material, geometries] of bogieParts) {
    const merged = mergeGeometries(geometries);
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    bogiesGroup.add(mesh);
  }

  for (const [material, geometries] of bodyParts) {
    const merged = mergeGeometries(geometries);
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    bodyGroup.add(mesh);
  }

  // 4. Soft Rail & Cross-Tie Contact Shadow Receiver riding directly on the rail plane under the cart
  const shadowTex = makeCartShadowTexture();
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(gauge * 2.95, 2.55),
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2
    })
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.set(0, 0.015, 0.02);
  shadowPlane.renderOrder = -2;
  bogiesGroup.add(shadowPlane);

  rootGroup.userData.ultraRig = {
    bodyGroup,
    bogiesGroup,
    shadowPlane,
    roadWheels,
    upstopWheels,
    guideWheels
  };

  return rootGroup;
}

// Updates spinning road/upstop/guide wheels and subtle G-force/lateral suspension travel.
export function animateCartDynamics(carContainer, arcMeters, gForce = 1.0, lateralTilt = 0, reducedMotion = false, showContactShadow = true) {
  const cartRoot = carContainer.children[0];
  const rig = cartRoot?.userData?.ultraRig;
  if (!rig) return;

  if (rig.shadowPlane) rig.shadowPlane.visible = showContactShadow;

  for (const w of rig.roadWheels) {
    w.mesh.rotation.x = -arcMeters / w.radius;
  }
  for (const w of rig.upstopWheels) {
    w.mesh.rotation.x = arcMeters / w.radius;
  }
  for (const w of rig.guideWheels) {
    w.mesh.rotation.y = (w.side * arcMeters) / w.radius;
  }

  if (reducedMotion) {
    rig.bodyGroup.position.set(0, 0, 0);
    rig.bodyGroup.rotation.set(0, 0, 0);
    return;
  }

  // Subtle physical coil-over compression (~1.8 cm max) & body roll (~1.6° max) under G-loads
  const heave = THREE.MathUtils.clamp(-(gForce - 1.0) * 0.0085, -0.022, 0.016);
  const roll = THREE.MathUtils.clamp(lateralTilt * 0.028, -0.032, 0.032);
  rig.bodyGroup.position.y = heave;
  rig.bodyGroup.rotation.z = roll;
}

// Articulated heavy-duty steel A-frame drawbar & spherical Heim joint coupling leadCar to trailCar
export function createTrainCoupler() {
  const group = new THREE.Group();
  const alloy = new THREE.MeshPhysicalMaterial({
    color: '#cbd8e8',
    metalness: 0.9,
    roughness: 0.22,
    clearcoat: 0.35
  });
  const dark = new THREE.MeshStandardMaterial({
    color: '#1e293b',
    metalness: 0.65,
    roughness: 0.38
  });

  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 1, 12), dark);
  bar.rotation.x = Math.PI / 2;
  bar.castShadow = true;

  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.24, 12), alloy);
  collar.rotation.x = Math.PI / 2;

  const frontJoint = new THREE.Mesh(new THREE.SphereGeometry(0.058, 14, 10), alloy);
  const rearJoint = new THREE.Mesh(new THREE.SphereGeometry(0.058, 14, 10), alloy);

  group.add(bar, collar, frontJoint, rearJoint);
  group.userData = { bar, collar, frontJoint, rearJoint };
  return group;
}

const _hitchLead = new THREE.Vector3();
const _hitchTrail = new THREE.Vector3();
const _couplerDir = new THREE.Vector3();
const _zAxis = new THREE.Vector3(0, 0, 1);

export function updateTrainCoupler(coupler, leadCar, trailCar, visible = true) {
  if (!coupler) return;
  if (!visible || !leadCar.visible || !trailCar.visible) {
    coupler.visible = false;
    return;
  }

  leadCar.updateMatrixWorld(true);
  trailCar.updateMatrixWorld(true);
  _hitchLead.set(0, 0.23, 1.06).applyMatrix4(leadCar.matrixWorld);
  _hitchTrail.set(0, 0.23, -1.00 * 0.88).applyMatrix4(trailCar.matrixWorld);

  _couplerDir.subVectors(_hitchTrail, _hitchLead);
  const dist = _couplerDir.length();
  if (dist < 0.05 || dist > 4.5) {
    coupler.visible = false;
    return;
  }

  coupler.visible = true;
  coupler.position.copy(_hitchLead).lerp(_hitchTrail, 0.5);
  coupler.quaternion.setFromUnitVectors(_zAxis, _couplerDir.divideScalar(dist));

  const { bar, frontJoint, rearJoint } = coupler.userData;
  bar.scale.set(1, dist, 1);
  frontJoint.position.set(0, 0, -dist * 0.5);
  rearJoint.position.set(0, 0, +dist * 0.5);
}
