import {createPairScene, inks, letters, ramp} from './pairScene.js';
import {placeLabels} from './pairLabels.js';

const white='#f6f9ff', muted='#bbcae2', accent='#ff905e', dark='#061325';
const family='"Space Grotesk", sans-serif';
const display='italic 800 100px "Barlow Condensed", sans-serif';

function illustration(ctx,m,renderer,sites,flat) {
  const w=1030,h=772,left=816,top=97;
  const model=createPairScene(renderer,m);
  try {
    model.setSites(sites);
    model.mix=flat ? 0 : 1;
    const {picture,points}=model.snapshot(w,h);
    ctx.save();
    ctx.translate(left,top+h);
    ctx.scale(1,-1);
    ctx.drawImage(picture,0,0);
    ctx.restore();
    ctx.save();
    ctx.translate(left,top);
    const labels=sites.map(i=>m.name(i));
    ctx.font='700 23px '+family;
    const sizes=labels.map(label=>({w:ctx.measureText(label).width+81,h:56}));
    const boxes=placeLabels(points,sizes,w,h,flat);
    ctx.lineCap='round';
    // The two distances are shown in the same colors as the answer choices.
    if(!flat) for(let k=1;k<points.length;k++) {
      ctx.beginPath();
      ctx.moveTo(points[0].x,points[0].y);
      ctx.lineTo(points[k].x,points[k].y);
      ctx.lineWidth=10;
      ctx.strokeStyle=dark;
      ctx.stroke();
      ctx.setLineDash([5,9]);
      ctx.lineWidth=4;
      ctx.strokeStyle=points.length===3?inks[k]:white;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    boxes.forEach((b,k)=>{
      const {x,y}=points[k];
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(b.endX,b.endY);
      ctx.strokeStyle=dark;ctx.lineWidth=5;ctx.stroke();
      ctx.strokeStyle=inks[k];ctx.lineWidth=2.5;ctx.stroke();
    });
    boxes.forEach((b,k)=>{
      const {x,y}=points[k];
      circle(ctx,x,y,11,inks[k]);
      ctx.beginPath();ctx.roundRect(b.left,b.top,b.w,b.h,28);
      ctx.fillStyle=dark;ctx.fill();
      ctx.strokeStyle=inks[k];ctx.lineWidth=2;ctx.stroke();
      circle(ctx,b.left+28,b.top+28,22,inks[k],letters[k]);
      ctx.font='700 23px '+family;
      ctx.textAlign='left';
      ctx.fillStyle=white;
      ctx.fillText(labels[k],b.left+61,b.top+28);
    });
    ctx.restore();
    if(flat) {
      ctx.textAlign='center';
      ctx.fillStyle=muted;
      ctx.font='700 23px '+family;
      ctx.fillText(m.chrom?'BEAD ORDER':'SEQUENCE ORDER',left+w/2,235);
      ctx.font='500 28px '+family;
      ctx.fillText('Predict the closer point before seeing the 3D model.',left+w/2,732);
      ctx.textAlign='left';
    }
  } finally { model.dispose(); }
}

function circle(ctx,x,y,r,color,letter) {
  ctx.beginPath();
  ctx.arc(x,y,r,0,2*Math.PI);
  ctx.fillStyle=color;ctx.fill();
  ctx.lineWidth=4;ctx.strokeStyle=dark;ctx.stroke();
  if(!letter) return;
  ctx.fillStyle=dark;
  ctx.font='700 24px '+family;
  ctx.textAlign='center';
  ctx.fillText(letter,x,y+1);
  ctx.textAlign='left';
}

function makeSlide({m,title,origin,id,attribution,selection,solution,caption,discrepancy,renderer}) {
  const canvas=document.createElement('canvas');
  canvas.width=1920;
  canvas.height=1080;
  const ctx=canvas.getContext('2d');
  const quiz=selection.length===3, predict=quiz && !solution;
  const [a,b,c]=selection;
  const ab=m.measure(a,b), ac=quiz && m.measure(a,c);
  const bg=ctx.createRadialGradient(1362,463,30,1329,492,1150);
  bg.addColorStop(0,'#163452');bg.addColorStop(.48,'#0d1d37');bg.addColorStop(1,'#050c1c');
  ctx.fillStyle=bg;ctx.fillRect(0,0,1920,1080);
  ctx.fillStyle='#93cfff18';
  for(let x=843;x<1840;x+=32) for(let y=155;y<818;y+=32) ctx.fillRect(x,y,2,2);
  ctx.textBaseline='middle';
  const text=(value,x,y,size,color=white,max=710,weight=700)=>{
    ctx.font=weight+' '+size+'px '+family;
    ctx.fillStyle=color;
    ctx.fillText(value,x,y,max);
  };
  const rule=(x,y,length)=>{
    ctx.fillStyle='#b3d4ff40';
    ctx.fillRect(x,y,length,2);
  };
  const paragraph=(value,x,y,width)=>{
    let line='';
    ctx.font='500 26px '+family;
    for(const word of value.split(' ')) {
      const next=line ? line+' '+word : word;
      if (ctx.measureText(next).width>width) {
        text(line,x,y,26,muted,width,500);y+=36;line=word;
      } else line=next;
    }
    if(line) text(line,x,y,26,muted,width,500);
  };
  ctx.font=display.replace('100px','52px');ctx.fillStyle=white;ctx.fillText('FOLDPARK',84,76);
  text('EXPLORE',282,78,19,accent);
  ctx.textAlign='right';
  text(quiz ? (predict?'CHALLENGE   /   PREDICT':'CHALLENGE   /   REVEAL') : '1D ORDER   /   3D SHAPE',1836,77,22,muted);
  ctx.textAlign='left';
  rule(84,124,1752);
  text(origin.toUpperCase(),84,189,22,accent,713);
  ctx.font=display;ctx.fillStyle=white;ctx.fillText(title.toUpperCase(),84,267,711);
  rule(84,352,689);

  if(quiz) {
    text('Which point is closer to',84,417,44);
    text(m.name(a)+' in 3D?',84,471,44,inks[0]);
    [ab,ac].forEach((measure,k)=>{
      const y=573+k*117;
      const idx=k+1;
      circle(ctx,113,y,28,inks[idx],letters[idx]);
      text(m.name(selection[idx]),165,y-16,34);
      text(measure.along+(measure.bp!=null?' along DNA':' along the chain'),165,y+25,24,muted);
      if(!predict) {
        ctx.textAlign='right';
        text(measure.spatialText,766,y,41,inks[idx]);
        ctx.textAlign='left';
      }
    });
    if(!predict) {
      const win=ab.d<ac.d?1:2;
      text(letters[win]+' is closer to A in this structure.',84,799,32,inks[win]);
    }
  } else {
    text(ab.bp!=null?'ALONG THE DNA':m.chrom?'BEAD ORDER':'ALONG THE CHAIN',84,416,22,muted);
    text('DISTANCE IN 3D',479,416,22,muted);
    text(ab.along,80,494,68,white,357);
    text(ab.spatialText,475,494,68,inks[0],310);
    rule(84,569,689);
    selection.forEach((site,k)=>{
      const x=85+366*k;
      circle(ctx,x+26,646,26,inks[k],letters[k]);
      text(m.name(site),x+69,625,31,white,259);
      text(m.annotation(site),x+69,671,24,muted,266);
    });
    paragraph(caption(ab),84,757,715);
  }

  illustration(ctx,m,renderer,selection,predict);
  if(!quiz) {
    const band=ctx.createLinearGradient(110,0,1810,0);
    ramp.forEach((color,k)=>band.addColorStop(k/(ramp.length-1),color));
    ctx.fillStyle=band;ctx.fillRect(110,917,1700,11);
    const pos=selection.map(i=>110+1700*i/(m.n-1));
    const split=Math.abs(pos[0]-pos[1])<52;
    pos.forEach((x,k)=>circle(ctx,x,922+(split?(k?26:-26):0),25,inks[k],letters[k]));
    text(m.name(0),87,971,21,muted);
    ctx.textAlign='right';text(m.name(m.n-1),1833,971,21,muted);ctx.textAlign='left';
  } else {
    const note=!m.chrom ? 'Steps count observed positions along the chain. Distances in 3D use source coordinates in ångströms.' :
      (discrepancy ? 'Gaps use deposited intervals, which differ from the filename.' :
        ab.bp==null || ac.bp==null ? 'The DNA gap is unavailable. Steps count bead positions.' : 'DNA gaps use bead interval centers.') +
        ' One unit in 3D is the median spacing of adjacent beads.';
    text(note,86,929,25,muted,1730,500);
  }
  rule(84,998,1752);
  const citation=id && !origin.toLowerCase().includes(id.toLowerCase()) ? origin+'  ·  '+id : origin;
  text([attribution,citation].filter(Boolean).join('  ·  '),84,1038,21,muted,1420,500);
  ctx.textAlign='right';text('CONTESSOTO LAB',1836,1038,21,white);
  return canvas;
}

export async function saveSlide(options) {
  const {id,selection,solution}=options;
  const kind=selection.length===2?'comparison':solution?'answer':'question';
  const canvas=makeSlide(options);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
  if (!blob) throw new Error('Cannot encode slide as PNG');
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');
  a.download=['foldpark',(id||'local').replace(/[^a-zA-Z0-9_-]/g,'-'),kind,...selection.map(i=>i+1)].join('-')+'.png';
  a.href=url;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
