import * as THREE from 'three';

// Directional sampling keeps the soft clouds continuous through rolls and in stereo.
function cloudDome(random) {
  const noise = new Uint8Array(128 * 128);
  for (let i = 0; i < noise.length; i++) noise[i] = random() * 256;
  const field = new THREE.DataTexture(noise, 128, 128, THREE.RedFormat);
  field.magFilter = field.minFilter = THREE.LinearFilter;
  field.wrapS = field.wrapT = THREE.RepeatWrapping;
  field.needsUpdate = true;

  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, toneMapped: false,
    uniforms: { field: { value: field } },
    vertexShader: `
      varying vec3 direction;
      void main() {
        direction = position;
        vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
        gl_Position = clip.xyww;
      }`,
    fragmentShader: `
      uniform sampler2D field;
      varying vec3 direction;
      float cloud(vec3 p) {
        vec2 uv = p.xy + p.z * vec2(.41, .73);
        return texture2D(field, uv).r - .5;
      }
      void main() {
        vec3 d = normalize(direction);
        float mist = cloud(d * .045) + .5 * cloud(d.yzx * .10) + .23 * cloud(d.zxy * .26)
          + .12 * cloud(d * .59) + .08 * cloud(d.yzx * 1.27);
        float latitude = d.y - .28 * d.x + .35 * d.z + .18 + .15 * mist;
        float bank = exp(-7. * latitude * latitude);
        float violet = smoothstep(-.72, .55, d.x - d.z + .23 * mist);
        vec3 glow = mix(vec3(.00,.29,.38), vec3(.33,.06,.55), violet);
        vec3 color = vec3(.026,.035,.108) + glow * (.105 + .61 * bank) * (.89 + .63 * mist);
        color += vec3(.055,.096,.246) * exp(-35. * latitude * latitude) * (.61 + .8 * mist);
        gl_FragColor = sRGBTransferEOTF(vec4(color, 1.));
        #include <colorspace_fragment>
      }`
  });
  material.map = field; // Disposed with the rest of the scene's textures on a theme change.
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 36, 24), material);
  dome.frustumCulled = false;
  dome.renderOrder = -1000;
  return dome;
}

// One draw call for both the out-of-focus membranes and tiny suspended particles.
function suspension(random) {
  const geometry = new THREE.InstancedBufferGeometry();
  const quad = new THREE.PlaneGeometry(2, 2);
  geometry.setIndex(quad.index);
  geometry.setAttribute('position', quad.attributes.position);
  const origins = [], tints = [], profiles = [];
  const cellCount = 97;
  geometry.instanceCount = cellCount + 5100;
  const direction = new THREE.Vector3();
  const cyan = new THREE.Color('#52dfed');
  const violet = new THREE.Color('#b992ff');
  const white = new THREE.Color(0xffffff);
  const tint = new THREE.Color();
  for (let i = 0; i < geometry.instanceCount; i++) {
    const cell = i < cellCount;
    // Spread the larger silhouettes evenly across the field of view.
    if (cell) direction.setFromSphericalCoords(1, Math.acos(1 - 2 * (i + .5) / cellCount), i * 2.39996);
    else direction.setFromSphericalCoords(1, Math.acos(1 - 2 * random()), random() * 2 * Math.PI);
    const radius = cell ? .04 + .145 * random() ** 2 : .002 + .009 * random() ** 3;
    tint.lerpColors(cyan, violet, random());
    if (!cell) tint.lerp(white, random() * .72);
    origins.push(direction.x, direction.y, direction.z, radius);
    tints.push(tint.r, tint.g, tint.b, cell ? .20 + .32 * random() : .22 + .74 * random());
    profiles.push(cell ? .032 + .23 * random() ** 2 : 0, random() * 2 * Math.PI);
  }
  geometry.setAttribute('origin', new THREE.InstancedBufferAttribute(new Float32Array(origins), 4));
  geometry.setAttribute('tint', new THREE.InstancedBufferAttribute(new Float32Array(tints), 4));
  geometry.setAttribute('profile', new THREE.InstancedBufferAttribute(new Float32Array(profiles), 2));
  const material = new THREE.ShaderMaterial({
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    uniforms: { center: { value: new THREE.Vector3() }, radius: { value: 60 } },
    vertexShader: `
      uniform vec3 center;
      uniform float radius;
      attribute vec4 origin, tint;
      attribute vec2 profile;
      varying vec2 point, traits;
      varying vec4 pigment;
      void main() {
        point = position.xy;
        traits = profile;
        pigment = tint;
        vec3 delta = cameraPosition - center;
        vec3 offset = delta / (radius + length(delta));
        vec3 p = mat3(viewMatrix) * (origin.xyz - origin.w * offset);
        p.xy += point * origin.w;
        vec4 clip = projectionMatrix * vec4(p, 1.);
        gl_Position = clip.xyww;
      }`,
    fragmentShader: `
      varying vec2 point, traits;
      varying vec4 pigment;
      void main() {
        float r2 = dot(point, point);
        float blur = traits.x;
        float light;
        if (blur == 0.) {
          light = .9 * exp(-63. * r2) + .12 * exp(-5. * r2);
        } else {
          vec2 axis = vec2(cos(traits.y), sin(traits.y));
          float r = sqrt(r2) + .035 * sin(6. * dot(axis, point));
          float disk = 1. - smoothstep(.65 - blur, .65 + blur, r);
          float edge = 1. - smoothstep(0., blur + .03, abs(r - .63));
          float facing = .5 + .5 * dot(point, vec2(-.82,.92));
          float nucleus = length(point - .21 * axis);
          float glint = length(point - vec2(-.29, .46));
          light = disk * (.07 + .16 * r2 + .22 * facing * facing);
          light += edge * (.49 - blur) * facing * facing + .18 * exp(-29. * nucleus * nucleus);
          light += .32 * exp(-glint * glint / (.008 + blur * blur));
        }
        gl_FragColor = vec4(pigment.rgb, light * pigment.a);
        #include <colorspace_fragment>
      }`
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -999;
  return mesh;
}

export function installCellularDrift(scene, group, headlight, random) {
  scene.background = new THREE.Color('#080d27');
  scene.fog = new THREE.FogExp2('#191642', .00065);
  headlight.intensity = 26;
  const particles = suspension(random);
  const fill = new THREE.HemisphereLight('#e0edff', '#ada3e4', 1.75);
  const rim = new THREE.DirectionalLight('#a576ff', 1.5);
  rim.position.set(35, 40, -65);
  const key = new THREE.DirectionalLight('#e2faff', 2.1);
  key.position.set(-50, 70, 55);
  group.add(cloudDome(random), particles, fill, key, rim);
  return (center, parkRadius) => {
    particles.material.uniforms.center.value.copy(center);
    particles.material.uniforms.radius.value = Math.max(1, parkRadius);
    scene.fog.density = .00065 / Math.max(1, parkRadius / 60);
  };
}
