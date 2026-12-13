import * as THREE from 'three';

// One draw call for the moving cart and its fading wake, or for a guided
// contact between two source positions. Screen-space marks stay legible
// on a whole chromosome, even when the track passes behind another fold.
const segments = 36;

export class OrbitLocator extends THREE.Points {
  constructor(pixelRatio) {
    const geometry = new THREE.BufferGeometry();
    const position = new THREE.BufferAttribute(new Float32Array((segments + 1) * 3), 3);
    geometry.setAttribute('position', position.setUsage(THREE.DynamicDrawUsage));
    super(geometry, new THREE.ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
      uniforms: { pixelRatio: { value: pixelRatio }, steps: { value: segments }, pair: { value: false }, scaleFactor: { value: 1 } },
      vertexShader: `
        uniform float pixelRatio, steps;
        uniform bool pair;
        varying float t;
        void main() {
          t = float(gl_VertexID) / steps;
          float size = t == 1. ? 48. : 2. + 4. * t;
          if (pair) size = (t == 0. || t == 1.) ? 38. : 5.;
          gl_PointSize = size * pixelRatio;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        }`,
      fragmentShader: `
        uniform bool pair;
        uniform float scaleFactor;
        varying float t;
        void main() {
          float r = length(gl_PointCoord - .5) * 2.;
          vec3 accent = pair && t < 1. ? vec3(.36, .93, 1.) : vec3(1., .506, .314);
          vec3 ink = vec3(.09, .05, .11);
          if (pair && t > 0. && t < 1.) {
            gl_FragColor = vec4(mix(accent, ink, smoothstep(.47, .84, r)), 1. - smoothstep(.7, 1., r));
          } else if (!pair && t < 1.) {
            gl_FragColor = vec4(accent, t*t * (1. - smoothstep(.3, 1., r)));
          } else {
            float d = r * 24. / scaleFactor;
            float glow = .44 * (1. - smoothstep(10., 24., d));
            // At chromosome scale nearby points may be only a few pixels
            // apart. Keep the true centers and switch to solid colored cores.
            float small = 1. - smoothstep(.55, .9, scaleFactor);
            vec3 rgb = mix(vec3(1.), ink, smoothstep(4., 5., d));
            rgb = mix(rgb, accent, smoothstep(7., 8., d));
            rgb = mix(rgb, accent, small);
            rgb = mix(rgb, ink, smoothstep(10. - 2.*small, 11., d));
            float outer = smoothstep(11., 12., d);
            if (pair && t == 0.) glow = max(glow, small * .7 * (1. - smoothstep(.32, .74, r)));
            gl_FragColor = vec4(mix(rgb, mix(accent, ink, small), outer), mix(1., glow, outer));
          }
        }`
    }));
    this.renderOrder = 1000;
    this.frustumCulled = false;
    this.visible = false;
    this.start = new THREE.Vector3();
    this.end = new THREE.Vector3();
  }

  _prepare(steps, pair, scale = 1) {
    this.geometry.setDrawRange(0, steps + 1);
    this.material.uniforms.pair.value = pair;
    this.material.uniforms.steps.value = steps;
    this.material.uniforms.scaleFactor.value = scale;
    const positions = this.geometry.attributes.position;
    positions.needsUpdate = true;
    return positions;
  }

  showPair([active, partner], camera, width, height) {
    camera.updateMatrixWorld();
    const a = this.start.copy(partner).project(camera);
    const b = this.end.copy(active).project(camera);
    const gap = Math.hypot((a.x - b.x) * width, (a.y - b.y) * height) / 2;
    const steps = THREE.MathUtils.clamp(Math.round(gap / 6), 1, segments);
    const positions = this._prepare(steps, true, THREE.MathUtils.clamp(gap / 20, .38, 1));
    // Draw the active point last so its orange ring stays visible.
    for (let i = 0; i <= steps; i++) {
      a.lerpVectors(partner, active, i / steps);
      positions.setXYZ(i, a.x, a.y, a.z);
    }
  }

  follow(track, u, lead, metersPerPixel) {
    const { points, closeLoop, M, totalLength } = track;
    const positions = this._prepare(segments, false);
    // Sample the same centerline as the rails. Seeking, pausing and restarting
    // cannot leave a streak across the screen, even for a very long chromosome.
    const span = Math.min(0.04, 60 * metersPerPixel / totalLength, closeLoop ? 1 : u);
    for (let i = 0; i < segments; i++) {
      const p = u - (1 - i / segments) * span;
      const f = (p < 0 ? p + 1 : p) * (closeLoop ? M : M - 1);
      const j = Math.floor(f);
      const point = this.start.lerpVectors(points[j % M], points[(j + 1) % M], f - j);
      positions.setXYZ(i, point.x, point.y, point.z);
    }
    positions.setXYZ(segments, lead.x, lead.y, lead.z);
  }
}
