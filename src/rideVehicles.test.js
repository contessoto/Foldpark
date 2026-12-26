import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  CARTS,
  createCartMesh,
  animateCartDynamics,
  createTrainCoupler,
  updateTrainCoupler
} from './rideVehicles.js';

test('all 5 PBR carts build valid geometries, bogie wheel rigs, and contact shadows', () => {
  assert.equal(CARTS.length, 5);
  for (const cart of CARTS) {
    for (const isLead of [true, false]) {
      const mesh = createCartMesh(cart.id, isLead, 0.48);
      const rig = mesh.userData.ultraRig;
      assert.ok(rig, `missing ultraRig on ${cart.id}`);
      assert.equal(rig.roadWheels.length, 8);
      assert.equal(rig.upstopWheels.length, 4);
      assert.equal(rig.guideWheels.length, 4);
      assert.ok(rig.shadowPlane.isMesh);

      const holder = new THREE.Group();
      holder.add(mesh);
      animateCartDynamics(holder, 14.5, 2.4, 0.6, false, true);
      assert.ok(rig.roadWheels[0].mesh.rotation.x < 0);
      assert.ok(rig.bodyGroup.position.y < 0);

      animateCartDynamics(holder, 14.5, 2.4, 0.6, true, false);
      assert.equal(rig.bodyGroup.position.y, 0);
      assert.equal(rig.shadowPlane.visible, false);
    }
  }
});

test('articulated train coupler connects leadCar and trailCar hitches cleanly', () => {
  const lead = new THREE.Group();
  const trail = new THREE.Group();
  lead.position.set(0, 5, 0);
  trail.position.set(0, 5, 2.85);
  const coupler = createTrainCoupler();
  updateTrainCoupler(coupler, lead, trail, true);
  assert.equal(coupler.visible, true);
  assert.ok(coupler.userData.bar.scale.y > 0.5 && coupler.userData.bar.scale.y < 2.0);
});
