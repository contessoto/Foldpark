import * as THREE from 'three';

// Camera-space depth relative to the whole fold, independent of zoom and model scale.
const depthGLSL = `
  uniform vec3 foldCenter;
  uniform float foldRadius;
  varying float nearSide;
  float depthWeight(vec4 viewPoint) {
    float dz = viewPoint.z - (viewMatrix * vec4(foldCenter, 1.)).z;
    return smoothstep(-.78, .78, dz / max(foldRadius, .001));
  }
`;

export function overviewDepth(points) {
  const box = new THREE.Box3().setFromPoints(points);
  const size = box.getSize(new THREE.Vector3());
  return {
    foldCenter: { value: box.getCenter(new THREE.Vector3()) },
    foldRadius: { value: .55 * Math.max(size.x, size.y, size.z) }
  };
}

// A broad strip light and narrow highlights keep the colored rails readable at a
// distance. This doesn't need the ride's reflection maps or postprocessing.
export function overviewSteel(depth, sleeper = false) {
  return new THREE.ShaderMaterial({
    uniforms: depth, toneMapped: false, vertexColors: !sleeper,
    vertexShader: depthGLSL + `
      varying vec3 tint, n, eye;
      void main() {
        #ifdef USE_INSTANCING
          tint = instanceColor;
          vec4 view = modelViewMatrix * instanceMatrix * vec4(position, 1.);
          n = normalMatrix * mat3(instanceMatrix) * normal;
        #else
          tint = color;
          vec4 view = modelViewMatrix * vec4(position, 1.);
          n = normalMatrix * normal;
        #endif
        eye = -view.xyz;
        nearSide = depthWeight(view);
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: `
      varying vec3 tint, n, eye;
      varying float nearSide;
      void main() {
        vec3 N = normalize(n), V = normalize(eye);
        vec3 R = reflect(-V, N);
        float rim = pow(1. - clamp(dot(N,V),0.,1.), 2.8);
        float key = pow(max(0.,dot(N, normalize(V + vec3(-.42,.8,.34)))), 24.);
        float edge = smoothstep(.82,.98,dot(R, vec3(.76,-.61,.19)));
        float light = .89 + .56 * dot(N, vec3(-.38,.81,.42));
        float level = smoothstep(.045,.25,max(tint.r,max(tint.g,tint.b)));
        vec3 paint = tint * (light + .64*rim);
        vec3 white = vec3(.76,.9,1.);
        #ifdef USE_INSTANCING
          paint = tint*.31 + white*(.12*light + .28*key)*level;
        #else
          paint += white * (.72*key + .22*edge + .23*rim) * level;
        #endif
        gl_FragColor = vec4(mix(paint*.23 + vec3(.003,.009,.026), paint*1.18, nearSide), 1.);
        #include <colorspace_fragment>
      }`
  });
}

// Retain LineMaterial's anti-aliasing and constant pixel width on whole
// chromosomes. Shade the width like a narrow tube, including the round caps.
export function shadeChromatin(material, depth) {
  Object.assign(material.uniforms, depth);
  material.vertexShader = depthGLSL + material.vertexShader.replace(
    '#include <logdepthbuf_vertex>', 'nearSide = depthWeight(mvPosition);\n#include <logdepthbuf_vertex>');
  material.fragmentShader = 'varying float nearSide;\n' + material.fragmentShader.replace(
    '#include <color_fragment>', `#include <color_fragment>
      float highlight = pow(max(0., 1. - abs(vUv.x + .25)*.86), 5.);
      float shade = .90 - .46*vUv.x*vUv.x + .36*highlight;
      vec3 paint = diffuseColor.rgb*shade + .115 * highlight * smoothstep(.04,.19, max(diffuseColor.r,max(diffuseColor.g,diffuseColor.b)));
      diffuseColor.rgb = mix(paint*.14 + vec3(.006,.009,.028),paint*1.22,nearSide);`);
  return material;
}
