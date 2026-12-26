import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// Per-theme HDR radiance environment palettes so metallic steel rails, machined wheel rims,
// chrome fasteners, and automotive clearcoat carts have crisp multi-directional reflections.
const ENV_PALETTES = {
  cellular: {
    zenith: '#0b183d',
    horizon: '#183766',
    nadir: '#060c1f',
    keyColor: '#d9fbff',
    keyIntensity: 5.2,
    keyPos: [-0.55, 0.72, 0.45],
    rimColor: '#a86bff',
    rimIntensity: 3.6,
    rimPos: [0.48, 0.36, -0.78],
    fillColor: '#36d6e7',
    fillIntensity: 2.5,
    fillPos: [0.68, -0.14, 0.55],
    envIntensity: 1.28
  },
  eclipse: {
    zenith: '#0d0d29',
    horizon: '#4a2335',
    nadir: '#070919',
    keyColor: '#ffaa5e',
    keyIntensity: 5.8,
    keyPos: [-0.65, 0.28, -0.58],
    rimColor: '#9fc5ff',
    rimIntensity: 3.2,
    rimPos: [0.55, 0.78, 0.46],
    fillColor: '#b967ff',
    fillIntensity: 1.8,
    fillPos: [0.1, -0.35, 0.85],
    envIntensity: 1.25
  },
  aurora: {
    zenith: '#1a3c4e',
    horizon: '#68a6ad',
    nadir: '#132833',
    keyColor: '#e6fbff',
    keyIntensity: 4.8,
    keyPos: [-0.55, 0.82, 0.52],
    rimColor: '#5eead4',
    rimIntensity: 3.4,
    rimPos: [0.62, 0.44, -0.62],
    fillColor: '#7dd3fc',
    fillIntensity: 2.1,
    fillPos: [0.2, -0.4, 0.7],
    envIntensity: 1.18
  },
  reef: {
    zenith: '#184e5f',
    horizon: '#589ba6',
    nadir: '#132d38',
    keyColor: '#fff6db',
    keyIntensity: 4.9,
    keyPos: [-0.5, 0.86, 0.48],
    rimColor: '#38bdf8',
    rimIntensity: 3.0,
    rimPos: [0.65, 0.35, -0.58],
    fillColor: '#f472b6',
    fillIntensity: 1.8,
    fillPos: [-0.3, -0.35, -0.65],
    envIntensity: 1.18
  },
  nebula: {
    zenith: '#0e1636',
    horizon: '#31255a',
    nadir: '#060919',
    keyColor: '#ffeed1',
    keyIntensity: 5.5,
    keyPos: [-0.58, 0.76, 0.52],
    rimColor: '#c084fc',
    rimIntensity: 3.5,
    rimPos: [0.62, 0.35, -0.68],
    fillColor: '#38bdf8',
    fillIntensity: 2.3,
    fillPos: [0.45, -0.25, 0.65],
    envIntensity: 1.28
  },
  night: {
    zenith: '#070e28',
    horizon: '#162854',
    nadir: '#040814',
    keyColor: '#dbeafe',
    keyIntensity: 5.0,
    keyPos: [0.55, 0.82, 0.40],
    rimColor: '#f472b6',
    rimIntensity: 3.4,
    rimPos: [-0.68, 0.32, -0.60],
    fillColor: '#22d3ee',
    fillIntensity: 2.4,
    fillPos: [0.15, -0.45, 0.72],
    envIntensity: 1.26
  },
  black: {
    zenith: '#141b29',
    horizon: '#243044',
    nadir: '#080b12',
    keyColor: '#ffffff',
    keyIntensity: 5.6,
    keyPos: [0.55, 0.80, 0.52],
    rimColor: '#94a3b8',
    rimIntensity: 3.1,
    rimPos: [-0.65, 0.42, -0.58],
    fillColor: '#cbd5e1',
    fillIntensity: 2.0,
    fillPos: [0.0, -0.5, 0.7],
    envIntensity: 1.22
  },
  day: {
    zenith: '#38bdf8',
    horizon: '#e0f2fe',
    nadir: '#166534',
    keyColor: '#fffbeb',
    keyIntensity: 5.8,
    keyPos: [0.52, 0.84, 0.42],
    rimColor: '#bae6fd',
    rimIntensity: 2.6,
    rimPos: [-0.65, 0.45, -0.55],
    fillColor: '#86efac',
    fillIntensity: 1.8,
    fillPos: [0.0, -0.6, 0.4],
    envIntensity: 1.08
  },
  lab: {
    zenith: '#1e293b',
    horizon: '#334155',
    nadir: '#0b1120',
    keyColor: '#ffffff',
    keyIntensity: 5.4,
    keyPos: [0.48, 0.84, 0.62],
    rimColor: '#38bdf8',
    rimIntensity: 3.3,
    rimPos: [-0.65, 0.42, -0.52],
    fillColor: '#94a3b8',
    fillIntensity: 2.0,
    fillPos: [0.25, -0.45, 0.65],
    envIntensity: 1.22
  }
};

export function generateThemePMREM(renderer, theme) {
  const cfg = ENV_PALETTES[theme] || ENV_PALETTES.cellular;
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileCubemapShader();

  const envScene = new THREE.Scene();

  // Smooth HDR spherical gradient dome + soft studio specular strip reflections
  const domeGeom = new THREE.SphereGeometry(40, 32, 20);
  const domeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    toneMapped: false,
    uniforms: {
      zenith: { value: new THREE.Color(cfg.zenith) },
      horizon: { value: new THREE.Color(cfg.horizon) },
      nadir: { value: new THREE.Color(cfg.nadir) },
      keyDir: { value: new THREE.Vector3(...cfg.keyPos).normalize() },
      keyCol: { value: new THREE.Color(cfg.keyColor).multiplyScalar(cfg.keyIntensity) },
      rimDir: { value: new THREE.Vector3(...cfg.rimPos).normalize() },
      rimCol: { value: new THREE.Color(cfg.rimColor).multiplyScalar(cfg.rimIntensity) },
      fillDir: { value: new THREE.Vector3(...cfg.fillPos).normalize() },
      fillCol: { value: new THREE.Color(cfg.fillColor).multiplyScalar(cfg.fillIntensity) }
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 zenith, horizon, nadir;
      uniform vec3 keyDir, keyCol, rimDir, rimCol, fillDir, fillCol;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 sky = d.y >= 0.0
          ? mix(horizon, zenith, pow(clamp(d.y, 0.0, 1.0), 0.58))
          : mix(horizon * 0.72, nadir, pow(clamp(-d.y, 0.0, 1.0), 0.52));

        // Crisp HDR softbox & directional light lobes for realistic metal/clearcoat glints
        float kLobe = pow(max(0.0, dot(d, keyDir)), 28.0) + 0.25 * pow(max(0.0, dot(d, keyDir)), 5.0);
        float rLobe = pow(max(0.0, dot(d, rimDir)), 18.0) + 0.22 * pow(max(0.0, dot(d, rimDir)), 4.0);
        float fLobe = pow(max(0.0, dot(d, fillDir)), 12.0);

        // Subtle horizon specular ribbon for continuous brushed-metal rail highlights
        float horizonBand = exp(-26.0 * (d.y - 0.06) * (d.y - 0.06));
        vec3 col = sky * 1.15 + keyCol * kLobe + rimCol * rLobe + fillCol * fLobe + horizon * (0.65 * horizonBand);
        gl_FragColor = vec4(col, 1.0);
      }
    `
  });
  const domeMesh = new THREE.Mesh(domeGeom, domeMat);
  envScene.add(domeMesh);

  const renderTarget = pmrem.fromScene(envScene, 0.02);
  domeGeom.dispose();
  domeMat.dispose();
  pmrem.dispose();

  return {
    renderTarget,
    texture: renderTarget.texture,
    envIntensity: cfg.envIntensity
  };
}

export function createPostPipeline(renderer, scene, camera, preset, width, height) {
  const pixelRatio = renderer.getPixelRatio();
  const rtWidth = Math.max(2, Math.floor(width * pixelRatio));
  const rtHeight = Math.max(2, Math.floor(height * pixelRatio));

  const target = new THREE.WebGLRenderTarget(rtWidth, rtHeight, {
    type: THREE.HalfFloatType,
    samples: preset.msaaSamples || 0,
    depthBuffer: true,
    stencilBuffer: false
  });

  const composer = new EffectComposer(renderer, target);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(width, height);

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(width, height),
    preset.bloomStrength || 0.22,
    preset.bloomRadius || 0.38,
    preset.bloomThreshold || 1.08
  );
  bloomPass.enabled = Boolean(preset.postBloom);
  composer.addPass(bloomPass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  return {
    composer,
    renderPass,
    bloomPass,
    target,
    render(activeCamera) {
      renderPass.camera = activeCamera;
      composer.render();
    },
    configure(nextPreset, w, h, nextPixelRatio) {
      bloomPass.enabled = Boolean(nextPreset.postBloom);
      bloomPass.strength = nextPreset.bloomStrength || 0.22;
      bloomPass.radius = nextPreset.bloomRadius || 0.38;
      bloomPass.threshold = nextPreset.bloomThreshold || 1.08;
      composer.setPixelRatio(nextPixelRatio);
      composer.setSize(w, h);
    },
    resize(w, h, nextPixelRatio) {
      composer.setPixelRatio(nextPixelRatio);
      composer.setSize(w, h);
    },
    dispose() {
      bloomPass.dispose?.();
      outputPass.dispose?.();
      composer.dispose?.();
      target.dispose();
    }
  };
}
