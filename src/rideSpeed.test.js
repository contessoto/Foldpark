import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { stepCoasterPhysics } from './coasterMath.js';

// Straight descent with no lift or bends to slow the cart.
const descent = {
  M: 2, closeLoop: false, totalLength: 100,
  points: [new Vector3(0, 60, 0), new Vector3(80, 0, 0)],
  tangents: Array(2).fill(new Vector3(0.8, -0.6, 0)),
  normals: Array(2).fill(new Vector3(0.6, 0.8, 0)),
  curvatures: Array(2).fill(new Vector3()),
  sampleMeta: [{ resFloat: 0 }, { resFloat: 1 }],
  bendSpeeds: [100, 100]
};

function step(state, physicsMode, speedMultiplier) {
  stepCoasterPhysics(descent, state, 1 / 60, { physicsMode, speedMultiplier });
}

test('constant mode eases into a new speed without restarting the ride', () => {
  const cart = { u: 0.2 };
  step(cart, 'constant', 0.5);
  const { u, speed } = cart;
  step(cart, 'constant', 1);
  assert.ok(cart.u > u);
  assert.ok(cart.speed > speed && cart.speed < 2 * speed);
  for (let i = 0; i < 60; i++) step(cart, 'constant', 1);
  assert.equal(cart.speed, 2 * speed);
});

test('turning down the speed slows a moving cart even on a descent', () => {
  const cart = { u: 0.2 };
  step(cart, 'physics', 1);
  const { u, speed } = cart;
  const unchanged = { ...cart };
  step(unchanged, 'physics', 1);
  step(cart, 'physics', 0.5);
  assert.ok(unchanged.speed > speed);
  assert.ok(cart.speed < speed && cart.speed > speed / 2);
  assert.ok(cart.u > u && cart.u < unchanged.u);
});
