import test from 'node:test';
import assert from 'node:assert/strict';
import { createRenderBudget } from './renderBudget.js';

function setup() {
  const world = {
    cameraMode: 'orbit', controls: { autoRotate: false },
    renderer: { xr: { isPresenting: false } }, motionLook: { enabled: false },
    targetRideZoom: 1, rideCamera: { zoom: 1 }, envGroup: { children: [] }
  };
  const frames = createRenderBudget(world);
  const tick = (playing = false, scrub = false) => frames.shouldRender(playing, scrub);
  assert.equal(tick(), true);
  assert.equal(tick(), false);
  return { world, frames, tick };
}

test('idle views redraw once per change and keep following orbit damping', () => {
  const { frames, tick } = setup();
  for (let i = 0; i < 600; i++) assert.equal(tick(), false);
  for (let i = 0; i < 20; i++) {
    frames.invalidate();
    frames.invalidate();
    assert.equal(tick(), true);
  }
  assert.equal(tick(), false);
});

test('play, scrubbing, auto-rotation, motion, zoom and XR retain live frames and settle after stopping', () => {
  const { world, tick } = setup();
  function activeThenStop(moving, stop) {
    for (let i = 0; i < 10; i++) assert.equal(moving(), true);
    stop?.();
    assert.equal(tick(), true);
    assert.equal(tick(), false);
  }
  activeThenStop(() => tick(true));
  activeThenStop(() => tick(false, true));
  world.renderer.xr.isPresenting = true;
  activeThenStop(tick, () => { world.renderer.xr.isPresenting = false; });
  world.controls.autoRotate = true;
  activeThenStop(tick, () => { world.controls.autoRotate = false; });
  world.motionLook.enabled = true;
  world.targetRideZoom = 1.5;
  assert.equal(tick(), false, 'rider zoom and motion are suspended in orbit');
  world.cameraMode = 'cockpit';
  activeThenStop(tick, () => { world.motionLook.enabled = false; world.rideCamera.zoom = 1.5; });
  world.cameraMode = 'chase';
  world.motionLook.enabled = true;
  activeThenStop(tick, () => { world.motionLook.enabled = false; });
  world.cameraMode = 'stereo';
  world.targetRideZoom = 1;
  activeThenStop(tick, () => { world.rideCamera.zoom = 1; });
});

test('delayed panorama becomes visible, without drawing while waiting or reviving an old theme', () => {
  const { world, frames, tick } = setup();
  const sky = { visible: false, material: { map: {} } };
  world.envGroup.children = [sky];
  frames.environmentChanged();
  assert.equal(tick(), true);
  assert.equal(tick(), false);
  sky.visible = true;
  assert.equal(tick(), true);
  assert.equal(tick(), false);
  sky.visible = false;
  frames.environmentChanged();
  world.envGroup.children = [];
  frames.environmentChanged();
  assert.equal(tick(), true);
  sky.visible = true;
  assert.equal(tick(), false);
});
