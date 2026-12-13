import { buildTourStops } from './tourStops.js';
import { sampleTrackAtU } from './coasterMath.js';

const el = id => document.getElementById(id);
const pad = n => String(n).padStart(2, '0');

export function createGuidedRide({ world, state, seek, setCameraMode, setPlaying }) {
  const card = el('ride-guide'), dots = el('guide-stops');
  const pair = el('guide-pair'), skip = el('guide-skip');
  const pins = el('tour-pins');
  let stops = [], index = 0, partner = false;
  let target = -1;

  function layout() {
    if (card.hidden) return;
    const gap = innerHeight - el('bottom-scrubber').getBoundingClientRect().top;
    card.style.bottom = gap + 10 + 'px';
    const top = el('top-hud').getBoundingClientRect().bottom;
    card.style.maxHeight = Math.max(54, innerHeight - top - gap - 22) + 'px';
  }
  const observer = new ResizeObserver(layout);

  function end() {
    observer.disconnect();
    card.hidden = true;
    pins.replaceChildren();
    stops = [];
    target = -1;
    world.contactPair = null;
    if (world.cameraMode === 'orbit' && !world.boarding) world.frameParkOverview();
  }

  function visit(i, other = false) {
    const stop = stops[i];
    if (!stop) return;
    const switchingPair = index === i && partner !== other && world.cameraMode === 'orbit';
    index = i;
    partner = other;
    target = -1;
    setPlaying(false);
    if (card.classList.contains('between')) card.classList.remove('between');
    skip.hidden = true;
    const last = i === stops.length - 1;
    const hasPair = stop.partnerU != null;
    const label = other ? stop.partnerLabel : stop.label;
    el('guide-counter').textContent = 'Stop ' + pad(i+1) + ' / ' + pad(stops.length);
    el('guide-title').textContent = stop.title;
    el('guide-label').textContent = label;
    card.dataset.kind = stop.kind;
    el('guide-copy').textContent = stop.text;
    el('guide-back').disabled = i === 0;
    el('guide-next').hidden = last;
    el('guide-play').querySelector('span').textContent = last ? 'Finish tour' : 'Ride';
    el('guide-play').title = last ? 'Continue without stops' : 'Ride to the next stop';
    for (let j=0; j<stops.length; j++) {
      dots.children[j].setAttribute('aria-current', String(i === j));
      pins.children[j].classList.toggle('current', i === j && !other);
    }
    pair.hidden = !hasPair;
    if (hasPair) pair.textContent = '⇄  Jump to ' + (other ? stop.label : stop.partnerLabel);
    const point = u => state.track.rawPoints[sampleTrackAtU(state.track, u).meta.resIdx];
    world.contactPair = hasPair ? [point(stop.u), point(stop.partnerU)] : null;
    if (other) world.contactPair.reverse();
    if (!switchingPair) layout();
    card.scrollTop = 0;
    el('guide-info').scrollTop = 0;
    const wide = i === 0 || hasPair || last;
    if (!switchingPair) setCameraMode(wide ? 'orbit' : 'chase');
    seek(other ? stop.partnerU : stop.u);
  }

  function start(number = 1, showPartner = false) {
    stops = buildTourStops(state.track);
    if (stops.length < 2) { end(); setPlaying(true); return; }
    card.hidden = false;
    observer.observe(el('top-hud'));
    observer.observe(el('bottom-scrubber'));
    dots.replaceChildren();
    pins.replaceChildren();
    stops.forEach((stop, i) => {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.title = stop.title + ' · ' + stop.label;
      dot.setAttribute('aria-label', 'Stop ' + (i+1) + '. ' + dot.title);
      dot.onclick = () => visit(i);
      dots.append(dot);
      const pin = document.createElement('i');
      pin.style.left = stop.u * 100 + '%';
      pins.append(pin);
    });
    const i = stops[number-1] ? number-1 : 0;
    visit(i, showPartner && stops[i].partnerU != null);
  }

  function travel() {
    if (!stops.length || target >= 0) return;
    if (partner) seek(stops[index].u);
    target = index + 1;
    if (target >= stops.length) return end();
    world.contactPair = null;
    card.classList.add('between');
    skip.hidden = false;
    skip.querySelector('span').textContent = 'Skip to ' + stops[target].title;
    if (world.cameraMode === 'orbit') setCameraMode('chase');
  }

  el('guide-close').onclick = end;
  el('guide-next').onclick = () => visit(index+1);
  el('guide-back').onclick = () => visit(index-1);
  el('guide-play').onclick = () => setPlaying(true);
  skip.onclick = () => visit(target);
  pair.onclick = () => visit(index,!partner);
  return {
    start, end, travel,
    get active() { return !card.hidden; },
    get stopNumber() { return !card.hidden && target < 0 ? index + 1 : null; },
    get onPartner() { return partner; },
    selectMarker(x) {
      const bar = pins.getBoundingClientRect();
      const distances = stops.map(s => Math.abs(bar.left + s.u * bar.width - x));
      const nearest = Math.min(...distances);
      if (nearest > 9) return false;
      visit(distances.indexOf(nearest));
      return true;
    },
    advance(prevU) {
      if (target >= 0 && (state.ride.u >= stops[target].u || state.ride.u < prevU)) {
        visit(target);
        return true;
      }
      return false;
    }
  };
}
