// Keep the Three.js clock (including XR and recording) running, but skip the
// scene draw and telemetry work when neither the camera nor the model moves.
export function createRenderBudget(world) {
  let dirty = true;
  let wasMoving = false;
  let panorama;

  function invalidate() { dirty = true; }

  function environmentChanged() {
    // A panorama is installed hidden. Its loader makes it visible asynchronously.
    // Watch that mesh only, so a failed fetch never forces continuous rendering.
    panorama = world.envGroup.children.find(obj => !obj.visible && obj.material?.map);
    invalidate();
  }

  function shouldRender(playing, scrubbing) {
    const moving = playing || scrubbing || world.renderer.xr.isPresenting ||
      (world.cameraMode === 'orbit' ? world.controls.autoRotate :
        world.motionLook.enabled || world.rideCamera.zoom !== world.targetRideZoom);

    if (panorama?.visible) {
      panorama = null;
      invalidate();
    }

    // One last frame on pause updates the final marker, telemetry and audio.
    // Consume the request before drawing. Orbit damping can request the next
    // frame during controls.update(), and stops doing so as it settles.
    const draw = dirty || moving || wasMoving;
    wasMoving = moving;
    dirty = false;
    return draw;
  }

  return { invalidate, environmentChanged, shouldRender };
}
