import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';

// Filter rotations along distance on the track. Seeking or changing speed then gives
// the same seat orientation at a given point, including through a full inversion.
export function buildSeatFrames(track) {
  const matrix = new Matrix4(), backward = new Vector3();
  let frames = track.tangents.map((t, i) => new Quaternion().setFromRotationMatrix(
    matrix.makeBasis(track.binormals[i], track.normals[i], backward.copy(t).negate())
  ).normalize());
  const right = new Quaternion();
  for (const radius of [0.4, 0.85, 1.45, 2.2, 2.7]) {
    const step = MathUtils.clamp(Math.round(radius / track.ds), 1, Math.max(1, Math.floor(track.M / 8)));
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

export function sampleSeatFrame(track, frames, progress, output) {
  const ahead = progress + 0.55 / track.totalLength;
  const u = track.closeLoop ? MathUtils.euclideanModulo(ahead, 1) : MathUtils.clamp(ahead, 0, 1);
  const f = u * (track.closeLoop ? track.M : track.M - 1);
  const i = Math.floor(f), next = track.closeLoop ? (i + 1) % track.M : Math.min(i + 1, track.M - 1);
  return output.copy(frames[i]).slerp(frames[next], f - i);
}
