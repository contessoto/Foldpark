import { createIcons, Ruler, CircleHelp, ImageDown, Share2, X, MoveHorizontal, Play, ArrowLeft, ArrowRight,
  AlignHorizontalSpaceAround, Box, ScanSearch, RotateCcw, ChevronLeft, ChevronRight, Info } from 'lucide';
import { createMeasurements, parseSites } from './pairMath.js';
import { createPairScene, inks, letters } from './pairScene.js';
import { placeLabels } from './pairLabels.js';
import template from './compare.html?raw';
import './compare.css';
export {mountPairRide} from './pairRide.js';

const clamp = (x,lo,hi) => Math.max(lo,Math.min(hi,x));
const pressed = (button,value) => button.setAttribute('aria-pressed',String(value));
const count = n => n.toLocaleString('en-US');

function setMetric(element,value) {
  const [number,unit] = value.replace('×',' ×').split(' ');
  const small = document.createElement('small');
  small.textContent = unit || '';
  element.replaceChildren(number,small);
}

// The 1D/3D tween changes layout only. All text and challenge answers use the
// same source-coordinate measurements, even during rotation and zoom.
export function openPairView(context) {
  const { world, track, selected, link, shareable, title, source, detail, id, attribution } = context;
  const m = createMeasurements(track.chain);
  const pairs = m.examples();
  const linked = parseSites(link.value,m.n);
  let pair = !link.challenge && linked?.length === 2 ? linked :
    (Number.isInteger(selected) ? [selected,m.neighbor(selected)] : pairs[0].slice());
  let pairNumber = pairs.findIndex(([a,b]) => pair[0] === a && pair[1] === b);
  let round = 0, active = link.active===1 ? 1 : 0;
  let question = link.challenge && m.validChallenge(linked) ? linked : m.challenge(round,pairs);
  let quiz = !!(link.challenge && question), answer = null;
  let sites, winner, toastTimer;
  const scene = createPairScene(world.renderer,m);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const previousTitle = document.title;
  const dialog = document.createElement('dialog');
  dialog.id = 'pair-view';
  dialog.autofocus = true;
  dialog.setAttribute('aria-labelledby','pair-title');
  dialog.innerHTML = template;
  createIcons({root:dialog,icons:{Ruler,CircleHelp,ImageDown,Share2,X,MoveHorizontal,Play,ArrowLeft,ArrowRight,
    AlignHorizontalSpaceAround,Box,ScanSearch,RotateCcw,ChevronLeft,ChevronRight,Info},attrs:{'aria-hidden':'true'}});
  const get = name => dialog.querySelector('#pair-'+name);
  const set = (name,text) => { get(name).textContent=text; };
  const stage = get('stage'), slider = get('slider');
  const tools = dialog.querySelector('.pair-view-tools');
  const pins = [...stage.querySelectorAll('.pair-pin')];
  const leaders = [...stage.querySelectorAll('svg > g')];
  const lines = [...stage.querySelectorAll('svg > path')];
  const rows = [get('a'),get('b')];
  const choices = [...dialog.querySelectorAll('[data-choice]')];
  const flat = get('flat'), shape = get('shape'), focus = get('zoom'), reset = get('reset');
  const abort = new AbortController();
  const on = (node,event,fn,options={}) => node.addEventListener(event,fn,{...options,signal:abort.signal});
  const click = (key,fn) => on(get(key),'click',fn);
  const {enabled:wasEnabled} = world.controls;
  const revealed = () => !quiz || answer != null;
  const residueTerm = m.chrom ? 'Bead order' : m.chain.isNucleic ? 'Nucleotide order' : 'Sequence';
  const origin = source + '  ·  ' + detail.replace(/\s+/g,' ');
  set('origin',origin);
  const sourceNote=(context.note||'').replace('; the ','. The ');
  const discrepancy=sourceNote.includes('source filename');
  const caption=data=>discrepancy && data.bp!=null ?
    'DNA gaps use deposited intervals, which differ from the filename. In 3D, 1× is the median neighbor spacing.' :
    m.explain(data);
  get('info').title='Source and measurements';
  get('info').classList.toggle('flagged',discrepancy || m.sharedInterval);
  set('dataset',title+' · '+origin);
  set('credit',[attribution,id && !origin.toLowerCase().includes(id.toLowerCase()) ? id : null].filter(Boolean).join(' · '));
  get('credit').hidden=!get('credit').textContent;
  set('caution',sourceNote);
  get('caution').hidden=!sourceNote;
  const chainStep=m.chain.isNucleic ? 'nucleotide' : 'residue';
  const base=m.chain.residues[0];
  set('step-definition',!m.chrom ?
    'One step goes to the next observed '+chainStep+'. The count follows the entries in this chain, even if the source numbering has gaps.' :
    m.sharedInterval ?
      'All beads are assigned the same interval ('+count(base.startBp)+'–'+count(base.endBp)+' bp). We can count steps between beads, but their DNA separation is unknown.' :
      'Each bead represents a stretch of DNA. The DNA gap is the distance between the centers of two intervals. One Mb is one million base pairs. When intervals are unavailable, the ruler counts bead steps.');
  set('space-definition',m.chrom ?
    'This is the straight-line distance between the two bead centers in this conformation, divided by the median distance between consecutive beads. It describes proximity in one model. A Hi-C frequency would require contact data.' :
    'We measure the straight-line distance in ångströms (Å) between backbone positions. Proteins typically use alpha carbons (Cα). Nucleic acids use C4′ or phosphorus. Ten ångströms equal one nanometer.');
  const about=get('about');
  click('info',()=>about.showModal());
  click('about-close',()=>about.close());
  on(about,'click',e=>{
    if(e.target!==about) return;
    const r=about.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom) about.close();
  });
  set('title',title);
  get('title').classList.toggle('long',title.length>14);
  get('quiz').hidden = !question;
  get('share').hidden = !shareable;
  slider.max = m.n;
  set('axis-name',residueTerm);
  set('range',m.name(0)+'  –  '+m.name(m.n-1));
  set('before-label',residueTerm+'  /  '+count(m.n)+' '+(m.chrom?'beads':m.chain.isNucleic?'nucleotides':'residues'));
  dialog.classList.toggle('chromosome',m.chrom);
  let box, sizes, dirty = true, measuring = true, moving, mix = 1, in3D = true, closeUp = false;
  let closed = false;

  function toast(text) {
    clearTimeout(toastTimer);
    get('toast').hidden=false;
    set('toast',text);
    toastTimer=setTimeout(()=>get('toast').hidden=true,3600);
  }

  function layout() {
    if (closed) return;
    box=stage.getBoundingClientRect();
    if (box.height && box.width) scene.setRect(box);
    if(!quiz) {
      const sep=Math.abs(pair[1]-pair[0])/(m.n-1)*(slider.offsetWidth-28);
      get('ruler').classList.toggle('together',sep<28);
    }
    sizes=pins.map(p=>({w:p.offsetWidth,h:p.offsetHeight}));
    measuring=false;
    dirty=true;
  }

  function pointOverlay(points) {
    const labels=placeLabels(points,sizes,box.width,box.height,mix<.35);
    pins.forEach((pin,i)=>{
      const label=labels[i], leader=leaders[i];
      pin.style.visibility = label ? 'visible' : 'hidden';
      leader.style.display = label ? '' : 'none';
      if(!label) return;
      const p=points[i];
      pin.style.transform=`translate3d(${label.left}px,${label.top}px,0)`;
      leader.firstElementChild.setAttribute('d',`M${p.x} ${p.y} L${label.endX} ${label.endY}`);
      const dot=leader.lastElementChild;
      dot.setAttribute('cx',p.x);
      dot.setAttribute('cy',p.y);
      dot.setAttribute('r',box.height<295?5.3:7);
    });
    for(let i=1;i<=2;i++) {
      const p=points[0], q=points[i];
      const d=q && mix>.05 ? `M${p.x} ${p.y} L${q.x} ${q.y}` : '';
      const path=lines[(i-1)*2];
      path.setAttribute('d',d);
      path.nextElementSibling.setAttribute('d',d);
      path.nextElementSibling.style.stroke=quiz ? inks[i] : '#fff';
    }
  }

  function draw(now) {
    if (closed) return;
    if (measuring) layout();
    if (!box.width || !box.height) return;
    if (moving) {
      const t=clamp((now-moving.start)/moving.duration,0,1);
      const u=t*t*(3-2*t);
      mix=moving.from + u*(moving.to-moving.from);
      scene.focus=moving.fromFocus + u*(moving.toFocus-moving.fromFocus);
      if(t>=1) moving=null;
      dirty=true;
    }
    if (!dirty) return;
    scene.mix=mix;
    pointOverlay(scene.draw());
    dirty=false;
  }

  function view(to3D,zoom=false,duration=800,delay=0) {
    in3D=to3D;
    closeUp=zoom;
    const to=Number(in3D), toFocus=Number(zoom);
    if (!duration || reduce.matches || (to===mix && toFocus===scene.focus)) {
      moving=null;
      mix=to;
      scene.focus=toFocus;
    } else {
      moving={start:performance.now()+delay,from:mix,to,duration,fromFocus:scene.focus,toFocus};
    }
    pressed(flat,!in3D);
    pressed(shape,in3D);
    pressed(focus,closeUp);
    stage.classList.toggle('flat',!in3D);
    get('layout-note').hidden=in3D || !revealed();
    stage.classList.toggle('framed',in3D && zoom);
    stage.setAttribute('aria-label',!revealed() ? 'Sequence in order. Choose B or C to reveal the structure.' :
      in3D ? '3D structure. Arrow keys rotate, plus and minus zoom, Home resets.' :
      'Positions in chain order. Select 3D shape to see their coordinates.');
    stage.tabIndex = in3D ? 0 : -1;
    dirty=true;
  }

  function syncActive(index) {
    active=index;
    rows.forEach((row,k)=>pressed(row,k===index));
    slider.value=pair[active]+1;
    slider.setAttribute('aria-label','Move point '+letters[active]);
    slider.setAttribute('aria-valuetext',m.name(pair[active]));
    get('ruler').style.setProperty('--active',inks[active]);
    get('ruler').dataset.active=letters[active];
    set('hint','Move '+letters[active]+' on the bar or tap the model');
    for (const [key,dir] of [['less',-1],['more',1]]) {
      let target=pair[active]+dir;
      if(target===pair[1-active]) target+=dir;
      const step=get(key);
      step.disabled=target<0 || target>=m.n;
      step.title=step.disabled ? 'End of chain' : 'Move '+letters[active]+' to '+m.name(target);
      step.setAttribute('aria-label',step.title);
    }
    get('ride').querySelector('span').textContent='Ride from '+letters[active];
  }

  function updatePair() {
    const data=m.measure(...pair);
    set('along-label',data.bp!=null ? 'Along the DNA' : m.chrom ? 'Bead order' : 'Along the chain');
    setMetric(get('along'),data.along);
    setMetric(get('dist'),data.spatialText);
    set('fact',caption(data));
    rows.forEach((row,k)=>{
      row.querySelector('strong').textContent=m.name(pair[k]);
      row.querySelector('small').textContent=m.annotation(pair[k]);
      row.title='Move '+letters[k]+' · '+m.name(pair[k])+' · '+m.annotation(pair[k]);
      const pos=100*pair[k]/(m.n-1);
      get('ruler').style.setProperty('--pos-'+k,pos+'%');
    });
    const diff=Math.abs(pair[0]-pair[1])/(m.n-1);
    get('ruler').style.setProperty('--separation',diff*100+'%');
    syncActive(active);
  }

  function updateQuestion() {
    const [a,b,c]=question;
    const gaps=[m.measure(a,b),m.measure(a,c)];
    winner=gaps[0].d<gaps[1].d?1:2;
    set('target',m.name(a));
    choices.forEach((button,k)=>{
      const letter=letters[k+1], name=m.name(question[k+1]);
      const gap=gaps[k];
      button.querySelector('strong').textContent=name;
      button.querySelector('small').textContent=gap.along+(gap.bp!=null?' along DNA':' along the chain');
      button.querySelector('em').textContent=answer ? gap.spatialText : '';
      button.classList.toggle('correct',!!answer && winner===k+1);
      button.classList.toggle('guess',answer===k+1);
      button.setAttribute('aria-disabled',String(!!answer));
      button.setAttribute('aria-label',letter+', '+name+', '+gap.along+' along the chain'+
        (answer?', '+gap.spatialText+' in 3D'+(winner===k+1?', closer':''):''));
    });
    if (!answer) {
      set('feedback','Does the closer point along the chain stay closer in space?');
    } else {
      const win=gaps[winner-1], lose=gaps[2-winner];
      const order=win.steps===lose.steps?'Both are equally far along the chain.':
        win.steps>lose.steps ? 'The chain bends, bringing distant positions together.' :
          'Here the closer point along the chain is also closer in space.';
      set('feedback',(answer===winner?'Correct! ':'')+letters[winner]+' is closer. '+
        (m.chrom?'Distances use the median spacing between adjacent beads.':order));
    }
    get('ride').querySelector('span').textContent='Explore A + '+letters[winner];
  }

  function syncNames() {
    pins.forEach((pin,k)=>{
      pin.hidden=k>=sites.length;
      if(!pin.hidden) pin.querySelector('strong').textContent=m.name(sites[k]);
    });
    measuring=true;
  }

  function show({intro=false}={}) {
    sites=quiz?question:pair;
    document.title = (quiz ? 'Challenge' : 'Compare') + ' · ' + title + ' — Foldpark Explore';
    dialog.classList.toggle('quiz',quiz);
    dialog.classList.toggle('predict',!revealed());
    pressed(get('quiz'),quiz);
    pressed(get('mode'),!quiz);
    get('measurements').hidden=quiz;
    get('question').hidden=!quiz;
    get('ruler').hidden=quiz;
    get('ride').hidden=get('next').hidden=tools.hidden=!revealed();
    get('before').hidden=revealed();
    get('save').title=quiz ? (answer?'Save the answer slide':'Save the question slide') : 'Save a slide as PNG';
    get('save').setAttribute('aria-label',get('save').title);
    get('share').title=quiz?'Share the unanswered question':'Share this pair';
    get('share').setAttribute('aria-label',get('share').title);
    get('next').querySelector('span').textContent=quiz?'Next question':'Next pair';
    if(quiz) updateQuestion(); else updatePair();
    scene.setSites(sites);
    syncNames();
    if(intro) mix=0;
    view(revealed(),false,intro?1000:0,intro?170:0);
  }

  function usePair(next) {
    pair=next;
    active=0;
    quiz=false;
    pairNumber=pairs.findIndex(([a,b])=>a===pair[0] && b===pair[1]);
    show();
  }

  function choose(i) {
    if(quiz || i==null || i===pair[active]) return;
    if(i===pair[1-active]) {
      // A and B can pass each other but never measure the same position.
      const next=i+Math.sign(i-pair[active]);
      if(next<0 || next>=m.n) { slider.value=pair[active]+1; return; }
      i=next;
    }
    pair[active]=i;
    scene.setSites(pair,false);
    if(closeUp) { scene.reset(); view(true,false,180); }
    syncNames();
    updatePair();
    dirty=true;
  }

  click('less',()=>choose(pair[active]-1));
  click('more',()=>choose(pair[active]+1));
  click('mode',()=>{ if(quiz) { quiz=false; show(); } });
  click('quiz',()=>{ if(!quiz && question) { quiz=true; show(); } });
  rows.forEach((row,k)=>on(row,'click',()=>syncActive(k)));
  choices.forEach((button,k)=>on(button,'click',()=>{
    if(answer || !quiz) return;
    answer=k+1;
    show({intro:true});
  }));
  click('ride',()=>{
    if(quiz) {
      if(answer) usePair([question[0],question[winner]]);
      return;
    }
    const start=pair[active];
    close();
    context.ride(start,{indices:pair.slice(),active,names:pair.map(m.name),spatialText:m.measure(...pair).spatialText});
  });
  click('next',()=>{
    if(quiz) {
      const next=m.challenge(++round,pairs);
      if(!next) return;
      answer=null; question=next;
      show();
      choices[0].focus({preventScroll:true});
    } else {
      pairNumber=(pairNumber+1)%pairs.length;
      pair=pairs[pairNumber].slice();
      active=0; show();
    }
  });
  click('flat',()=>view(false));
  click('shape',()=>view(true));
  click('zoom',()=>{
    scene.reset();
    view(true,!closeUp,in3D?530:940);
  });
  function home() { scene.reset(); view(true,false,300); }
  click('reset',home);
  click('share',()=>context.share(quiz?'challenge':'compare',sites));
  click('save',async()=>{
    const button=get('save');
    button.disabled=true;
    const selection=sites.slice(), solution=!!answer;
    try {
      const { saveSlide } = await import('./pairSlide.js');
      if(!closed) await saveSlide({m,title,origin,id,attribution,selection,solution,caption,discrepancy,renderer:world.renderer});
    } catch (error) {
      console.error(error);
      toast('Could not save this image. Try again.');
    } finally { button.disabled=false; dirty=true; }
  });
  on(slider,'pointerdown',e=>{
    const r=slider.getBoundingClientRect();
    const t=clamp((e.clientX-r.left-14)/(r.width-28),0,1)*(m.n-1);
    const da=Math.abs(t-pair[0]), db=Math.abs(t-pair[1]);
    if(Math.min(da,db)/(m.n-1)*(r.width-28)<15 && Math.abs(da-db)>.001) syncActive(da<db?0:1);
  });
  on(slider,'input',()=>choose(Number(slider.value)-1));

  const pointers=new Map();
  let originTap, previousDistance;
  const pinch=()=>{const [a,b]=[...pointers.values()]; return Math.hypot(b.x-a.x,b.y-a.y);};
  on(stage,'pointerdown',e=>{
    if(!revealed() || e.button!==0) return;
    stage.setPointerCapture(e.pointerId);
    const p={x:e.clientX,y:e.clientY};
    pointers.set(e.pointerId,p);
    originTap=pointers.size===1?p:null;
    if(pointers.size===2) previousDistance=pinch();
  });
  on(stage,'pointermove',e=>{
    const p=pointers.get(e.pointerId);
    if(!p) return;
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(originTap && Math.hypot(e.clientX-originTap.x,e.clientY-originTap.y)>5) originTap=null;
    if(!in3D) return;
    if(pointers.size===2) {
      const length=pinch();
      if(length && previousDistance) scene.magnify(length/previousDistance);
      previousDistance=length;
    } else if(!originTap) scene.rotate(e.clientX-p.x,e.clientY-p.y);
    dirty=true;
  });
  on(stage,'pointerup',e=>{
    if(!pointers.delete(e.pointerId) || !originTap || quiz) return;
    const x=e.clientX-box.left, y=e.clientY-box.top;
    const picked=scene.pick(x,y,e.pointerType!=='mouse');
    if(picked!==undefined && pair.includes(picked)) syncActive(pair.indexOf(picked));
    else choose(picked);
    originTap=null;
  });
  on(stage,'lostpointercapture',e=>{ pointers.delete(e.pointerId); originTap=null; });
  on(stage,'wheel',e=>{
    if(!in3D) return;
    e.preventDefault();
    scene.magnify(Math.exp(-e.deltaY*(e.deltaMode===1 ? .045 : .0018)));
    dirty=true;
  },{passive:false});
  on(stage,'keydown',e=>{
    if(!in3D) return;
    const shifts={ArrowUp:[0,-10],ArrowDown:[0,10],ArrowLeft:[-10,0],ArrowRight:[10,0]};
    if(shifts[e.key]) scene.rotate(...shifts[e.key]);
    else if(e.key==='+' || e.key==='=') scene.magnify(1.18);
    else if(e.key==='-') scene.magnify(1/1.18);
    else if(e.key==='Home') home();
    else return;
    dirty=true;
    e.preventDefault();
  });

  const observer=new ResizeObserver(()=>{ measuring=true; });
  function close() {
    if(closed) return;
    closed=true;
    clearTimeout(toastTimer);
    abort.abort();
    observer.disconnect();
    document.body.classList.remove('pairing');
    if(about.open) about.close();
    dialog.close();
    dialog.remove();
    document.title = previousTitle;
    scene.dispose();
    world.controls.enabled=wasEnabled;
    context.closed();
  }
  click('exit',close);
  on(dialog,'cancel',e=>{ if(e.target===dialog) { e.preventDefault(); close(); } });
  on(dialog,'close',e=>{ if(e.target===dialog) close(); });
  on(window,'resize',()=>{ measuring=true; });
  on(document,'visibilitychange',()=>{ dirty=true; });
  on(world.renderer.domElement,'webglcontextrestored',()=>{ dirty=true; });
  try {
    show({intro:!quiz});
    document.body.append(dialog);
    document.body.classList.add('pairing');
    world.controls.enabled=false;
    dialog.showModal();
    observer.observe(stage);
    observer.observe(dialog);
    document.fonts.ready.then(()=>{ measuring=true; });
    if(link.value && link.value!=='1' && (!linked || (link.challenge ? !m.validChallenge(linked) : linked.length!==2))) {
      toast('These positions are unavailable. Showing an example.');
    }
    layout();
  } catch(error) {
    close();
    throw error;
  }
  return {draw,close};
}
