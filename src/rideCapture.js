import './rideCapture.css';

const clipDuration = 12000;
const endpointHold = 200;
const targetFPS = 60;
const videoTypes = ['video/mp4;codecs=avc1.42E02A', 'video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/mp4', 'video/webm'];

function startRecorder(stream) {
  for (const mimeType of videoTypes) {
    if (!MediaRecorder.isTypeSupported(mimeType)) continue;
    try {
      const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 12_000_000 });
      recorder.start();
      return recorder;
    } catch {
      // Some mobile encoders advertise a format but cannot allocate it for this canvas.
    }
  }
  throw new Error('This browser has no compatible MP4 or WebM encoder.');
}

export function createRideCapture(world, app) {
  const canvas = world.renderer.domElement;
  const pngButton = document.getElementById('capture-png');
  const clipButton = document.getElementById('capture-clip');
  const note = document.getElementById('capture-note');
  const feedback = document.getElementById('capture-feedback');
  const download = document.getElementById('capture-download');
  const dialog = document.getElementById('capture-progress');
  const meter = document.getElementById('capture-meter');
  let clip;
  let lastDownload;

  const canRecord = typeof canvas.captureStream === 'function' && typeof window.MediaRecorder?.isTypeSupported === 'function' &&
    videoTypes.some(type => MediaRecorder.isTypeSupported(type));
  if (!canRecord) {
    clipButton.disabled = true;
    note.textContent = 'Video recording is unavailable in this browser. You can still save a PNG.';
  }

  function filename() {
    const structure = app.sourceCode || app.structure?.pdbId || 'local';
    return ['foldpark', structure, app.chainId, world.cameraMode].map(part =>
      String(part).replace(/[^a-z0-9_-]+/gi, '-').slice(0, 64)).join('-');
  }

  function save(blob, name, message) {
    if (lastDownload) URL.revokeObjectURL(lastDownload);
    lastDownload = URL.createObjectURL(blob);
    download.href = lastDownload;
    download.download = name;
    download.textContent = 'Save ' + name.split('.').pop().toUpperCase() + ' again';
    download.hidden = false;
    feedback.textContent = message;
    download.click();
  }

  function ready() {
    if (app.track && !world.renderer.xr.isPresenting && !world.renderer.getContext().isContextLost()) return true;
    feedback.textContent = world.renderer.xr.isPresenting ? 'Exit the headset session to capture the canvas.' : 'Load a ride with an active 3D view to capture it.';
    return false;
  }

  pngButton.addEventListener('click', () => {
    if (!ready() || clip) return;
    const name = filename();
    pngButton.disabled = true;
    try {
      // Read immediately after drawing. WebGL can discard the drawing buffer after compositing.
      world.render(0);
      canvas.toBlob(blob => {
        pngButton.disabled = false;
        if (blob?.size) save(blob, name + '.png', 'PNG ready.');
        else feedback.textContent = 'The browser could not save this frame.';
      }, 'image/png');
    } catch {
      pngButton.disabled = false;
      feedback.textContent = 'The browser could not read this frame.';
    }
  });

  function release(job) {
    clip = null;
    clearTimeout(job.watchdog);
    job.stream.getTracks().forEach(track => track.stop());
    if (dialog.open) dialog.close();
    if (world.track === job.track && !world.renderer.xr.isPresenting && !world.renderer.getContext().isContextLost()) {
      world.updateCartAndCamera(app.ride.u);
      if (job.chase) {
        world.rideCamera.position.copy(job.chase.position);
        world.chaseViewOrientation.copy(job.chase.orientation);
        world.updateCartAndCamera(app.ride.u);
      }
      world.render(0);
    }
  }

  function cancel(message = 'Recording cancelled.') {
    const job = clip;
    if (!job) return;
    // Detach the job before stopping so no pending event can save a partial file.
    release(job);
    if (job.recorder && job.recorder.state !== 'inactive') job.recorder.stop();
    feedback.textContent = message;
  }

  function start() {
    if (!ready() || clip || !canRecord) return;
    let stream;
    try {
      stream = canvas.captureStream(targetFPS);
      const job = {
        recorder: null, stream, chunks: [], track: app.track, name: filename(), width: canvas.width, height: canvas.height,
        startU: app.track.closeLoop ? app.ride.u : 0, finished: false,
        chase: world.cameraMode === 'chase' ? { position: world.rideCamera.position.clone(), orientation: world.chaseViewOrientation.clone() } : null
      };
      clip = job;
      dialog.showModal();
      meter.value = 0;
      feedback.textContent = '';
      world.updateCartAndCamera(job.startU);
      world.render(0);
      const recorder = startRecorder(stream);
      job.recorder = recorder;
      job.started = performance.now();
      recorder.ondataavailable = event => { if (clip === job && event.data.size) job.chunks.push(event.data); };
      recorder.onerror = () => { if (clip === job) cancel('Video encoding failed. Try a smaller window or another browser.'); };
      recorder.onstop = () => {
        if (clip !== job) return;
        const mime = (recorder.mimeType || job.chunks[0]?.type || '').split(';')[0];
        release(job);
        if (!job.finished || !job.chunks.length || !['video/mp4', 'video/webm'].includes(mime)) {
          feedback.textContent = 'The browser did not finish the clip. No video was saved.';
          return;
        }
        save(new Blob(job.chunks, { type: mime }), job.name + (mime === 'video/mp4' ? '.mp4' : '.webm'), '12-second clip ready.');
      };
      stream.getVideoTracks()[0].addEventListener('ended', () => {
        if (clip === job) cancel('Video capture was interrupted.');
      });
      job.watchdog = setTimeout(() => { if (clip === job) cancel('The browser could not finish recording.'); }, clipDuration + 6000);
    } catch (error) {
      if (clip) cancel();
      else stream?.getTracks().forEach(track => track.stop());
      feedback.textContent = error.message || 'The browser could not start recording.';
    }
  }

  clipButton.addEventListener('click', start);
  document.getElementById('cancel-capture').addEventListener('click', () => cancel());
  dialog.addEventListener('cancel', event => { event.preventDefault(); cancel(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancel('Recording stopped when the tab was hidden.'); });
  window.addEventListener('pagehide', () => cancel());
  canvas.addEventListener('webglcontextlost', () => cancel('Recording stopped because the 3D view was interrupted.'));

  // The movie traverses a temporary position on the selected track. Physics, play/pause,
  // selected chain, speed and the user's real ride position stay intact throughout.
  return function renderClip(now, dt) {
    const job = clip;
    if (!job) return false;
    if (world.track !== job.track || canvas.width !== job.width || canvas.height !== job.height || world.renderer.xr.isPresenting) {
      cancel('Recording stopped because the ride or canvas size changed.');
      return false;
    }
    if (job.finished) {
      // The browser composites the last canvas image before the next animation frame.
      if (job.recorder.state === 'recording') job.recorder.stop();
      return true;
    }
    // A recorder can accept fewer frames than the renderer draws. Hold the endpoint
    // briefly inside the 12 seconds so it is visible in the encoded file as well.
    const elapsed = Math.max(0, now - job.started);
    const progress = Math.min(1, elapsed / (clipDuration - endpointHold));
    const u = job.track.closeLoop ? (job.startU + progress) % 1 : progress;
    world.updateCartAndCamera(u, dt);
    world.render(dt);
    if (progress === 1) job.stream.getVideoTracks()[0]?.requestFrame?.();
    meter.value = elapsed / clipDuration;
    job.finished = elapsed >= clipDuration;
    return true;
  };
}
