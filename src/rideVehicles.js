import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const CARTS = [
  { id: 'comet', name: 'Comet', thumbnail: './carts/comet.webp' },
  { id: 'pulse', name: 'Pulse', thumbnail: './carts/pulse.webp' },
  { id: 'nova', name: 'Nova', thumbnail: './carts/nova.webp' }
];

// Each section describes a rounded cross-section perpendicular to the rails:
// [position along Z, half width, lower edge, upper edge]. The nose points down -Z.
function shell(sections) {
  const ringSize = 20;
  const positions = [],
    faces = [];
  const rounded = (v) => Math.sign(v) * Math.pow(Math.abs(v), 0.53);
  for (const [z, width, bottom, top] of sections) {
    const start = positions.length / 3;
    for (let i = 0; i < ringSize; i++) {
      const angle = (2 * Math.PI * i) / ringSize;
      const x = width * rounded(Math.cos(angle));
      const y = (top + bottom + (top - bottom) * rounded(Math.sin(angle))) / 2;
      positions.push(x, y, z);
      if (!start) continue;
      const a = start + i,
        b = start + ((i + 1) % ringSize);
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

const paintColors = { comet: '#ff382b', pulse: '#00dff5', nova: '#ffb31a' };

export function createCartMesh(id = 'comet', isLead = true, gauge = 0.48) {
  const color = paintColors[id] || paintColors.comet;
  const paint = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.24,
    metalness: 0.27,
    emissive: color,
    emissiveIntensity: 0.19
  });
  const graphite = new THREE.MeshStandardMaterial({ color: '#17213a', roughness: 0.46 });
  const rubber = new THREE.MeshStandardMaterial({ color: '#0a1020', roughness: 0.8 });
  const metal = new THREE.MeshStandardMaterial({ color: '#b5c6dc', roughness: 0.25, metalness: 0.47 });
  const accent = new THREE.MeshStandardMaterial({
    color: id === 'pulse' ? '#3851ff' : '#f6f5ed',
    roughness: 0.28
  });
  const headlamp = new THREE.MeshBasicMaterial({
    color: id === 'nova' ? '#fff3bc' : '#b8ffff',
    toneMapped: false
  });
  const taillamp = new THREE.MeshBasicMaterial({ color: '#ff304a', toneMapped: false });

  // Batch by finish. Both cars share the renderer with a dense molecular scene.
  const parts = new Map();
  function add(material, geometry, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    const part = geometry.index ? geometry.toNonIndexed() : geometry;
    part.deleteAttribute('uv');
    part.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z);
    if (!parts.has(material)) parts.set(material, []);
    parts.get(material).push(part);
  }
  function box(material, size, position, radius = 0.025, ...rotation) {
    add(material, new RoundedBoxGeometry(...size, 1, radius), ...position, ...rotation);
  }
  function rail(material, radius, points) {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
    add(material, new THREE.TubeGeometry(curve, points.length * 3, radius, 8, false));
  }
  function disc(material, radius, length, x, y, z, front = false) {
    const angle = Math.PI / 2;
    add(
      material,
      new THREE.CylinderGeometry(radius, radius, length, 20),
      x,
      y,
      z,
      front ? angle : 0,
      0,
      front ? 0 : angle
    );
  }

  const sides = [-1, 1];
  box(graphite, [1.14, 0.15, 2.12], [0, 0.26, 0], 0.07);
  for (const side of sides) {
    for (const z of [-0.73, 0.73]) {
      box(graphite, [0.072, 0.445, 0.154], [side * (gauge - 0.117), 0.04, z], 0.035);
      disc(rubber, 0.14, 0.272, side * (gauge + 0.054), 0.206, z);
      disc(metal, 0.103, 0.02, side * (gauge + 0.19), 0.206, z);
      disc(graphite, 0.074, 0.024, side * (gauge + 0.194), 0.206, z);
      disc(paint, 0.044, 0.027, side * (gauge + 0.204), 0.206, z);
      disc(rubber, 0.09, 0.225, side * (gauge + 0.01), -0.156, z);
      disc(metal, 0.054, 0.025, side * (gauge + 0.123), -0.156, z);
      disc(graphite, 0.025, 0.025, side * (gauge + 0.137), -0.156, z);
    }
  }

  // Recessed bucket seat, padded bolster and lap restraint sit below the eye rig.
  box(rubber, [0.87, 0.13, 1.04], [0, 0.39, 0.09], 0.06);
  box(graphite, [0.84, 0.78, 0.22], [0, 0.75, 0.6], 0.09, -0.16);
  box(paint, [0.58, 0.34, 0.22], [0, 1.11, 0.68], 0.095);
  box(rubber, [0.46, 0.22, 0.12], [0, 1.115, 0.585], 0.057);
  for (const side of sides) {
    box(paint, [0.14, 0.62, 0.33], [0.36 * side, 0.755, 0.49], 0.065, -0.18);
    box(metal, [0.12, 0.06, 0.028], [0.19 * side, 0.965, 0.511]);
    box(graphite, [0.13, 0.13, 1.04], [side * 0.43, 0.525, 0.005], 0.06);
    box(taillamp, [0.31, 0.058, 0.05], [side * 0.36, 0.46, 1.054]);
  }
  rail(metal, 0.03, [
    [-0.44, 0.44, -0.44],
    [-0.4, 0.65, -0.48],
    [-0.27, 0.68, -0.49],
    [0.27, 0.68, -0.49],
    [0.4, 0.65, -0.48],
    [0.44, 0.44, -0.44]
  ]);
  box(rubber, [0.64, 0.085, 0.09], [0, 0.68, -0.49], 0.04);
  box(paint, [1.1, 0.3, 0.38], [0, 0.44, 0.875], 0.08);

  if (id === 'nova') {
    // Rounded touring car, chrome beltline, wraparound bumper and circular lamps.
    box(paint, [1.32, 0.43, 0.95], [0, 0.46, -0.771], 0.2);
    box(metal, [1.36, 0.11, 0.39], [0, 0.29, -1.129], 0.055);
    box(graphite, [0.5, 0.18, 0.07], [0, 0.476, -1.23], 0.035);
    for (const y of [0.43, 0.48, 0.53]) box(metal, [0.41, 0.014, 0.025], [0, y, -1.266]);
    for (const s of sides) {
      box(paint, [0.22, 0.44, 1.78], [s * 0.557, 0.483, 0.18], 0.107);
      box(accent, [0.05, 0.14, 1.88], [s * 0.648, 0.49, 0.053]);
      box(metal, [0.048, 0.041, 1.95], [s * 0.647, 0.57, 0.047]);
      disc(metal, 0.139, 0.11, s * 0.42, 0.507, -1.18, true);
      disc(headlamp, 0.103, 0.04, s * 0.42, 0.507, -1.238, true);
      box(graphite, [0.071, 0.023, 0.65], [s * 0.075, 0.671, -0.765]);
      rail(metal, 0.029, [
        [s * 0.56, 0.67, -0.17],
        [s * 0.55, 0.756, 0],
        [s * 0.55, 0.78, 0.63],
        [s * 0.52, 0.65, 0.858]
      ]);
    }
  } else if (id === 'pulse') {
    // Split outriggers with horizontal running lights and a blue central keel.
    add(
      accent,
      shell([
        [-1.44, 0.12, 0.26, 0.3],
        [-1.1, 0.36, 0.23, 0.52],
        [-0.58, 0.46, 0.25, 0.63],
        [-0.43, 0.46, 0.3, 0.53]
      ])
    );
    for (const s of sides) {
      add(
        paint,
        shell([
          [-1.4, 0.04, 0.35, 0.419],
          [-1.19, 0.122, 0.279, 0.53],
          [-0.69, 0.17, 0.265, 0.7],
          [0.253, 0.153, 0.29, 0.58],
          [0.785, 0.166, 0.32, 0.837],
          [1.13, 0.109, 0.48, 0.965]
        ]),
        s * 0.523
      );
      add(
        accent,
        shell([
          [-1.03, 0.035, 0.35, 0.429],
          [-0.28, 0.115, 0.32, 0.558],
          [0.88, 0.121, 0.38, 0.599],
          [1.09, 0.061, 0.458, 0.578]
        ]),
        s * 0.608
      );
      rail(headlamp, 0.024, [
        [s * 0.43, 0.483, -1.22],
        [s * 0.556, 0.489, -1.278],
        [s * 0.636, 0.52, -1.149],
        [s * 0.671, 0.547, -0.854]
      ]);
      box(headlamp, [0.045, 0.034, 1.36], [s * 0.729, 0.471, 0.173], 0.016, 0.058);
      box(taillamp, [0.106, 0.327, 0.04], [s * 0.522, 0.745, 1.134]);
    }
    box(metal, [0.76, 0.078, 0.11], [0, 0.654, -0.68], 0.035);
  } else {
    // Narrow racing nose, contrasting centre stripe and a high rear wing.
    const hood = [
      [-1.49, 0.175, 0.257, 0.34],
      [-1.35, 0.26, 0.22, 0.431],
      [-0.79, 0.35, 0.25, 0.606],
      [-0.49, 0.53, 0.26, 0.64],
      [-0.35, 0.55, 0.27, 0.51]
    ];
    add(paint, shell(hood));
    add(accent, shell(hood.map(([z, w, low, top]) => [z, w * 0.225, top - 0.029, top + 0.009])));
    box(graphite, [1.36, 0.078, 0.27], [0, 0.231, -1.29], 0.034);
    box(paint, [1.37, 0.1, 0.235], [0, 0.922, 0.968], 0.041, -0.1);
    for (const s of sides) {
      box(graphite, [0.078, 0.497, 0.104], [s * 0.359, 0.698, 0.902], 0.018, 0.25);
      box(graphite, [0.052, 0.2, 0.31], [s * 0.675, 0.929, 0.954]);
      box(paint, [0.075, 0.19, 0.34], [s * 0.654, 0.303, -1.29]);
      add(
        paint,
        shell([
          [-1.21, 0.06, 0.27, 0.347],
          [-1.0, 0.117, 0.219, 0.483],
          [-0.45, 0.168, 0.237, 0.59],
          [0.2, 0.15, 0.25, 0.56],
          [0.73, 0.163, 0.255, 0.701],
          [1.022, 0.135, 0.26, 0.592]
        ]),
        s * 0.492
      );
      box(headlamp, [0.157, 0.056, 0.111], [s * 0.476, 0.46, -1.007], 0.027, -0.32);
      box(accent, [0.035, 0.07, 0.81], [s * 0.636, 0.46, 0.2], 0.016, -0.1);
      for (const z of [-0.34, -0.46, -0.58]) {
        box(graphite, [0.038, 0.146, 0.051], [s * 0.645, 0.39, z], 0.018, 0.44);
      }
    }
  }

  const group = new THREE.Group();
  group.name = id;
  if (!isLead) group.scale.z = 0.865;
  for (const [material, geometries] of parts) {
    group.add(new THREE.Mesh(mergeGeometries(geometries), material));
  }
  return group;
}
