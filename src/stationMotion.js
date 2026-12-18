// Fit the entire orbit once. A fixed camera distance avoids zooming in and
// out as the silhouette changes. For a point at horizontal radius r, the
// largest a*x + b*z over a turn is r * hypot(a,b).
export function orbitDistance(points, center, tiltY, focal, width, height) {
  const cos = Math.sqrt(1 - tiltY ** 2);
  const lateral = Math.hypot(cos, 2.09 * focal / width);
  const vertical = 2.09 * focal / height;
  let distance = 12;
  for (const p of points) {
    const r = Math.hypot(p.x - center.x, p.z - center.z);
    const y = p.y - center.y;
    distance = Math.max(distance,
      y * tiltY + r * lateral,
      y * (tiltY + vertical * cos) + r * Math.abs(cos - vertical * tiltY),
      y * (tiltY - vertical * cos) + r * Math.abs(cos + vertical * tiltY));
  }
  return distance;
}

// One WebP per selected vehicle, rendered from createCartMesh in 3° steps.
// Use the station clock so leaving the station stops both animations.
export function cartTurntable(canvas) {
  const ctx = canvas.getContext('2d');
  const {width, height} = canvas;
  let sheet, cart, elapsed, lastFrame;
  function select(next) {
    if (next === cart) return;
    cart = next;
    sheet = null;
    elapsed = 0;
    lastFrame = -1;
    ctx.clearRect(0, 0, width, height);
    canvas.style.background = 'center / contain no-repeat url("' + cart.thumbnail + '")';
  }
  function advance(dt) {
    if (!sheet) {
      sheet = new Image();
      sheet.src = './carts/' + cart.id + '-turn.webp';
    }
    if (!sheet.complete || !sheet.naturalWidth) return;
    elapsed = (elapsed + dt) % 8;
    const frame = Math.floor(elapsed * 15);
    if (frame === lastFrame) return;
    lastFrame = frame;
    canvas.style.background = 'none';
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(sheet, frame % 12 * width, Math.floor(frame / 12) * height,
      width, height, 0, 0, width, height);
  }
  return { select, advance };
}
