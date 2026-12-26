import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { installCellularDrift } from './cellularDrift.js';
import { installSolarEclipse } from './solarEclipse.js';

const presets = {
  aurora: { fog: '#608295', ambient: '#cce8f0', under: '#536679', key: '#e2edff', headlight: 25 },
  reef: { fog: '#437e8e', ambient: '#bce5ec', under: '#729599', key: '#fcf4dc', headlight: 28 },
  nebula: { fog: '#0d142d', ambient: '#d1daff', under: '#6d6683', key: '#ffedce', headlight: 34 }
};

function seededRandom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function panorama(theme) {
  const url = `${import.meta.env.BASE_URL}scenery/${theme}-panorama.webp`;
  const map = new THREE.TextureLoader().load(url, () => { mesh.visible = true; });
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  // Sample a directional panorama independently in each eye. Removing view translation
  // keeps distant scenery at infinity even when the orbit camera is kilometers out.
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, toneMapped: false,
    uniforms: { panorama: { value: map } },
    vertexShader: `varying vec3 direction;
      void main() {
        direction = position;
        vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
        gl_Position = clip.xyww;
      }`,
    fragmentShader: `uniform sampler2D panorama; varying vec3 direction;
      void main() {
        vec3 d = normalize(direction);
        vec2 uv = vec2(atan(d.z, d.x) / 6.2831853 + .5, asin(clamp(d.y, -1., 1.)) / 3.14159265 + .5);
        gl_FragColor = vec4(texture2D(panorama, uv).rgb, 1.);
        #include <colorspace_fragment>
      }`
  });
  material.map = map; // Included in the world's shared texture/material teardown.
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 36, 24), material);
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  return mesh;
}

function floor(theme) {
  const isWater = theme === 'aurora';
  const material = new THREE.ShaderMaterial({
    depthWrite: false, transparent: true, toneMapped: false,
    uniforms: {
      horizonScale: { value: 1 },
      baseColor: { value: new THREE.Color(isWater ? '#254755' : '#748779') },
      lightColor: { value: new THREE.Color(isWater ? '#4c8183' : '#b0c1a8') }
    },
    vertexShader: `varying vec3 world;
      void main() { world = (modelMatrix * vec4(position, 1.)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.); }`,
    fragmentShader: `uniform vec3 baseColor, lightColor; uniform float horizonScale;
      varying vec3 world;
      void main() {
        vec2 p = world.xz;
        float range = distance(world, cameraPosition) / horizonScale;
        float fade = 1. - smoothstep(90., 490., range);
        float fine = 1. - smoothstep(.45, 2.5, max(fwidth(p.x), fwidth(p.y)));
        float w = sin(p.y * .46 + 1.8*sin(p.x*.075) + sin(p.x*.19 + p.y*.04));
        float v = sin(p.x * .32 + 1.2*cos(p.y*.11) + sin(p.x*.07 - p.y*.16));
        float detail = ${isWater ? 'pow(max(w*.5+.5, 0.), 9.) * (.55 + v * .3)' : 'pow(clamp(1.-abs(w+v)*.75,0.,1.), 8.)'};
        vec3 color = mix(baseColor, lightColor, .18 + .64 * detail * fine);
        gl_FragColor = vec4(color, fade * ${isWater ? '.61' : '.70'});
        #include <colorspace_fragment>
      }`
  });
  const mesh = new THREE.Mesh(new THREE.CircleGeometry(600, 72), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = -0.14;
  mesh.renderOrder = -10;
  return mesh;
}

// Bake differently oriented primitive meshes into one static batch with per-vertex
// color. One draw call covers all the distant silhouettes, including coral branches.
function sceneryBatch(theme) {
  const random = seededRandom({ aurora: 29352, reef: 48253, nebula: 9385 }[theme]);
  const shapes = [], matrix = new THREE.Matrix4();
  const up = new THREE.Vector3(0, 1, 0);
  const vertex = new THREE.Vector3();
  const add = (geometry, color, position, rotation, scale) => {
    const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    g.deleteAttribute('uv');
    const c = new THREE.Color(color);
    const attr = g.getAttribute('position');
    const colors = new Float32Array(attr.count * 3);
    for (let i = 0; i < attr.count; i++) c.toArray(colors, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    matrix.compose(position, rotation, scale);
    g.applyMatrix4(matrix);
    shapes.push(g);
  };
  const q = new THREE.Quaternion();
  const ident = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const xyz = (x, y, z) => new THREE.Vector3(x, y, z);
  const rod = new THREE.CylinderGeometry(.6, 1, 1, 5, 1);
  const rock = new THREE.IcosahedronGeometry(1, 0);
  const hoop = new THREE.TorusGeometry(1, .035, 5, 48);
  const crate = new THREE.BoxGeometry(1, 1, 1);
  function branch(from, to, radius, color) {
    vertex.subVectors(to, from);
    const length = vertex.length();
    q.setFromUnitVectors(up, vertex.multiplyScalar(1 / length));
    add(rod, color, from.clone().lerp(to, .5), q, scale.set(radius, length, radius));
  }
  if (theme === 'aurora') {
    for (let island = 0; island < 18; island++) {
      const a = island * Math.PI / 9 + random() * .18;
      const distance = 195 + random() * 140;
      const center = xyz(Math.cos(a)*distance, 0, Math.sin(a)*distance);
      const width = 14 + random()*16, h = 4 + random()*8;
      const root = center.clone().add(xyz(0, -h*.45, 0));
      q.setFromAxisAngle(up, random()*Math.PI);
      add(rock, '#304957', root, q, scale.set(width, h, 16));
      add(rock, '#758d99', center.clone().add(xyz(1, h*.29, 0)), q, scale.set(width*.53, h*.30, 8));
    }
  } else if (theme === 'reef') {
    for (let patch = 0; patch < 16; patch++) {
      const a = patch * Math.PI / 8 + random()*.18;
      const distance = 130 + random()*105;
      const root = xyz(distance*Math.cos(a), -.25, distance*Math.sin(a));
      add(rock, '#345768', root, ident, scale.set(15+random()*9, 4+random()*4, 10+random()*8));
      for (let tree = 0; tree < 6; tree++) {
        const bottom = root.clone().add(xyz((random()-.5)*26, 0, (random()-.5)*17));
        const width = 2 + random()*2.1, height = 6 + random()*11;
        const axis = xyz(Math.cos(a+.7), 0, Math.sin(a+.7)).multiplyScalar(width);
        const color = ['#985f71', '#708988', '#ae796e', '#735775'][tree % 4];
        function sprig(base, len, tilt, level) {
          const tip = base.clone().addScaledVector(axis, tilt*len/height).add(xyz(0,len,0));
          branch(base, tip, len*(level === 0 ? .115 : .09), color);
          if (level === 3) return;
          for (const side of [-1,1]) {
            sprig(tip, len*(.56+random()*.14), tilt*.75+side*(1.8+random()), level+1);
          }
        }
        sprig(bottom, height*.55, (random()-.5)*.9, 0);
      }
    }
  } else {
    // Three orbital instruments, each built from concentric antenna rings and trusses.
    for (let i = 0; i < 3; i++) {
      const a = [-2.9, -.45, 1.78][i];
      const hub = xyz(240*Math.cos(a), [42,68,34][i], 240*Math.sin(a));
      const radius = [16,22,12][i];
      const tilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(.25+i*.23, a+.65, -.34+i*.34));
      add(hoop, '#b2b8c8', hub, tilt, scale.setScalar(radius));
      add(hoop, '#8e8193', hub, tilt, scale.setScalar(radius*.77));
      add(rock, '#bba28c', hub, tilt, scale.setScalar(radius*.22));
      for (let j=0; j<8; j++) {
        const v=j*Math.PI/4;
        const end=xyz(Math.cos(v)*radius,Math.sin(v)*radius,0).applyQuaternion(tilt).add(hub);
        branch(hub,end,radius*.026,'#7a869e');
        if (j%2===0) add(crate,'#b29c87',end,tilt,scale.set(radius*.25,radius*.10,radius*.22));
      }
    }
  }
  const geometry = mergeGeometries(shapes, false);
  for (const g of [...shapes, rod, rock, hoop, crate]) g.dispose();
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  return new THREE.Mesh(geometry, material);
}

export function installScenery(theme, scene, group, headlight, options = {}) {
  if (theme === 'eclipse') return installSolarEclipse(scene, group, headlight, seededRandom(75712));
  if (theme === 'cellular') return installCellularDrift(scene, group, headlight, seededRandom(6385), options);
  const preset = presets[theme];
  if (!preset) return null;
  scene.background = new THREE.Color(preset.fog);
  scene.fog = new THREE.FogExp2(preset.fog, .00072);
  const ambient = new THREE.HemisphereLight(preset.ambient, preset.under, 1.55);
  const key = new THREE.DirectionalLight(preset.key, 2.25);
  key.name = 'mainKeyLight';
  key.position.set(-65, 110, 70);
  headlight.intensity = preset.headlight;
  const landscape = new THREE.Group();
  landscape.add(sceneryBatch(theme));
  const surface = theme !== 'nebula' ? floor(theme) : null;
  if (surface) landscape.add(surface);
  group.add(panorama(theme), ambient, key, landscape);
  return function fitLandscape(center, parkRadius) {
    // Position distant landmarks outside even a large chromosome; never move scenery with the cart.
    const size = Math.max(1, parkRadius / 60);
    landscape.scale.setScalar(size);
    landscape.position.set(center.x, 0, center.z);
    if (surface) surface.material.uniforms.horizonScale.value = size;
    scene.fog.density = .00072 / size;
  };
}
