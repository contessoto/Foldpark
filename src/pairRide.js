import {positionOnRide} from './explorer.js';
import {inks,letters} from './pairScene.js';

// Only rides begun from Compare have these two bookmarks. The positions are
// recomputed after smoothing because distance along a rail is not a residue index.
export function mountPairRide(track,selection,{jump,compare}) {
  const {indices,names,spatialText}=selection;
  const labels=document.querySelector('.scrubber-labels');
  const bar=document.getElementById('ss-bar-container');
  const buttons=document.createElement('div');
  buttons.className='pair-bookmarks';
  buttons.setAttribute('role','group');
  buttons.setAttribute('aria-label','Pause at a position or compare again');
  const abort=new AbortController();
  const {signal}=abort;
  const positions=[];
  const pins=indices.map((index,k)=>{
    const pin=document.createElement('i');
    pin.className='pair-bookmark-pin';
    pin.style.setProperty('--ink',inks[k]);
    pin.setAttribute('aria-hidden','true');
    bar.append(pin);
    const button=document.createElement('button');
    button.type='button';
    button.style.setProperty('--ink',inks[k]);
    button.title='Pause at '+letters[k]+' · '+names[k];
    button.setAttribute('aria-label',button.title);
    button.dataset.jump=letters[k];
    const label=document.createElement('span');
    label.textContent=names[k];
    const marker=document.createElement('b');
    marker.textContent=letters[k];
    button.append(marker,label);
    button.addEventListener('click',()=>jump(positions[k]),{signal});
    buttons.append(button);
    return pin;
  });
  const back=document.createElement('button');
  back.type='button';
  back.title='Return to this comparison';
  back.id='return-to-pair';
  const distance=document.createElement('span');
  distance.textContent=spatialText+' · ';
  back.append(distance,'Compare');
  back.addEventListener('click',compare,{signal});
  buttons.insertBefore(back,buttons.lastElementChild);
  labels.prepend(buttons);

  function update(next) {
    indices.forEach((index,k)=>{
      positions[k]=positionOnRide(next,index);
      pins[k].style.left=positions[k]*100+'%';
    });
  }
  function end() {
    abort.abort();
    buttons.remove();
    pins.forEach(p=>p.remove());
  }
  update(track);
  return {end,update,chain:track.chain};
}
