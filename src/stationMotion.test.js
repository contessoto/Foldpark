import assert from 'node:assert/strict';
import test from 'node:test';
import { orbitDistance } from './stationMotion.js';

test('the station keeps the whole track in frame through a full turn', () => {
  const points = [{x:20,y:38,z:11}, {x:-18,y:-37,z:49}, {x:60,y:2,z:-35}];
  const center = {x:1,y:3,z:8};
  for (const [width,height] of [[350,240],[780,505],[550,145]]) {
    for (const s of [-.18,0,.11]) {
      const c = Math.sqrt(1-s*s), f = 1024;
      const d = orbitDistance(points, center, s, f, width, height);
      for (let i=0; i<360; i++) {
        const a = i * Math.PI/180;
        for (const p of points) {
          const x = p.x-center.x, y = p.y-center.y, z = p.z-center.z;
          const side = x*Math.cos(a)-z*Math.sin(a);
          const front = x*Math.sin(a)+z*Math.cos(a);
          const k = f/(d - front*c - y*s);
          assert(k > 0 && Math.abs(side*k) < width/2);
          assert(Math.abs((y*c-front*s)*k) < height/2);
        }
      }
    }
  }
});
