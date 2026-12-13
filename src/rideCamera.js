import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';

export function nextRideCamera(mode) {
  if (mode === 'cockpit') return 'chase';
  if (mode === 'chase') return 'orbit';
  return 'cockpit';
}

// Filter rotations along distance on the track. Seeking or changing speed then gives
// the same seat orientation at a given point, including through a full inversion.
export function buildSeatFrames(track) {
  const matrix = new Matrix4(), backward = new Vector3();
  let frames = track.tangents.map((t, i) => new Quaternion().setFromRotationMatrix(
    matrix.makeBasis(track.binormals[i], track.normals[i], backward.copy(t).negate())
  ).normalize());
  const right = new Quaternion();
  const span = track.chain.isChromosome ? 1.35 + 0.9 * track.smoothing : 1;
  for (const radius of [0.4, 0.85, 1.45, 2.2, 2.7]) {
    const step = MathUtils.clamp(Math.round(radius * span / track.ds), 1, Math.max(1, Math.floor(track.M / 8)));
    frames = frames.map((q, i) => {
      const a = track.closeLoop ? (i - step + track.M) % track.M : Math.max(0, i - step);
      const b = track.closeLoop ? (i + step) % track.M : Math.min(track.M - 1, i + step);
      const left = q.clone().slerp(frames[a], 0.5);
      right.copy(q).slerp(frames[b], 0.5);
      return left.slerp(right, 0.5);
    });
  }
  return frames;
}

export function sampleSeatFrame(track, frames, progress, output, lookAhead = track.chain.isChromosome ? 1.0 : 0.55) {
  const chromatin = track.chain.isChromosome;
  const ahead = progress + lookAhead / track.totalLength;
  const u = track.closeLoop ? MathUtils.euclideanModulo(ahead, 1) : MathUtils.clamp(ahead, 0, 1);
  const f = u * (track.closeLoop ? track.M : track.M - 1);
  const i = Math.floor(f), next = track.closeLoop ? (i + 1) % track.M : Math.min(i + 1, track.M - 1);
  const t = f - i;
  if (!chromatin) return output.copy(frames[i]).slerp(frames[next], t);

  // Interpolate both orientation and angular velocity across the spatial samples.
  // Orient adjacent quaternions to the same hemisphere before the cubic blend.
  const prev = track.closeLoop ? (i - 1 + track.M) % track.M : Math.max(0, i - 1);
  const after = track.closeLoop ? (next + 1) % track.M : Math.min(track.M - 1, next + 1);
  const a = frames[prev], b = frames[i], c = frames[next], d = frames[after];
  const signC = b.dot(c) < 0 ? -1 : 1;
  const t2 = t * t, t3 = t2 * t;
  const wa = -0.5 * t * (1 - t) ** 2 * (a.dot(b) < 0 ? -1 : 1);
  const wb = 1 + 0.5 * (3 * t3 - 5 * t2);
  const wc = 0.5 * (t + 4 * t2 - 3 * t3) * signC;
  const wd = -0.5 * t2 * (1 - t) * signC * (c.dot(d) < 0 ? -1 : 1);
  return output.set(
    wa * a.x + wb * b.x + wc * c.x + wd * d.x,
    wa * a.y + wb * b.y + wc * c.y + wd * d.y,
    wa * a.z + wb * b.z + wc * c.z + wd * d.z,
    wa * a.w + wb * b.w + wc * c.w + wd * d.w
  ).normalize();
}
