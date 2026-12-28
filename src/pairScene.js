import * as THREE from 'three';

// Color progresses from the start to the end of the chain. The visual does not
// use secondary-structure colors; it pairs each region with the ruler below.
export const ramp = ['#36dfd4','#50afff','#8276ff','#e771bd','#ffad5c'];
export const inks = ['#55f4df', '#ffb35e', '#d2a5ff'];
export const letters = ['A','B','C'];

const common = `
  uniform mat3 basis;
  uniform float extent, mix3, lineWidth, rad, count;
  uniform vec3 pivot, marks;
  attribute float slot;
  varying vec3 nrm, tint;
  varying float depth, emphasis;
  vec3 projectSite(vec3 p, float t) {
    vec3 linearPos = vec3((t - .5) * lineWidth, 0., 0.);
    return mix(linearPos, basis * (p - pivot) * extent, mix3);
  }
  void setColor(float t, float z) {
    float steps = max(1., count-1.);
    vec3 delta = abs(vec3(t) - marks) * steps;
    float nearest = min(delta.x, min(delta.y, delta.z));
    emphasis = 1. - smoothstep(0., clamp(count*.015, 3., 15.), nearest);
    vec3 col = mix(vec3(.21,.88,.83),vec3(.31,.69,1.),clamp(t*4.,0.,1.));
    col = mix(col,vec3(.51,.46,1.),clamp(t*4.-1.,0.,1.));
    col = mix(col,vec3(.91,.43,.74),clamp(t*4.-2.,0.,1.));
    col = mix(col,vec3(1.,.68,.36),clamp(t*4.-3.,0.,1.));
    tint = col;
    depth = z / max(extent, .01);
  }
`;

const fragmentShader = `
  varying vec3 nrm, tint;
  varying float depth, emphasis;
  uniform float mix3, focus;
  void main() {
    vec3 n = normalize(nrm);
    float diffuse = .69 + .39 * dot(n,normalize(vec3(-.45,.7,.66)));
    float rim = pow(max(0., 1. - abs(n.z)), 2.6);
    float specular = pow(max(0., dot(n,normalize(vec3(-.34,.48,.86)))), 23.);
    vec3 col = tint * diffuse + vec3(.45,.55,.72) * (specular*.85 + rim*.52);
    float fog = smoothstep(-.85, .48, depth);
    float level = mix(.92, mix(.37,.98,fog),mix3);
    level = mix(level, .20 + fog*.26, focus);
    level = mix(level, 1.1, emphasis*mix3);
    gl_FragColor = vec4(mix(vec3(.034,.075,.145),col,level),1.);
  }
`;

function makeGeometry(xyz, uniforms, lineOnly) {
  const count = xyz.length / 3;
  const group = new THREE.Group();
  const slots = Float32Array.from({length:count}, (_,i) => i / (count-1));
  const add = (geometry, body, line = false) => {
    const mat = new THREE.ShaderMaterial({
      uniforms, toneMapped:false, vertexShader: common + body, fragmentShader
    });
    const mesh = line ? new THREE.Line(geometry, mat) : new THREE.Mesh(geometry, mat);
    mesh.frustumCulled = false;
    group.add(mesh);
  };
  if (lineOnly) {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(xyz,3));
    geom.setAttribute('slot', new THREE.BufferAttribute(slots,1));
    add(geom, `void main(){
      vec3 p = projectSite(position,slot);
      nrm = vec3(0.,0.,1.);
      setColor(slot,p.z);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.);
    }`, true);
    return group;
  }

  function instances(base, n) {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = base.index;
    geometry.setAttribute('position',base.attributes.position);
    geometry.setAttribute('normal',base.attributes.normal);
    geometry.instanceCount = n;
    geometry.setAttribute('start',new THREE.InstancedBufferAttribute(xyz,3));
    geometry.setAttribute('slot',new THREE.InstancedBufferAttribute(slots,1));
    return geometry;
  }
  const dense = count > 900;
  const rods = instances(new THREE.CylinderGeometry(1,1,1,dense?6:12,1,true),count-1);
  rods.setAttribute('end', new THREE.InstancedBufferAttribute(xyz.subarray(3),3));
  add(rods, `
    attribute vec3 start, end;
    void main() {
      vec3 a = projectSite(start,slot);
      vec3 b = projectSite(end,slot+1./(count-1.));
      vec3 direction = b - a;
      float len = length(direction);
      vec3 axis = len < .0001 ? vec3(0.,1.,0.) : direction/len;
      vec3 x = normalize(cross(axis,abs(axis.z) < .95 ? vec3(0.,0.,1.) : vec3(0.,1.,0.)));
      vec3 z = cross(x,axis);
      nrm = normal.x*x + normal.z*z;
      vec3 pos = a + (position.y+.5)*direction + rad*(position.x*x + position.z*z);
      setColor(slot+(position.y+.5)/(count-1.),pos.z);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(pos,1.);
    }`);
  const spheres = instances(new THREE.SphereGeometry(1,dense?7:16,dense?5:12),count);
  add(spheres, `
    attribute vec3 start;
    void main() {
      vec3 p = projectSite(start,slot);
      nrm = normal;
      setColor(slot,p.z);
      vec3 pos = p + position*rad*mix(1.13,1.53,mix3);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(pos,1.);
    }`);
  return group;
}

function normalize(xyz) {
  const v = new THREE.Vector3(), box = new THREE.Box3();
  for(let i=0; i<xyz.length;i+=3) box.expandByPoint(v.fromArray(xyz,i));
  const center = box.getCenter(new THREE.Vector3()), radius = box.getSize(v).length() / 2 || 1;
  const positions = new Float32Array(xyz.length);
  for(let i=0;i<xyz.length;i+=3) v.fromArray(xyz,i).sub(center).divideScalar(radius).toArray(positions,i);
  return positions;
}

const clamp = THREE.MathUtils.clamp;

export function createPairScene(renderer, measure) {
  const {n, xyz} = measure;
  const coords = normalize(xyz);
  const at = i => new THREE.Vector3().fromArray(coords, i*3);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#060e20');
  const camera = new THREE.OrthographicCamera(-1,1,1,-1,.01,40000);
  camera.position.z = 20000;
  const uniforms = {
    basis:{value:new THREE.Matrix3()}, extent:{value:1}, mix3:{value:1}, lineWidth:{value:1},
    rad:{value:1}, count:{value:n}, pivot:{value:new THREE.Vector3()}, focus:{value:0},
    marks:{value:new THREE.Vector3(-2,-2,-2)}
  };
  const group = makeGeometry(coords,uniforms,n>22000);
  scene.add(group);
  const base = new THREE.Quaternion(), rot = new THREE.Quaternion(), drag = new THREE.Quaternion();
  const model = new THREE.Matrix4(), center = new THREE.Vector3(), middle = new THREE.Vector3();
  let sites, rect, startScale, zoomScale, zoom = 1, mix3 = 1, focus = 0;
  const point = new THREE.Vector3();
  let spread = 0, needsReframe = false;

  function pairView() {
    needsReframe = false;
    // Put the segment from A to B in the screen plane, with its midpoint
    // facing the viewer. Rotation is rigid and distances remain unchanged.
    const a = at(sites[0]), b = at(sites[1]);
    middle.lerpVectors(a,b,.5);
    const x = b.clone().sub(a).normalize();
    if (x.lengthSq() < .1) x.set(1,0,0);
    const z = middle.clone().addScaledVector(x,-middle.dot(x));
    if (sites.length === 3) {
      // Face the plane through all three markers. In the initial answer view
      // the projected distances to both candidates share the same scale.
      const c = at(sites[2]);
      const normal = new THREE.Vector3().crossVectors(x,c.clone().sub(a));
      if(normal.lengthSq() > 1e-10) {
        if(normal.dot(z) < 0) normal.negate();
        z.copy(normal).normalize();
      }
    }
    if(z.lengthSq() < 1e-6) z.crossVectors(x,new THREE.Vector3(0,1,0));
    if(z.lengthSq() < 1e-6) z.crossVectors(x,new THREE.Vector3(1,0,0));
    z.normalize();
    const y = new THREE.Vector3().crossVectors(z,x);
    base.setFromRotationMatrix(model.makeBasis(x,y,z)).invert();
    base.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1),.25));
    const bounds = new THREE.Box3().setFromPoints(sites.map(at));
    bounds.getCenter(middle);
    spread = bounds.getSize(new THREE.Vector3()).length();
    rot.copy(base);
  }

  function fit() {
    if (!rect || !sites) return;
    const bounds = new THREE.Box3();
    for(let i=0;i<n;i++) bounds.expandByPoint(point.fromArray(coords,i*3).applyQuaternion(base));
    const size = bounds.getSize(new THREE.Vector3());
    bounds.getCenter(center).applyQuaternion(base.clone().invert());
    const {width:w,height:h} = rect;
    startScale = Math.min(w*.82/Math.max(size.x,.12), h*.82/Math.max(size.y,.12));
    const widthFraction=sites.length===3 ? .68 : .39;
    zoomScale = Math.max(startScale, Math.min(startScale*6, Math.min(w*widthFraction,h*.67)/Math.max(spread,.001)));
  }

  function transform() {
    const {width:w,height:h} = rect;
    const extent = (startScale + (zoomScale-startScale)*focus) * zoom;
    uniforms.pivot.value.lerpVectors(center,middle,focus);
    uniforms.basis.value.setFromMatrix4(model.makeRotationFromQuaternion(rot));
    uniforms.extent.value = extent;
    uniforms.mix3.value = mix3;
    uniforms.focus.value = focus;
    uniforms.lineWidth.value = w*.815;
    const size = Math.min(w,h);
    const r = clamp(size / (n>900 ? 215 : 100), n>900 ? .95 : 2.2, n>900?3.2:6);
    const atomSize = r*clamp(Math.sqrt(extent/startScale),.7,2.1);
    const flat = clamp(w/(n*3.4),2.7,6);
    uniforms.rad.value = flat + mix3*(atomSize - flat);
  }

  function setRect(box) {
    const resized = !rect || rect.width !== box.width || rect.height !== box.height;
    rect = box;
    if (!resized) return;
    const {width:w,height:h} = rect;
    camera.left = -w*.5; camera.right = w*.5; camera.top = h*.5; camera.bottom = -h*.5;
    camera.updateProjectionMatrix();
    fit();
  }

  function setSites(next, frame = true) {
    sites = next.slice();
    uniforms.marks.value.set(...[0,1,2].map(k=>k<sites.length ? sites[k]/(n-1) : -2));
    if (frame) {
      pairView();
      fit();
      zoom = 1;
      focus = 0;
    } else {
      // Keep the model still underneath a moving finger. The next Focus or
      // Reset should face the newly selected segment, not the previous pair.
      needsReframe=true;
      middle.lerpVectors(at(sites[0]),at(sites[1]),.5);
    }
  }

  function projected(i, out = point) {
    const {width:w,height:h} = rect;
    const normalized = i/(n-1);
    out.fromArray(coords,i*3).sub(uniforms.pivot.value).applyQuaternion(rot)
      .multiplyScalar(uniforms.extent.value*mix3);
    out.x += w*.5 + (normalized-.5) * uniforms.lineWidth.value*(1-mix3);
    out.y = h*.5-out.y;
    return out;
  }

  function pick(x,y,touch) {
    let limit = (touch?22:13)**2, z=-Infinity, choice;
    for(let i=0;i<n;i++){
      const p = projected(i);
      const d = (p.x-x)**2 + (p.y-y)**2;
      const overlap = mix3 > .9 && d<16 && limit<16 && p.z !== z;
      if (overlap ? p.z>z : d<=limit) {
        limit=d; choice=i; z=p.z;
      }
    }
    return choice;
  }

  function draw() {
    transform();
    const {left,top,width:w,height:h} = rect;
    const W=renderer.domElement.clientWidth,H=renderer.domElement.clientHeight;
    renderer.setViewport(left,H-top-h,w,h);
    try {renderer.render(scene,camera);}
    finally {renderer.setViewport(0,0,W,H);}
    return sites.map(i=>projected(i,new THREE.Vector3()));
  }
  // Render a slide in a temporary buffer. Never resize or read back the user's
  // canvas. This also works when the live view is small, 1D or zoomed in.
  function snapshot(w,h) {
    const prevTarget=renderer.getRenderTarget();
    const prevColor=renderer.getClearColor(new THREE.Color());
    const prevAlpha=renderer.getClearAlpha();
    const target=new THREE.WebGLRenderTarget(w,h,{samples:Math.min(4,renderer.capabilities.maxSamples)});
    try {
      setRect({width:w,height:h});
      transform();
      scene.background=null;
      renderer.setRenderTarget(target);
      renderer.setClearColor(0,0);
      renderer.render(scene,camera);
      const pixels=new Uint8Array(w*h*4);
      renderer.readRenderTargetPixels(target,0,0,w,h,pixels);
      const picture=document.createElement('canvas');
      picture.width=w;
      picture.height=h;
      picture.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer),w,h),0,0);
      return {picture,points:sites.map(i=>projected(i,new THREE.Vector3()))};
    } finally {
      renderer.setRenderTarget(prevTarget);
      renderer.setClearColor(prevColor,prevAlpha);
      target.dispose();
    }
  }

  return {
    setSites, setRect, draw, pick, snapshot,
    set mix(value) { mix3 = value; },
    set focus(value) { focus = value; },
    get focus() { return focus; },
    rotate(dx,dy) {
      drag.setFromEuler(new THREE.Euler(dy*.009,dx*.009,0,'YXZ'));
      rot.premultiply(drag).normalize();
    },
    magnify(factor) { zoom = clamp(zoom*factor,.55,5); },
    reset() {
      if (needsReframe) { pairView(); fit(); }
      zoom=1;
      rot.copy(base);
    },
    dispose() {
      group.children.forEach(mesh=>{mesh.geometry.dispose(); mesh.material.dispose();});
      scene.clear();
    }
  };
}
