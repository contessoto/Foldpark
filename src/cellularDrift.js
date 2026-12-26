import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Smooth tileable 256x256 RGBA procedural noise texture (R: smooth value noise, G: cellular Worley distance, B/A: octave offsets)
function createCellularFieldTexture(random) {
  const size = 256;
  const grid = 16;
  const cellVals = new Float32Array(grid * grid);
  const featX = new Float32Array(grid * grid);
  const featY = new Float32Array(grid * grid);
  for (let i = 0; i < grid * grid; i++) {
    cellVals[i] = random();
    featX[i] = random();
    featY[i] = random();
  }

  const smooth = (t) => t * t * (3 - 2 * t);
  function valueNoise(u, v, freq) {
    const x = u * freq;
    const y = v * freq;
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = smooth(x - xi);
    const yf = smooth(y - yi);
    const idx = (ix, iy) => (((iy % freq) + freq) % freq) * grid + (((ix % freq) + freq) % freq);
    const v00 = cellVals[idx(xi, yi) % (grid * grid)];
    const v10 = cellVals[idx(xi + 1, yi) % (grid * grid)];
    const v01 = cellVals[idx(xi, yi + 1) % (grid * grid)];
    const v11 = cellVals[idx(xi + 1, yi + 1) % (grid * grid)];
    return THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(v00, v10, xf),
      THREE.MathUtils.lerp(v01, v11, xf),
      yf
    );
  }

  function worley(u, v, freq) {
    const x = u * freq;
    const y = v * freq;
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    let minD = 4.0;
    let secondD = 4.0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cx = ((xi + dx) % freq + freq) % freq;
        const cy = ((yi + dy) % freq + freq) % freq;
        const cell = (cy % grid) * grid + (cx % grid);
        const px = xi + dx + featX[cell];
        const py = yi + dy + featY[cell];
        const d = (x - px) ** 2 + (y - py) ** 2;
        if (d < minD) {
          secondD = minD;
          minD = d;
        } else if (d < secondD) {
          secondD = d;
        }
      }
    }
    minD = Math.sqrt(minD);
    secondD = Math.sqrt(secondD);
    return { f1: Math.min(1, minD), edge: Math.min(1, secondD - minD) };
  }

  const data = new Uint8Array(size * size * 4);
  for (let py = 0; py < size; py++) {
    const v = py / size;
    for (let px = 0; px < size; px++) {
      const u = px / size;
      const fbm = 0.55 * valueNoise(u, v, 8) + 0.30 * valueNoise(u + 0.31, v + 0.17, 16) + 0.15 * random() * 0.25;
      const w = worley(u, v, 10);
      const w2 = worley(u + 0.43, v + 0.29, 16);
      const o = (py * size + px) * 4;
      data[o]     = Math.round(THREE.MathUtils.clamp(fbm, 0, 1) * 255);
      data[o + 1] = Math.round(THREE.MathUtils.clamp(1.0 - w.edge * 1.35, 0, 1) * 255);
      data[o + 2] = Math.round(THREE.MathUtils.clamp(w.f1, 0, 1) * 255);
      data[o + 3] = Math.round(THREE.MathUtils.clamp(1.0 - w2.edge * 1.4, 0, 1) * 255);
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

// Direction-only dome keeps the light field continuous under a full inversion,
// with no seams at the poles. The same packed texture drives the membranes.
function createCytoplasmicSkyDome(fieldTex) {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    toneMapped: false,
    uniforms: {
      field: { value: fieldTex },
      uTime: { value: 0 }
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        gl_Position = clip.xyww;
      }
    `,
    fragmentShader: `
      uniform sampler2D field;
      uniform float uTime;
      varying vec3 vDir;

      void main() {
        vec3 d = normalize(vDir);
        vec2 drift = vec2(0.0006, -0.00035) * uTime;
        vec2 uv = d.xy + vec2(0.63, -0.49) * d.z;
        vec4 cloud = texture2D(field, uv * 0.29 + drift);
        vec4 detail = texture2D(field, (d.yz + vec2(-0.46, 0.61) * d.x) * 0.62 - drift);
        float haze = (cloud.r - 0.46) * 0.85 + (detail.r - 0.46) * 0.42;

        // Project streaks along the underwater light cone. The lookup only
        // varies slowly along its length, so these remain soft as the eye rolls.
        vec3 source = normalize(vec3(-0.17, 0.49, -0.86));
        float beam = dot(d, source);
        float side = dot(d, normalize(vec3(0.90, -0.33, -0.36)));
        vec2 rayUV = vec2(side / (1.42 - 0.57 * d.y), d.y * 0.066);
        vec4 scatter = texture2D(field, rayUV + 0.025 * cloud.rb + drift * 0.35);
        float rays = smoothstep(0.37, 0.79, scatter.r);
        float light = smoothstep(0.23, 1.0, beam);
        float lightCore = light * light * light;
        float counter = max(0.0, dot(d, normalize(vec3(0.37, 0.42, 0.83))));
        float lavender = max(0.0, dot(d, normalize(vec3(-0.91, -0.31, -0.28))));
        float altitude = smoothstep(-0.90, 0.63, d.y);
        float volume = 0.83 + 0.62 * haze;

        vec3 color = mix(vec3(0.014, 0.022, 0.066), vec3(0.042, 0.102, 0.178), altitude);
        color += vec3(0.042, 0.215, 0.244) * light * volume;
        color += vec3(0.10, 0.21, 0.19) * lightCore * (0.43 + rays * 0.49);
        color += vec3(0.055, 0.215, 0.27) * counter * counter * volume;
        color += vec3(0.121, 0.045, 0.224) * lavender * lavender * lavender * volume;
        // Cooler folds in the unlit half of the cell.
        float eddy = abs(d.y + 0.32 * d.z + 0.17 * d.x + haze * 0.34);
        color += vec3(0.062, 0.066, 0.125) * (1.0 - smoothstep(0.0, 0.53, eddy)) * volume;

        gl_FragColor = sRGBTransferEOTF(vec4(color, 1.0));
        #include <colorspace_fragment>
      }
    `
  });
  material.map = fieldTex;
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 28), material);
  dome.frustumCulled = false;
  dome.renderOrder = -1000;
  return dome;
}

// Abstract vesicles outside the track. Share a mesh, material and noise map.
function createParallaxOrganelles(random, fieldTex, scaleFactor = 1.0) {
  const count = Math.max(14, Math.round(52 * scaleFactor));
  // Indexed shells share displaced vertices between neighboring triangles.
  const segments = scaleFactor >= 0.75 ? 24 : 16;
  const baseGeom = new THREE.SphereGeometry(1, segments, segments * 0.625);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    uniforms: {
      field: { value: fieldTex },
      uTime: { value: 0 },
      uParkRadius: { value: 60 }
    },
    vertexShader: `
      attribute vec4 aTraits;
      attribute vec3 aTint;
      uniform float uTime;
      uniform float uParkRadius;
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      varying vec3 vTint;
      varying float vAlpha;

      void main() {
        vTint = aTint;
        vLocalPos = position + vec3(aTraits.x, 0.0, aTraits.x * 0.56);

        float phase = aTraits.x * 6.283185 + uTime * 0.20;
        float wobble = 1.0
          + 0.048 * sin(position.x * 3.1 + phase) * cos(position.y * 2.7 - phase * 0.7)
          + 0.032 * sin(position.z * 4.3 + phase * 1.3);
        mat4 model = modelMatrix * instanceMatrix;
        vec4 worldPos = model * vec4(position * wobble, 1.0);
        mat3 basis = mat3(model);
        vec3 scaleSq = vec3(dot(basis[0], basis[0]), dot(basis[1], basis[1]), dot(basis[2], basis[2]));
        vWorldNormal = normalize(basis * (normal / scaleSq));
        vViewDir = cameraPosition - worldPos.xyz;

        // Fade the entire instance before crossing its shell when orbiting.
        // Work in park radii, not meters: chromosome tracks can be far larger.
        float distanceR = length(cameraPosition - model[3].xyz) / uParkRadius;
        float nearFade = smoothstep(aTraits.w * 2.0, aTraits.w * 5.2 + 0.4, distanceR);
        float farFade = 1.0 - smoothstep(3.0, 9.0, distanceR);
        vAlpha = nearFade * farFade * aTraits.y * (1.1 - 0.075 * aTraits.z);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform sampler2D field;
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      varying vec3 vTint;
      varying float vAlpha;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(vViewDir);
        float ndv = clamp(dot(N, V), 0.0, 1.0);
        vec2 st = vLocalPos.xy + vec2(0.65, -0.42) * vLocalPos.z;
        vec4 membrane = texture2D(field, st * 0.31);
        vec4 lumen = texture2D(field, (vLocalPos.zy - vec2(0.63, 0.37) * vLocalPos.x) * 0.41
                                + 0.06 * membrane.rb);
        float flecks = 1.0 - smoothstep(0.02, 0.155, lumen.b);
        float tissue = smoothstep(0.55, 0.99, membrane.a) * (0.32 + 0.68 * lumen.r);

        // A second, fainter contour follows the inside of the shell.
        float rim = 1.0 - smoothstep(0.03, 0.39, ndv);
        float inner = 1.0 - smoothstep(0.0, 0.066, abs(ndv - 0.425 - 0.065 * (membrane.r - 0.5)));
        vec3 key = normalize(vec3(-0.17, 0.49, -0.86));
        float keyLit = 0.5 + 0.5 * dot(N, key);
        float spec = pow(max(0.0, dot(reflect(-key, N), V)), 42.0);
        float glow = (0.21 + 0.79 * keyLit * keyLit) * (0.64 + 0.62 * membrane.r);
        float edge = (0.59 * rim + 0.19 * inner) * glow;
        float body = 0.043 + 0.09 * tissue + 0.22 * flecks * lumen.r + 0.042 * membrane.r;
        float alpha = (body + edge + 0.3 * spec) * vAlpha;
        vec3 tint = vTint * (0.16 + 0.44 * glow + 0.13 * tissue);
        vec3 col = mix(tint, vec3(0.59, 0.89, 0.99), min(1.0, edge + spec * 0.73));
        gl_FragColor = vec4(col, min(0.54, alpha));
        #include <colorspace_fragment>
      }
    `
  });

  const mesh = new THREE.InstancedMesh(baseGeom, material, count);
  const traits = new Float32Array(count * 4);
  const tints = new Float32Array(count * 3);
  const palette = [
    new THREE.Color('#36b7bd'),
    new THREE.Color('#38bdf8'),
    new THREE.Color('#818cf8'),
    new THREE.Color('#a794ef'),
    new THREE.Color('#5eead4')
  ];

  // Relative positions let the same distribution fit any track.
  const dummy = new THREE.Object3D();
  const dir = new THREE.Vector3();
  const color = new THREE.Color();

  for (let i = 0; i < count; i++) {
    // Golden-angle Fibonacci distribution across three parallax depth shells
    const phi = Math.acos(1 - 2 * ((i + 0.5) / count));
    const theta = i * 2.3999632;
    dir.setFromSphericalCoords(1, phi, theta);
    // Keep horizon & upper dome richer; avoid clutter directly beneath pillar bases
    dir.y = dir.y * 0.87 + 0.10;
    dir.normalize();

    const shellLayer = i % 3;
    const distNorm = shellLayer === 0
      ? 1.58 + random() * 0.55
      : shellLayer === 1
        ? 2.25 + random() * 0.85
        : 3.20 + random() * 1.25;
    const radiusNorm = (shellLayer === 0 ? 0.11 : shellLayer === 1 ? 0.18 : 0.28) * (0.39 + 1.29 * random());

    dummy.position.copy(dir).multiplyScalar(distNorm);
    dummy.rotation.set(random() * Math.PI, random() * Math.PI, random() * Math.PI);
    // Slightly oblate/prolate biological vesicle proportions
    dummy.scale.set(
      radiusNorm * (0.88 + 0.26 * random()),
      radiusNorm * (0.78 + 0.28 * random()),
      radiusNorm * (0.88 + 0.26 * random())
    );
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);

    const cA = palette[i % palette.length];
    const cB = palette[(i + 2) % palette.length];
    color.lerpColors(cA, cB, random() * 0.65);
    tints[i * 3]     = color.r;
    tints[i * 3 + 1] = color.g;
    tints[i * 3 + 2] = color.b;

    traits[i * 4]     = random();
    traits[i * 4 + 1] = 0.68 + 0.32 * random();
    traits[i * 4 + 2] = distNorm;
    traits[i * 4 + 3] = radiusNorm;
  }

  baseGeom.setAttribute('aTraits', new THREE.InstancedBufferAttribute(traits, 4));
  baseGeom.setAttribute('aTint', new THREE.InstancedBufferAttribute(tints, 3));
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;
  mesh.renderOrder = -80;
  return mesh;
}

// Graceful 3D Cytoskeletal Microtubule & Actin Filament Arches framing the outer cellular space
// at 1.95..3.7 * parkRadius for sweeping architectural parallax during loops and drops.
function createCytoskeletalFilaments(random, filamentCount = 14) {
  const count = Math.max(4, filamentCount);
  const tubes = [];
  const up = new THREE.Vector3(0, 1, 0);

  for (let f = 0; f < count; f++) {
    const baseAz = (f / count) * Math.PI * 2 + (random() - 0.5) * 0.35;
    const dist = 1.95 + (f % 3) * 0.58 + random() * 0.35;
    const spanAngle = 0.75 + random() * 0.55;
    const elevStart = -0.22 + random() * 0.35;
    const elevPeak = 0.25 + random() * 0.52;
    const elevEnd = -0.18 + random() * 0.35;

    const pts = [];
    const knots = 6;
    for (let k = 0; k <= knots; k++) {
      const t = k / knots;
      const az = baseAz + (t - 0.5) * spanAngle;
      const arch = Math.sin(t * Math.PI);
      const y = THREE.MathUtils.lerp(elevStart, elevEnd, t) + arch * elevPeak;
      const r = dist * (1.0 + 0.08 * Math.sin(t * Math.PI * 2 + f));
      const pt = new THREE.Vector3(Math.cos(az) * r, y * r * 0.68, Math.sin(az) * r);
      pt.applyAxisAngle(up, 0.05 * Math.sin(k * 1.7));
      pts.push(pt);
    }

    const curve = new THREE.CatmullRomCurve3(pts);
    const radius = 0.008 + 0.008 * (f % 2) + 0.006 * random();
    const geom = new THREE.TubeGeometry(curve, 40, radius, 7, false);
    const nonIdx = geom.toNonIndexed();
    geom.dispose();

    const pos = nonIdx.getAttribute('position');
    const uvs = nonIdx.getAttribute('uv');
    const colors = new Float32Array(pos.count * 3);
    const colA = new THREE.Color(f % 2 === 0 ? '#22d3ee' : '#a78bfa');
    const colB = new THREE.Color(f % 3 === 0 ? '#34d399' : '#818cf8');
    const tmp = new THREE.Color();

    for (let v = 0; v < pos.count; v++) {
      const along = uvs ? uvs.getX(v) : 0.5;
      // Smoothly taper filament brightness to zero at both tips so strands emerge organically from mist
      const tipFade = Math.sin(THREE.MathUtils.clamp(along, 0, 1) * Math.PI);
      tmp.lerpColors(colA, colB, along).multiplyScalar(tipFade);
      colors[v * 3]     = tmp.r;
      colors[v * 3 + 1] = tmp.g;
      colors[v * 3 + 2] = tmp.b;
    }
    nonIdx.deleteAttribute('uv');
    nonIdx.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    tubes.push(nonIdx);
  }

  const merged = mergeGeometries(tubes, false);
  for (const t of tubes) t.dispose();

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uOpacity: { value: 0.095 }
    },
    vertexShader: `
      attribute vec3 color;
      varying vec3 vColor;
      varying vec3 vNormalW;
      varying vec3 vViewW;
      void main() {
        vColor = color;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewW = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      varying vec3 vColor;
      varying vec3 vNormalW;
      varying vec3 vViewW;
      void main() {
        float ndv = abs(dot(normalize(vNormalW), normalize(vViewW)));
        float rim = pow(1.0 - ndv, 1.8);
        float core = pow(ndv, 1.6);
        vec3 col = vColor * (0.45 * core + 1.15 * rim);
        float alpha = uOpacity * (0.28 + 0.72 * rim) * length(vColor);
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.36));
        #include <colorspace_fragment>
      }
    `
  });

  const mesh = new THREE.Mesh(merged, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -85;
  return mesh;
}

// Dual-scale 3D World-Space Cytosolic Micro-Particles & Depth Motes around the molecular structure.
// Provides subtle 3D parallax speed/depth cues in First Person and Chase views without visual clutter.
function createCytosolicMotes(random, particleScale = 1.0) {
  const count = Math.max(450, Math.round(2400 * particleScale));
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 4);
  const colors = new Float32Array(count * 3);

  const cyan = new THREE.Color('#67e8f9');
  const violet = new THREE.Color('#c4b5fd');
  const mint = new THREE.Color('#99f6e4');
  const white = new THREE.Color('#f8fafc');
  const tmp = new THREE.Color();
  const dir = new THREE.Vector3();

  for (let i = 0; i < count; i++) {
    // 35% inner park-ambient motes (0.35..1.45 * R), 65% outer spatial depth motes (1.45..4.2 * R)
    const inner = i < count * 0.35;
    dir.setFromSphericalCoords(1, Math.acos(1 - 2 * random()), random() * Math.PI * 2);
    const r = inner ? 0.30 + 1.15 * Math.cbrt(random()) : 1.45 + 2.85 * random();
    positions[i * 3]     = dir.x * r;
    positions[i * 3 + 1] = dir.y * r;
    positions[i * 3 + 2] = dir.z * r;

    tmp.lerpColors(cyan, i % 3 === 0 ? mint : violet, random());
    tmp.lerp(white, 0.35 + 0.45 * random());
    colors[i * 3]     = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;

    seeds[i * 4]     = ( inner ? 0.60 : 1.0 ) * (0.54 + 1.92 * random() ** 2); // point size
    seeds[i * 4 + 1] = (inner ? 0.24 : 0.36) * (0.4 + 0.6 * random());         // subtle alpha
    seeds[i * 4 + 2] = random() * Math.PI * 2;                                  // Brownian phase
    seeds[i * 4 + 3] = inner ? 0.014 : 0.028;                                   // drift amplitude
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    uniforms: {
      uTime: { value: 0 },
      uParkRadius: { value: 60 },
      uPixelRatio: { value: 1.5 }
    },
    vertexShader: `
      attribute vec4 aSeed;
      attribute vec3 color;
      uniform float uTime;
      uniform float uParkRadius;
      uniform float uPixelRatio;
      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        vColor = color;
        float ph = aSeed.z;
        vec3 drift = aSeed.w * vec3(
          sin(uTime * 0.42 + ph),
          cos(uTime * 0.31 + ph * 1.3),
          sin(uTime * 0.37 - ph * 0.8)
        );
        vec4 wp = modelMatrix * vec4(position + drift, 1.0);
        vec4 mv = viewMatrix * wp;
        float dist = max(0.1, -mv.z);

        // Avoid bright flashes from particles passing the camera.
        float nearComfort = smoothstep(0.10, 0.32, dist / uParkRadius);
        float farFade = 1.0 - smoothstep(uParkRadius * 3.4, uParkRadius * 5.6, dist);
        vAlpha = aSeed.y * nearComfort * farFade;

        gl_Position = projectionMatrix * mv;
        float worldSize = aSeed.x * uParkRadius * 0.014;
        gl_PointSize = clamp((worldSize * 290.0 * uPixelRatio) / dist, 1.2, 11.0);
      }
    `,
    fragmentShader: `
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vec2 p = gl_PointCoord - 0.5;
        float r2 = dot(p, p);
        if (r2 > 0.25) discard;
        float glow = 0.82 * exp(-24.0 * r2) + 0.22 * exp(-6.5 * r2);
        gl_FragColor = vec4(vColor, glow * vAlpha);
        #include <colorspace_fragment>
      }
    `
  });

  const points = new THREE.Points(geom, material);
  points.frustumCulled = false;
  points.renderOrder = -40;
  return points;
}

// Translucent basal cellular cortex membrane plane at y = -0.10 beneath support tower footings (y = 0),
// grounding vertical drops and giving subtle reflective biological membrane caustics.
function createBasalCortexFloor(fieldTex) {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    uniforms: {
      field: { value: fieldTex },
      uParkRadius: { value: 60 },
      uTime: { value: 0 }
    },
    vertexShader: `
      varying vec3 vWorld;
      varying vec2 vOffset;
      void main() {
        vOffset = (mat3(modelMatrix) * position).xz;
        vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D field;
      uniform float uParkRadius;
      uniform float uTime;
      varying vec3 vWorld;
      varying vec2 vOffset;

      void main() {
        float scale = 1.0 / max(28.0, uParkRadius * 0.85);
        vec2 uv1 = vOffset * scale + vec2(uTime * 0.002, -uTime * 0.0015);
        vec2 uv2 = vOffset * scale * 2.35 - vec2(uTime * 0.0012, uTime * 0.0021);
        vec4 s1 = texture2D(field, uv1);
        vec4 s2 = texture2D(field, uv2);

        float dist = length(vOffset) / max(24.0, uParkRadius);
        float radialFade = 1.0 - smoothstep(0.55, 1.75, dist);
        // Vanish completely at grazing angles and whenever camera is below/inverted so no horizon line ever appears in 360° loops!
        vec3 toCam = cameraPosition - vWorld;
        float viewElev = toCam.y / max(0.001, length(toCam));
        float angleFade = smoothstep(0.16, 0.48, viewElev);
        float fade = radialFade * angleFade;
        if (fade <= 0.002) discard;

        float cortexNet = pow(clamp(0.6 * s1.g + 0.4 * s2.a, 0.0, 1.0), 2.5);
        vec3 base = vec3(0.018, 0.032, 0.082);
        vec3 ridge = mix(vec3(0.03, 0.20, 0.30), vec3(0.14, 0.08, 0.28), s1.r);
        vec3 col = mix(base, ridge, 0.14 + 0.52 * cortexNet);

        gl_FragColor = sRGBTransferEOTF(vec4(col, fade * (0.20 + 0.16 * cortexNet)));
        #include <colorspace_fragment>
      }
    `
  });

  const mesh = new THREE.Mesh(new THREE.CircleGeometry(140, 64), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = -0.10;
  mesh.renderOrder = -20;
  return mesh;
}

export function installCellularDrift(scene, group, headlight, random, options = {}) {
  const organelleScale = options.organelleScale ?? 1.0;
  const filamentCount = options.filamentCount ?? 15;
  const particleScale = options.particleScale ?? 1.0;
  const pixelRatio = options.pixelRatio ?? 1.5;

  scene.background = new THREE.Color('#060b20');
  scene.fog = new THREE.FogExp2('#101738', 0.00055);
  headlight.intensity = 10;

  const fieldTex = createCellularFieldTexture(random);
  const skyDome = createCytoplasmicSkyDome(fieldTex);

  // World-space 3D parallax rig centered on the molecular park
  const parallaxRig = new THREE.Group();
  const organelles = createParallaxOrganelles(random, fieldTex, organelleScale);
  const filaments = createCytoskeletalFilaments(random, filamentCount);
  const motes = createCytosolicMotes(random, particleScale);
  motes.material.uniforms.uPixelRatio.value = pixelRatio;
  parallaxRig.add(filaments, organelles, motes);

  const floorRig = new THREE.Group();
  const cortexFloor = createBasalCortexFloor(fieldTex);
  floorRig.add(cortexFloor);

  // Cinematic 3-point bioluminescent PBR lighting (Key casts real shadows on Ultra/High!)
  const fill = new THREE.HemisphereLight('#d8eeff', '#4b3f8c', 1.38);
  const key = new THREE.DirectionalLight('#e8fbff', 2.45);
  key.name = 'mainKeyLight';
  key.position.set(-55, 78, 52);

  const rim = new THREE.DirectionalLight('#b278ff', 1.55);
  rim.position.set(46, 42, -72);

  const underBounce = new THREE.DirectionalLight('#22d3ee', 0.58);
  underBounce.position.set(18, -55, 32);

  group.add(skyDome, parallaxRig, floorRig, fill, key, rim, underBounce);

  let currentRadius = 60;
  const fit = (center, parkRadius) => {
    currentRadius = Math.max(18, parkRadius || 60);
    parallaxRig.position.copy(center);
    parallaxRig.scale.setScalar(currentRadius);

    const floorScale = Math.max(1, currentRadius / 55);
    floorRig.position.set(center.x, 0, center.z);
    floorRig.scale.setScalar(floorScale);

    const fogDensity = 0.00054 / Math.max(1, currentRadius / 60);
    scene.fog.density = fogDensity;
    organelles.material.uniforms.uParkRadius.value = currentRadius;
    motes.material.uniforms.uParkRadius.value = currentRadius;
    cortexFloor.material.uniforms.uParkRadius.value = currentRadius;
  };

  fit.advance = (elapsedTime, nextPixelRatio, onRide) => {
    // On the train use the actual viewing distance to separate overlapping
    // layers of rail. Keep the entire model legible in the orbit camera.
    const range = Math.sqrt(currentRadius / 60);
    scene.fog.density = onRide ? .011 / Math.min(2.8, Math.max(.9, range)) : .00054 / Math.max(1, currentRadius/60);
    skyDome.material.uniforms.uTime.value = elapsedTime;
    organelles.material.uniforms.uTime.value = elapsedTime;
    motes.material.uniforms.uTime.value = elapsedTime;
    cortexFloor.material.uniforms.uTime.value = elapsedTime;
    if (nextPixelRatio) motes.material.uniforms.uPixelRatio.value = nextPixelRatio;
  };

  return fit;
}
