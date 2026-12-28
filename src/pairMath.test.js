import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {parseStructureText} from './pdbParser.js';
import {parseChromosomeFile,parseNDBText} from './chromosome.js';
import {buildCoasterTrack,sampleTrackAtU} from './coasterMath.js';
import {positionOnRide} from './explorer.js';
import {createMeasurements,parseSites,formatGenomicGap} from './pairMath.js';
import {placeLabels} from './pairLabels.js';
import {createPairScene} from './pairScene.js';

const from=path=>new URL('../public/'+path,import.meta.url);
async function pdb(id) {
  return parseStructureText(await readFile(from('pdbs/'+id+'.pdb'),'utf8'),id+'.pdb');
}
async function a549() {
  const name='contessoto-a549-chr1.cndb';
  return parseChromosomeFile(new File([await readFile(from('chromosomes/catalog/'+name))],name));
}

test('myoglobin starts at a nonlocal pair measured directly between the two deposited alpha carbons', async()=>{
  const structure=await pdb('1MBN');
  const model=createMeasurements(structure.chains[0]);
  const pair=model.examples()[0];
  const gap=model.measure(...pair);
  assert.deepEqual(pair.map(model.name),['VAL 10','MET 131']);
  assert.deepEqual(pair.map(model.annotation),['Helix A','Helix H']);
  assert.equal(gap.along,'121 steps');
  assert.equal(gap.spatialText,'5.2 Å');
  assert.ok(Math.abs(gap.d-Math.hypot(8.8-8.5,13.3-12.2,18.7-13.6))<1e-6);
  assert.equal(gap.near,true);
  assert.match(model.explain(gap),/alpha carbons/);
  for(const options of [{helixLoopScale:1.45,smoothing:.1},{helixLoopScale:.25,smoothing:.94,closeLoop:false}]) {
    const track=buildCoasterTrack(structure,structure.chains[0].id,options);
    assert.deepEqual(createMeasurements(track.chain).measure(...pair),gap);
    for(const i of pair) assert.equal(sampleTrackAtU(track,positionOnRide(track,i)).meta.resIdx,i);
  }
});

test('A549 uses genomic midpoints and a scale-independent ratio, never ångströms or Hi-C counts',async()=>{
  const structure=await a549();
  const model=createMeasurements(structure.chains[0]);
  const pair=model.examples()[0];
  assert.deepEqual(pair.map(model.name),['Bead 12','Bead 4,687']);
  const gap=model.measure(...pair);
  assert.equal(gap.bp,233750000);
  assert.equal(gap.along,'233.75 Mb');
  assert.equal(gap.spatialText,'1.51×');
  assert.ok(Math.abs(model.spacing-3.8)<1e-6);
  const coords=model.chain.residues.map(r=>({...r,x:100+r.x*32,y:r.z*32-70,z:r.y*32}));
  const scaled=createMeasurements({...model.chain,residues:coords});
  const other=scaled.measure(pair[1],pair[0]);
  assert.equal(other.spatialText,gap.spatialText);
  assert.equal(other.bp,gap.bp);
  assert.match(model.explain(gap),/median/);
  for(const smoothing of [.5,.98]) {
    const track=buildCoasterTrack(structure,model.chain.id,{smoothing});
    for(const i of pair) assert.equal(sampleTrackAtU(track,positionOnRide(track,i)).meta.resIdx,i);
  }
});

test('one step is one observed interval, independent of numbering or insertion codes',()=>{
  const make=(resSeq,iCode,x)=>({resName:'VAL',resSeq,iCode,x,y:0,z:0,ss:'LOOP',atomName:'CA'});
  const m=createMeasurements({residues:[make(9,'',0),make(9,'B',5),make(31,'',10)]});
  assert.equal(m.name(1),'VAL 9B');
  assert.equal(m.measure(1,2).along,'1 step');
  assert.equal(m.measure(0,2).along,'2 steps');
  assert.equal(m.measure(0,1).near,false);
  assert.throws(()=>createMeasurements({residues:[make(1,'',0)]}),RangeError);
});

test('NDB fragments preserve the original bead IDs and never invent missing genomic intervals',()=>{
  const file='CHROM 1 A1 chr1 51 0 0 0\nCHROM 2 A2 chr1 52 2 0 0\nCHROM 3 NA chr1 53 5 0 0\nCHROM 4 NA chr1 54 8 0 0\n';
  const m=createMeasurements(parseNDBText(file).chains[0]);
  assert.equal(m.name(0),'Bead 51');
  assert.equal(m.annotation(2),'Unassigned');
  const gap=m.measure(0,3);
  assert.equal(gap.bp,null);
  assert.equal(gap.along,'3 steps');
  assert.equal(gap.spatialText,'2.67×');
  assert.equal(formatGenomicGap(750),'750 bp');
  assert.equal(formatGenomicGap(1250),'1.25 kb');
  const degenerate=createMeasurements({isChromosome:true,residues:[0,0,0,8].map(x=>({x,y:0,z:0}))});
  assert.equal(degenerate.measure(1,3).spatialText,'N/A');
  assert.equal(degenerate.challenge(0,degenerate.examples()),null);
});

test('every bundled protein and nucleic acid has reproducible, unambiguous questions',async()=>{
  const files=await readdir(from('pdbs/'));
  const chains=[(await a549()).chains[0]];
  for(const file of files.filter(name=>name.endsWith('.pdb'))) chains.push((await pdb(file.slice(0,-4))).chains[0]);
  for(const chain of chains) {
    const m=createMeasurements(chain);
    const pairs=m.examples();
    assert.ok(pairs.length>1);
    const answers=new Set();
    for(let i=0;i<18;i++) {
      const q=m.challenge(i,pairs);
      assert.ok(m.validChallenge(q));
      assert.deepEqual(q,m.challenge(i,pairs));
      const [a,b,c]=q;
      assert.notEqual(m.measure(a,b).spatialText,m.measure(a,c).spatialText);
      answers.add(m.distance(a,b)<m.distance(a,c)?'b':'c');
      if(chain.isNucleic) assert.doesNotMatch(m.explain(m.measure(a,b)),/Cα|alpha carbons/);
    }
    assert.equal(answers.size,2);
  }
});

test('share links use bounded unique one-based indices and reject malformed questions',()=>{
  assert.deepEqual(parseSites('10-131',153),[9,130]);
  assert.deepEqual(parseSites('24-1-114',153),[23,0,113]);
  for(const text of [null,'1','a-1-3','1-3-3','2-2','02-3','1-2-3-4','3-0','1-20','-5-7','1-.4','1-2 ','1-2e0']) {
    assert.equal(parseSites(text,12),null);
  }
  const m=createMeasurements({residues:[0,2,2.04,6].map(x=>({x,y:0,z:0}))});
  for(const values of [[0,1,2],[0,0,1],[1,2,4],[1,2],null,[1,2.5,3]]) assert.equal(m.validChallenge(values),false);
  assert.ok(m.validChallenge([0,2,3]));
});

test('the initial orthographic question view preserves both distance ratios and can pick source positions',async()=>{
  const m=createMeasurements((await pdb('1MBN')).chains[0]);
  const viewports=[];
  const renderer={domElement:{clientWidth:1200,clientHeight:800},setViewport(...rect){viewports.push(rect);},render(){}};
  const scene=createPairScene(renderer,m);
  scene.setRect({left:330,top:50,width:770,height:600});
  const q=m.challenge(0,m.examples());
  scene.setSites(q);
  const [a,b,c]=scene.draw();
  const projected=(p,r)=>Math.hypot(p.x-r.x,p.y-r.y);
  assert.ok(Math.abs(projected(a,b)/projected(a,c)-m.distance(q[0],q[1])/m.distance(q[0],q[2]))<.00001);
  assert.deepEqual(viewports.at(-1),[0,0,1200,800]);
  scene.mix=0;
  const line=scene.draw();
  assert.ok(line.every(p=>p.y===300));
  assert.equal(scene.pick(line[1].x,line[1].y,true),q[1]);
  scene.dispose();
});

test('compact labels stay inside the viewport when positions project onto each other or an edge',()=>{
  const sizes=[0,1,2].map(()=>({w:96,h:28}));
  for(const points of [[[100,91],[101,91],[104,91]],[[1,1],[313,18],[315,148]],[[43,87],[51,83],[266,75]]]) {
    const boxes=placeLabels(points.map(([x,y])=>({x,y})),sizes,318,175);
    for (const [i,box] of boxes.entries()){
      assert.ok(box.left>=0 && box.top>=0 && box.left+box.w<=318 && box.top+box.h<=175);
      for(const prior of boxes.slice(0,i)) {
        assert.ok(box.left+box.w<=prior.left || prior.left+prior.w<=box.left || box.top+box.h<=prior.top || prior.top+prior.h<=box.top);
      }
    }
  }
});

test('a long conformation uses a linear-size coordinate buffer and bounded examples',()=>{
  const n=70000;
  const m=createMeasurements({isChromosome:true,residues:Array.from({length:n},(_,i)=>({
    resSeq:i+1,x:Math.sin(i*.01),y:Math.cos(i*.01),z:i*.000001,compartment:'A1',startBp:i*5000+1,endBp:(i+1)*5000
  }))});
  const pairs=m.examples();
  assert.equal(m.xyz.length,3*n);
  assert.ok(pairs.length>=2 && pairs.length<=10);
  assert.ok(m.validChallenge(m.challenge(0,pairs)));
});

test('every bundled NDB model has a valid pair and a question within each continuous segment',async()=>{
  const dir='chromosomes/catalog/';
  const paths=(await readdir(from(dir))).filter(f=>f.endsWith('.cndb')).map(f=>dir+f);
  paths.push('chromosomes/chr-model.ndb','chromosomes/nir-cs1a.ndb');
  let segments=0;
  for(const file of paths) {
    const structure=await parseChromosomeFile(new File([await readFile(from(file))],file.split('/').at(-1)));
    for(const chain of structure.chains) {
      const m=createMeasurements(chain), pairs=m.examples();
      const label=file+' | '+chain.id;
      assert.ok(m.spacing>0,label);
      for(const [a,b] of pairs) {
        assert.ok(a!==b && a>=0 && b<m.n,label);
        assert.ok(Number.isFinite(m.measure(a,b).spatial),label);
      }
      for(let round=0;round<4;round++) assert.ok(m.validChallenge(m.challenge(round,pairs)),label);
      segments++;
    }
  }
  assert.ok(segments>=paths.length);
});

test('refocusing after moving a marker frames the new pair, even at opposite ends',async()=>{
  const m=createMeasurements((await a549()).chains[0]);
  const renderer={domElement:{clientWidth:375,clientHeight:820},setViewport(){},render(){}};
  const view=createPairScene(renderer,m);
  view.setRect({left:0,top:20,width:330,height:300});
  view.setSites(m.examples()[0]);
  view.setSites([0,Math.floor(m.n/2)],false);
  view.reset();
  view.focus=1;
  const [a,b]=view.draw();
  assert.ok([a,b].every(p=>p.x>=0 && p.x<=330 && p.y>=0 && p.y<=300));
  assert.ok(Math.abs(a.x+b.x-330)<1e-3);
  assert.ok(Math.abs(a.z-b.z)<1e-3);
  view.dispose();
});

test('shared coordinates of a whole region do not produce fictitious zero genomic gaps',async()=>{
  const raw=await readFile(from('chromosomes/nir-cs1a.ndb'),'utf8');
  const model=createMeasurements(parseNDBText(raw).chains[0]);
  assert.equal(model.sharedInterval,true);
  const gap=model.measure(...model.examples()[0]);
  assert.equal(gap.bp,null);
  assert.match(gap.along,/steps/);
  assert.match(model.annotation(gap.i),/Shared interval/);
  assert.match(model.explain(gap),/share one DNA interval/);
  assert.ok(gap.spatial>0);
});
