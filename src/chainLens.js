import { regionLabel, structureKey } from './structureKey.js';
import { genomicInterval } from './chromatinStyle.js';

const el = id => document.getElementById(id);
const fmt = n => n.toLocaleString('en-US');
export const residueName = r => r.resName + ' ' + r.resSeq + (r.iCode || '');

function endpoints(track) {
  const first = track.residues[0], last = track.residues.at(-1);
  if (!track.chain.isChromosome) return residueName(first) + ' – ' + residueName(last);
  if (Number.isFinite(first.startBp) && Number.isFinite(last.endBp)) {
    return fmt(first.startBp) + ' – ' + fmt(last.endBp) + ' bp';
  }
  return 'Beads 1 – ' + fmt(track.nRes);
}

// The ruler is in sequence order, independent of helix magnification, curved
// arc length and the artificial return. A bin is one source coordinate.
export function createChainLens(world, palette, { select, clear, focus, probe }) {
  const root = el('chain-lens'), legend = el('circuit-legend'), input = el('chain-position');
  const canvas = el('chain-bands'), value = el('chain-readout'), title = el('chain-title');
  const description = el('circuit-description');
  let track, items, runs, base, caption, resting, pinned = null, active = null, picked;
  function draw() {
    if (!track || !canvas.clientWidth || !canvas.clientHeight) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = canvas.clientWidth * ratio;
    canvas.height = canvas.clientHeight * ratio;
    const ctx = canvas.getContext('2d');
    const height = canvas.height;
    const w = canvas.width / track.nRes;
    const paletteByKey = new Map(items.map(o => [o.key, o.color]));
    for (const [i, {start,end,key}] of runs.entries()) {
      const left = start * w, span = (end-start) * w;
      const h = key === 'LOOP' ? height*.31 : height;
      ctx.fillStyle = paletteByKey.get(key);
      ctx.globalAlpha = (!active || active === key || active === 'LIFT') ? 1 : .2;
      if (track.chain.isChromosome || span < 3*ratio) {
        ctx.fillRect(left, (height-h)*.5, span + .22, h);
      } else {
        ctx.beginPath();
        const gap = runs[i+1]?.key === key ? 1.4*ratio : 0;
        ctx.roundRect(left, (height-h)*.5, span-gap, h, Math.min(2.6*ratio, (span-gap)/2));
        ctx.fill();
        const id = track.residues[start].helixLabel;
        if (id && span >= (id.length * 5 + 6)*ratio && h >= 10 * ratio) {
          ctx.fillStyle = '#120a21';
          ctx.font = 'bold ' + Math.min(10*ratio, .83*h) + 'px system-ui';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(id, left + (span-gap)*.5, height*.54);
        }
      }
    }
  }
  new ResizeObserver(draw).observe(canvas);
  function updateLabels() {
    if (!track) return;
    const item = items.find(o => o.key === active);
    let label = base;
    if (picked != null) {
      const r = track.residues[picked];
      label = (track.chain.isChromosome ? genomicInterval(r) : residueName(r)) + ' · ' + regionLabel(r);
    } else if (item) {
      label = item.n ? item.amount + ' · ' + (100*item.n/track.nRes).toFixed(1) + '%' : 'Scenic track only';
    }
    value.textContent = label;
    title.textContent = caption;
    root.style.setProperty('--key', item?.color || '#e6efff');
    root.classList.toggle('has-point', picked != null);
    if (picked != null) {
      input.value = picked;
      input.setAttribute('aria-valuetext', label);
      root.style.setProperty('--position', ((picked + .5) * 100 / track.nRes) + '%');
    } else {
      root.style.removeProperty('--position');
      input.value = 0;
      input.setAttribute('aria-valuetext', 'Choose a starting point');
    }
    description.textContent = item?.explanation || resting || '';
    description.classList.toggle('explaining', !!item);
  }
  function emphasize(key) {
    if (active === key) return;
    active = key;
    focus(key);
    legend.classList.toggle('filtered', !!key);
    for (const button of legend.children) button.classList.toggle('emphasis', button.dataset.key === key);
    updateLabels();
    draw();
  }
  function lock(key) {
    pinned = pinned === key ? null : key;
    clear();
    for (const button of legend.children) button.setAttribute('aria-pressed', String(button.dataset.key === pinned));
    emphasize(pinned);
  }
  function buildLegend() {
    legend.replaceChildren();
    for (const item of items) {
      if (world.sourcePreview && item.key === 'LIFT') continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.key = item.key;
      button.setAttribute('aria-pressed', 'false');
      button.style.setProperty('--tint', item.color);
      button.setAttribute('aria-label','Highlight ' + item.name);
      const dot = document.createElement('i');
      button.append(dot, item.key === 'NA' ? 'N/A' : item.name);
      button.title = item.key === 'NA' ? 'Unassigned' : 'Highlight ' + item.name;
      button.addEventListener('pointerenter', e => {
        if (e.pointerType === 'mouse' && !pinned && picked == null) emphasize(item.key);
      });
      button.addEventListener('pointerleave', () => emphasize(pinned));
      button.onclick = () => lock(item.key);
      legend.append(button);
    }
  }
  let probeActive = false;
  function move(index) {
    if (!track) return;
    if (probeActive) stopProbe();
    if (pinned) lock(null);
    select(index);
  }
  function indexAt(e) {
    const box = input.getBoundingClientRect();
    return Math.min(track.nRes-1, Math.max(0, Math.round((e.clientX-box.left)/box.width * (track.nRes-1))));
  }
  input.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse' || e.buttons || picked != null || pinned) return;
    const i = indexAt(e), r = track.residues[i];
    value.textContent = (track.chain.isChromosome ? genomicInterval(r) : residueName(r)) + ' · ' + regionLabel(r);
    probeActive = true;
    root.classList.add('probing');
    root.style.setProperty('--position', ((i+.5)*100/track.nRes)+'%');
    probe(i);
  });
  function stopProbe() {
    probeActive = false;
    root.classList.remove('probing');
    probe(null);
    updateLabels();
  }
  input.addEventListener('pointerleave', stopProbe);
  input.addEventListener('input', () => move(input.valueAsNumber));
  input.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !track) return;
    stopProbe();
    move(indexAt(e));
  });
  input.addEventListener('keydown', e => {
    if (e.key === 'Escape') { clear(); return; }
    if (e.key === 'Enter' && picked != null) { e.preventDefault(); el('ride-here').click(); }
    if (e.key === 'Home' || e.key === 'End') move(e.key === 'Home' ? 0 : track.nRes-1);
  });
  function reset() {
    pinned = null;
    emphasize(null);
    for (const button of legend.children) button.setAttribute('aria-pressed', 'false');
  }
  function view(previousKey) {
    if (!track) return;
    reset();
    root.hidden = !world.sourcePreview && world.colorMode !== 'ss';
    caption = track.chain.isChromosome ? 'Bead order' : track.chain.inferredSS ? 'Sequence · inferred' : 'Sequence';
    buildLegend();
    if (!root.hidden && previousKey && previousKey !== 'LIFT') {
      pinned = previousKey;
      for (const button of legend.children) button.setAttribute('aria-pressed', String(button.dataset.key === pinned));
      emphasize(pinned);
    } else {
      updateLabels();
      draw();
    }
  }
  return {
    setTrack(next) {
      track = next;
      resting = '';
      picked = null;
      base = endpoints(track);
      ({items, runs} = structureKey(track, palette));
      input.max = track.nRes-1;
      input.setAttribute('aria-label', track.chain.isChromosome ? 'Select a genomic bead' : 'Select a position along the chain');
      view();
    },
    updateCaption(text) {
      resting = text;
      updateLabels();
    },
    pin(index) { picked = index; updateLabels(); },
    get key() { return pinned; },
    reset, view, stopProbe
  };
}
