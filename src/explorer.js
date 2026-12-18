import * as THREE from 'three';
import { compartmentColor, genomicInterval } from './chromatinStyle.js';
import { sampleTrackAtU } from './coasterMath.js';

// Guide atoms and chromatin beads share the ride's reference frame. Their
// centers stay at the source positions, with no smoothing or return segment.
function sourceTrace(track, palette) {
  const { rawPoints, residues, chain, nRes } = track;
  const group = new THREE.Group();
  const colors = residues.map(r => new THREE.Color(chain.isChromosome
    ? compartmentColor(r.compartment) : palette[r.ss] || palette.LOOP));
  const line = new THREE.BufferGeometry().setFromPoints(rawPoints);
  line.setAttribute('color', new THREE.Float32BufferAttribute(colors.flatMap(c => c.toArray()), 3));
  if (nRes > 12000) {
    group.add(new THREE.Points(line, new THREE.PointsMaterial({
      size:3, sizeAttenuation:false, vertexColors:true, toneMapped:false
    })));
  } else {
    // Use a typical step to keep beads legible across differently scaled models.
    const steps = rawPoints.slice(1).map((p,i) => p.distanceTo(rawPoints[i])).sort((a,b) => a-b);
    const spacing = steps[Math.floor(steps.length / 2)] || 1;
    const dense = nRes > 800;
    const sphere = new THREE.SphereGeometry(spacing * (dense ? 0.36 : 0.32), dense ? 8 : 20, dense ? 5 : 14);
    const enamel = new THREE.ShaderMaterial({
      toneMapped: false,
      vertexShader: `
        varying vec3 vNormal, tint;
        void main() {
          tint = instanceColor;
          vNormal = normalMatrix * normal;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position,1.);
        }`,
      fragmentShader: `
        varying vec3 vNormal, tint;
        void main() {
          vec3 n = normalize(vNormal);
          float light = dot(n, normalize(vec3(-.5,.83,.48)));
          float rim = pow(1. - max(0.,n.z), 3.);
          float shine = pow(max(0.,dot(n,normalize(vec3(-.33,.44,.83)))), 24.);
          gl_FragColor = vec4(tint * (.55 + .47 * light + rim) + .6 * shine + .15 * rim, 1.);
          #include <colorspace_fragment>
        }`
    });
    const beads = new THREE.InstancedMesh(sphere, enamel, nRes);
    const pose = new THREE.Object3D(), matrix = new THREE.Matrix4();
    const connectors = !dense && new THREE.InstancedMesh(
      new THREE.CylinderGeometry(spacing * .105, spacing * .105, 1, 8),
      new THREE.MeshStandardMaterial({ metalness:.22, roughness:.45 }), nRes - 1);
    const axis = new THREE.Vector3(0,1,0), dir = new THREE.Vector3();
    rawPoints.forEach((p,i) => {
      beads.setMatrixAt(i, matrix.makeTranslation(p));
      beads.setColorAt(i, colors[i]);
      if (!connectors || i === 0) return;
      const prev = rawPoints[i-1];
      dir.subVectors(p,prev);
      pose.position.lerpVectors(p,prev,.5);
      pose.scale.y = dir.length();
      pose.quaternion.setFromUnitVectors(axis, dir.normalize());
      pose.updateMatrix();
      connectors.setMatrixAt(i-1,pose.matrix);
      connectors.setColorAt(i-1,colors[i].clone().lerp(colors[i-1],.5));
    });
    group.add(beads);
    if (connectors) group.add(connectors);
  }
  if (nRes > 800) group.add(new THREE.Line(line, new THREE.LineBasicMaterial({vertexColors:true,toneMapped:false})));
  else line.dispose();
  return group;
}

// Locate a source position along the nonuniform, smoothed track. In long
// chromosomes a bead can fall between two rendered samples.
export function positionOnRide(track, index) {
  let low = 0, high = track.nativeEndU ?? 1;
  for (let k = 0; k < 26; k++) {
    const mid = (low + high) / 2;
    const s = sampleTrackAtU(track, mid);
    if (s.meta.isLift || s.resFloat >= index) high = mid;
    else low = mid;
  }
  return low;
}

export function createExplorer(world, palette, rideFrom) {
  const el = id => document.getElementById(id);
  const pin = el('station-pin'), canvas = world.renderer.domElement;
  const spin = el('spin-circuit');
  let model, track, press, selected;
  const projected = new THREE.Vector3();

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let spinPreference;
  function syncSpin() {
    const on = !!track && world.boarding && (spinPreference ?? !reduced.matches);
    world.controls.autoRotate = on;
    world.controls.autoRotateSpeed = 0.9;
    spin.title = on ? 'Pause circuit and cart rotation' : 'Rotate circuit and cart';
    spin.setAttribute('aria-pressed', String(on));
  }
  function stopSpin() {
    if (!world.controls.autoRotate) return;
    spinPreference = false;
    syncSpin();
  }
  reduced.addEventListener('change', () => {
    spinPreference = undefined;
    syncSpin();
    if (world.controls.autoRotate) world.frameParkOverview();
  });
  canvas.addEventListener('wheel', stopSpin, { passive: true });
  function clearSelection() {
    selected = null;
    pin.hidden = true;
  }
  function display(source) {
    if (!track) return;
    world.sourcePreview = source;
    clearSelection();
    el('view-source').setAttribute('aria-pressed', String(source));
    el('view-track').setAttribute('aria-pressed', String(!source));
    document.body.classList.toggle('source-view', source);
    el('source-caption').textContent = (track.chain.isChromosome ? 'Source beads' : track.chain.isNucleic ? 'Backbone atoms' : 'Backbone trace')
      + ' · Select a point to start there';
    if (source && !model) {
      model = sourceTrace(track, palette);
      world.scene.add(model);
    }
    if (model) model.visible = source && world.boarding;
    world.applyVisibilityFlags();
    if (world.boarding) world.frameParkOverview();
  }

  function pick(x, y, radius) {
    let best = radius ** 2;
    const points = world.sourcePreview ? track.rawPoints : track.points;
    let idx = -1;
    const camera = world.orbitCamera;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    for (let i = 0; i < points.length; i++) {
      if (!world.sourcePreview && track.sampleMeta[i].isLift) continue;
      projected.copy(points[i]).project(camera);
      if (projected.z < -1 || projected.z > 1) continue;
      const d = ((1 + projected.x)*w/2 - x)**2 + ((1 - projected.y)*h/2 - y)**2;
      if (d < best) { best = d; idx = i; }
    }
    if (idx === -1) return clearSelection();
    const u = world.sourcePreview ? positionOnRide(track, idx) : track.sampleMeta[idx].u;
    const r = world.sourcePreview ? track.residues[idx] : sampleTrackAtU(track, u).meta.residue;
    selected = { point: points[idx], u };
    const label = track.chain.isChromosome ? genomicInterval(r) : r.resName + ' ' + r.resSeq + (r.iCode || '');
    el('pin-name').textContent = label;
    pin.hidden = false;
    positionPin();
  }
  function positionPin() {
    if (!selected) return;
    projected.copy(selected.point).project(world.orbitCamera);
    const x = (1 + projected.x) * canvas.clientWidth / 2;
    const y = (1 - projected.y) * canvas.clientHeight / 2;
    if (Math.abs(projected.z) > 1 || x < 0 || y < 0 || x > canvas.clientWidth || y > canvas.clientHeight) return clearSelection();
    const left = Math.max(8, Math.min(canvas.clientWidth - pin.offsetWidth - 8, x - pin.offsetWidth/2));
    const high = y - pin.offsetHeight - 22;
    const above = high > el('top-hud').getBoundingClientRect().bottom;
    pin.style.left = left + 'px';
    pin.style.top = (above ? high : y + 22) + 'px';
    pin.style.setProperty('--pin-x', (x - left) + 'px');
    pin.style.setProperty('--pin-y', (above ? pin.offsetHeight + 22 : -22) + 'px');
  }

  canvas.addEventListener('pointerdown', e => {
    if (!world.boarding || !track) return;
    stopSpin();
    press = e.isPrimary && e.button === 0 && !document.body.classList.contains('panel-open') ? e : null;
  });
  canvas.addEventListener('pointerup', e => {
    const start = press;
    press = null;
    if (!world.boarding || !start || start.pointerId !== e.pointerId ||
      Math.hypot(start.clientX - e.clientX, start.clientY - e.clientY) > 5) return;
    pick(e.clientX, e.clientY, e.pointerType === 'touch' ? 23 : 14);
  });
  world.controls.addEventListener('change', positionPin);
  el('center-circuit').addEventListener('click', () => { stopSpin(); clearSelection(); }, true);
  el('view-track').onclick = () => display(false);
  el('view-source').onclick = () => display(true);
  spin.onclick = () => {
    clearSelection();
    spinPreference = !world.controls.autoRotate;
    syncSpin();
  };
  el('clear-pin').onclick = clearSelection;
  el('ride-here').onclick = () => { if (selected) rideFrom(selected.u); };
  return {
    clearSelection,
    get hasSelection() { return !!selected; },
    setTrack(next) {
      if (model) {
        model.removeFromParent();
        for (const obj of model.children) {
          obj.dispose?.();
          obj.geometry.dispose();
          obj.material.dispose();
        }
        model = null;
      }
      track = next;
      syncSpin();
      display(!!world.sourcePreview);
    },
    leave() {
      clearSelection();
      world.controls.autoRotate = false;
      if (model) model.visible = false;
    },
    enter() {
      if (model) model.visible = !!world.sourcePreview;
      syncSpin();
      if (world.controls.autoRotate) world.frameParkOverview();
    }
  };
}
