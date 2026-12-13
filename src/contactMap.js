import { contactPartners, sourceCoordinates } from './contactMapMath.js';
import { genomicInterval } from './chromatinStyle.js';
import './contactMap.css';

export function createContactMap(collapsePanel) {
  const el = id => document.getElementById(id);
  const card = el('contact-map'), toggle = el('toggle-contact-map'), close = el('close-contact-map');
  const base = el('contact-base'), overlay = el('contact-overlay'), plot = el('contact-plot');
  const current = el('contact-current'), threshold = el('contact-threshold'), scale = el('contact-scale');
  const description = el('contact-description');
  let chain = null, coords = null, model = null, worker = null, index = -1;

  function positionAboveScrubber() {
    const top = el('top-hud').getBoundingClientRect().bottom;
    const bottom = el('bottom-scrubber').getBoundingClientRect().top;
    card.style.bottom = (window.innerHeight - bottom + 8) + 'px';
    card.style.maxHeight = Math.max(0, bottom - top - 16) + 'px';
  }
  const layout = new ResizeObserver(positionAboveScrubber);

  function drawCurrent() {
    if (!model) return;
    const ctx = overlay.getContext('2d'), size = overlay.width;
    ctx.clearRect(0, 0, size, size);
    if (index < 0 || index >= chain.length) {
      current.textContent = 'Scenic return · outside the structure';
      return;
    }
    const partners = contactPartners(coords, index, model.cutoff);
    const unit = size / chain.length, here = (index + 0.5) * unit;
    const dot = Math.max(6, Math.min(10, unit));
    ctx.fillStyle = '#fb71aa';
    for (const other of partners) {
      const there = (other + 0.5) * unit;
      ctx.fillRect(here - dot / 2, there - dot / 2, dot, dot);
      ctx.fillRect(there - dot / 2, here - dot / 2, dot, dot);
    }
    ctx.beginPath();
    ctx.arc(here, here, 6.5, 0, Math.PI * 2);
    ctx.fillStyle = '#ffda72';
    ctx.fill();
    ctx.strokeStyle = '#2f2717';
    ctx.lineWidth = 2;
    ctx.stroke();
    const res = chain.residues[index];
    const label = chain.isChromosome ? genomicInterval(res) : `${res.resName} ${res.resSeq}${res.iCode || ''}`;
    current.textContent = `${label} · ${partners.length} contact${partners.length === 1 ? '' : 's'}`;
  }

  function stopWork() {
    worker?.terminate();
    worker = coords = model = null;
    plot.hidden = true;
  }

  function refresh() {
    stopWork();
    if (!toggle.checked) return;
    current.textContent = chain ? 'Computing contacts…' : 'Waiting for a structure…';
    if (!chain) return;
    const beads = chain.isChromosome;
    const unit = beads ? 'bead' : chain.isNucleic ? 'nucleotide' : 'residue';
    el('contact-heading').textContent = beads ? 'Model contacts' : 'Geometric contacts';
    const guides = beads ? '' : [...new Set(chain.residues.map(r =>
      r.atomName === 'CA' ? 'Cα' : r.atomName === 'C4*' || r.atomName === "C4'" ? 'C4′' : r.atomName
    ))].join('/');
    threshold.textContent = beads ? '≤ 2× median bead step' : `${guides} ≤ 8 Å`;
    scale.textContent = '';
    description.textContent = beads
      ? 'Beads within twice the median distance between consecutive beads in this chain are in contact in this conformation. Hi-C measures experimental contact frequencies.'
      : 'Each cell marks a geometric contact between guide atoms in this chain.';
    coords = sourceCoordinates(chain);
    function fail(message) {
      stopWork();
      current.textContent = message;
    }
    try {
      const pending = new Worker(new URL('./contactMapWorker.js', import.meta.url), { type: 'module' });
      worker = pending;
      pending.onerror = () => { if (worker === pending) fail('Could not compute this map. Reopen it to retry.'); };
      pending.onmessage = ({ data }) => {
        if (worker !== pending) return;
        pending.terminate();
        worker = null;
        if (data.error) { fail(data.error); return; }
        model = data;
        const { bins, occupied } = model;
        const min = Math.floor(chain.length / bins), max = Math.ceil(chain.length / bins);
        const grouping = min === max ? String(max) : `${min}–${max}`;
        scale.textContent = `Chain ${chain.id} · ${grouping} ${unit}${max === 1 ? '' : 's'}/bin`;
        base.width = base.height = bins;
        const ctx = base.getContext('2d'), pixels = ctx.createImageData(bins, bins);
        for (let i = 0; i < occupied.length; i++) {
          const k = i * 4, contact = occupied[i];
          pixels.data[k] = contact ? 84 : 16;
          pixels.data[k + 1] = contact ? 177 : 29;
          pixels.data[k + 2] = contact ? 190 : 44;
          pixels.data[k + 3] = 255;
        }
        ctx.putImageData(pixels, 0, 0);
        const first = chain.residues[0].resSeq, last = chain.residues.at(-1).resSeq;
        base.setAttribute('aria-label', `${data.pairs} unique contacts. Both axes run from ${unit} ${first} to ${unit} ${last}, increasing to the right and down. A colored bin contains at least one contact.`);
        plot.hidden = false;
        drawCurrent();
      };
      pending.postMessage({ xyz: coords, chromosome: beads });
    } catch {
      fail('Could not start the contact calculation. Reopen the map to retry.');
    }
  }

  function setOpen(open, fromButton = false) {
    toggle.checked = open;
    card.hidden = !open;
    if (open) {
      if (window.matchMedia('(max-width: 680px)').matches) collapsePanel();
      layout.observe(el('top-hud'));
      layout.observe(el('bottom-scrubber'));
      window.addEventListener('resize', positionAboveScrubber);
      positionAboveScrubber();
      if (fromButton && el('control-panel').classList.contains('hidden')) close.focus();
    } else {
      layout.disconnect();
      window.removeEventListener('resize', positionAboveScrubber);
    }
    refresh();
  }

  toggle.addEventListener('change', () => setOpen(toggle.checked, true));
  close.addEventListener('click', () => {
    setOpen(false);
    (el('control-panel').classList.contains('hidden') ? el('btn-toggle-ui') : toggle).focus();
  });
  return {
    get enabled() { return toggle.checked; },
    setOpen,
    setChain(next) {
      if (chain === next) return;
      chain = next;
      index = -1;
      refresh();
    },
    setPosition(next) {
      if (index === next) return;
      index = next;
      if (model) drawCurrent();
    }
  };
}
