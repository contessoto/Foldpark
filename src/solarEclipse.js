import * as THREE from 'three';

// A single directional sky for both eyes, with a fixed sun and a foreground sea
// whose reflections move with the viewer. Angles are in radians.
export function installSolarEclipse(scene, group, headlight, random) {
  const sun = new THREE.Vector3();
  const disk = { value: .076 };
  const noise = new Uint8Array(256 * 256);
  for (let i = 0; i < noise.length; i++) noise[i] = random() * 256;
  const field = new THREE.DataTexture(noise, 256, 256, THREE.RedFormat);
  field.magFilter = THREE.LinearFilter;
  field.minFilter = THREE.LinearMipmapNearestFilter;
  field.generateMipmaps = true;
  field.wrapS = field.wrapT = THREE.RepeatWrapping;
  field.needsUpdate = true;

  const center = new THREE.Vector3();
  const radius = { value: 60 };
  const sky = new THREE.ShaderMaterial({
    uniforms: { field: { value: field }, sun: { value: sun }, center: { value: center }, radius, disk },
    side: THREE.BackSide, depthWrite: false, depthTest: false, toneMapped: false,
    vertexShader: `
      varying vec3 direction;
      void main() {
        direction = position;
        vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
        gl_Position = clip.xyww;
      }`,
    fragmentShader: `
      uniform vec3 sun, center;
      uniform float radius, disk;
      uniform sampler2D field;
      varying vec3 direction;

      float noiseAt(vec2 p) { return texture2D(field, p).r - .5; }
      float ridge(vec2 x) {
        return noiseAt(x) + .46 * noiseAt(x * 2.51) + .24 * noiseAt(x * 6.73) + .11 * noiseAt(x * 15.32);
      }

      vec3 solarDisk(vec3 d, vec3 sky, float r) {
        // Use a tangent-plane angle for filament detail without a seam at 2π.
        vec3 right = normalize(cross(sun, vec3(0., 1., 0.)));
        vec2 p = vec2(dot(d, right), dot(d, cross(right, sun)));
        vec2 unit = normalize(p + vec2(1.e-6));
        float ray = ridge(.13 * unit) + .4 * noiseAt(.76 * unit);
        float limb = r - disk;
        float u = max(0., limb);
        float glow = exp(-18. * u) * (1. + ray * .62) + .32 * exp(-8. * u) * (1. + ray);
        sky += vec3(.72, .23, .03) * glow;
        sky += vec3(1., .74, .27) * exp(-134. * u) * (1. + .32 * ray);
        float edge = max(fwidth(r), .00025);
        vec3 moon = vec3(.026, .024, .062) + vec3(.07, .03, .04) * pow(min(r/disk, 1.), 4.);
        sky = mix(moon, sky, smoothstep(-edge, edge, limb));
        // The last point of direct sunlight peeking over the lunar limb.
        vec2 bead = p - disk * vec2(.793, .61);
        float light = 1.5 * exp(-145. * length(bead)) + .42 * exp(-38. * length(bead));
        light += .32 * exp(-680. * abs(bead.y) - 10. * abs(bead.x));
        return sky + vec3(1., .92, .65) * light;
      }

      void main() {
        vec3 d = normalize(direction);
        float r = distance(sun, d);
        vec2 az = normalize(d.xz + vec2(1.e-6));
        float alignment = max(dot(az, normalize(sun.xz)), 0.);
        float west = pow(alignment, 6.);
        float y = d.y;
        float aa = max(fwidth(y), .0007);
        vec3 dusk = mix(vec3(.27, .265, .55), vec3(1., .44, .18), west);
        vec3 color = vec3(.022, .03, .092);
        if (y > -.018) {
          vec2 uv = d.xy + d.z * vec2(.36, .68);
          float dust = ridge(uv * .025);
          float arc = d.y + .32 * d.x + .46 * d.z - .28 + dust * .17;
          color += vec3(.16, .089, .24) * exp(-16. * arc * arc) * (.65 + .67 * dust);
          color += vec3(.15, .09, .13) * exp(-4. * abs(y));
          color += dusk * exp(-7. * abs(y)) * (1. + .11 * dust);
          color += vec3(.44, .11, .025) * exp(-2.7 * r);
          if (r < .92) color = solarDisk(d, color, r);

          // Three separate silhouettes, with mist between successive ridgelines.
          if (y < .18) {
            float horizon = .085 + .087 * ridge(az * .056);
            float mid = .042 + .062 * ridge(az * .096);
            float shore = .012 + .042 * ridge(az * .12);
            vec3 haze = dusk * (.25 + .70 * exp(-18. * max(y, 0.)));
            color = mix(color, vec3(.14, .088, .21) + haze * .79, smoothstep(-aa, aa, horizon-y));
            color = mix(color, vec3(.098, .063, .16) + haze * .44, smoothstep(-aa, aa, mid-y));
            color = mix(color, vec3(.043, .04, .10) + haze * .18, smoothstep(-aa, aa, shore-y));
          }
        }
        if (y < -.012) {
          vec3 offset = (cameraPosition - center) / radius;
          vec2 p = offset.xz + d.xz * ((1.65 + offset.y) / -y);
          vec2 wave = p * vec2(.009, .14);
          float ripple = noiseAt(wave) + .55 * noiseAt(wave * 2.45) + .25 * noiseAt(wave * 5.65);
          float spec = pow(max(0., alignment + .04 * ripple - .012), 80.);
          vec3 lake = vec3(.027, .032, .094) + vec3(.11, .09, .16) * exp(3. * y) * (.9 + .42 * ripple);
          lake += (dusk * .4 + vec3(1., .48, .13) * spec) * exp(5.3 * y) * (.62 + ripple);
          color = mix(color, lake, smoothstep(.012, .017, -y));
        }
        gl_FragColor = sRGBTransferEOTF(vec4(color, 1.));
        #include <colorspace_fragment>
      }`
  });
  sky.map = field; // The shared environment disposal path releases material maps.
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 18), sky);
  dome.frustumCulled = false;
  dome.renderOrder = -1000;

  const coords = [], light = [];
  const dir = new THREE.Vector3();
  for (let i = 0; i < 3300; i++) {
    dir.setFromSphericalCoords(1, Math.acos(.09 + .91 * random()), 2 * Math.PI * random());
    coords.push(dir.x, dir.y, dir.z);
    light.push(.18 + .8 * random() ** 5, random());
  }
  const points = new THREE.BufferGeometry();
  points.setAttribute('position', new THREE.Float32BufferAttribute(coords, 3));
  points.setAttribute('light', new THREE.Float32BufferAttribute(light, 2));
  const stars = new THREE.Points(points, new THREE.ShaderMaterial({
    depthWrite: false, transparent: true, blending: THREE.AdditiveBlending, toneMapped: false,
    uniforms: { sun: { value: sun } },
    vertexShader: `
      uniform vec3 sun;
      attribute vec2 light;
      varying vec2 tint;
      void main() {
        tint = vec2(light.x * smoothstep(.09, .33, position.y) * smoothstep(.11,.20,distance(position, sun)), light.y);
        vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
        gl_Position = clip.xyww;
        gl_PointSize = 2. + 5. * light.x;
      }`,
    fragmentShader: `
      varying vec2 tint;
      void main() {
        vec2 p = gl_PointCoord - .5;
        float d = dot(p,p);
        vec3 color = mix(vec3(.54, .72, 1.), vec3(1., .83, .67), tint.y);
        gl_FragColor = vec4(color, tint.x * (exp(-84. * d) + .16 * exp(-15. * d)));
        #include <colorspace_fragment>
      }`
  }));
  stars.frustumCulled = false;
  stars.renderOrder = -999;

  scene.background = new THREE.Color('#0a0921');
  scene.fog = new THREE.FogExp2('#231526', .00057);
  headlight.intensity = 28;
  const fill = new THREE.HemisphereLight('#e9ecff', '#9f96bf', 1.75);
  const rim = new THREE.DirectionalLight('#ff9a57', 2.1);
  // Compose the eclipse for portrait as well as wide displays. Using the canvas
  // width rather than the eye camera keeps both eyes aligned during stereo rides.
  let previousAspect = 0;
  rim.position.set(-65, 28, -58);
  dome.onBeforeRender = renderer => {
    const aspect = renderer.domElement.width / renderer.domElement.height;
    if (aspect === previousAspect) return;
    previousAspect = aspect;
    const wide = THREE.MathUtils.smoothstep(aspect, .45, 1.42);
    sun.setFromSphericalCoords(1, Math.PI / 2 - .296, Math.PI + .525 + .415 * wide);
    disk.value = .054 + .022 * wide;
    rim.position.copy(sun).multiplyScalar(100);
  };
  const key = new THREE.DirectionalLight('#c8ddff', 2.05);
  key.name = 'mainKeyLight';
  key.position.set(55, 80, 46);
  group.add(dome, stars, fill, rim, key);
  return (parkCenter, parkRadius) => {
    center.copy(parkCenter);
    radius.value = Math.max(1, parkRadius);
    scene.fog.density = .00057 / Math.max(1, parkRadius / 60);
  };
}
