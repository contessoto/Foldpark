import { createIcons, ArrowLeft, ArrowRight, ChevronDown, Dna, Focus, Gauge, LayoutGrid, Maximize,
  Minimize, Mountain, Mouse, Play, Share2, SlidersHorizontal, Spline, Volume2, VolumeX } from 'lucide';
import { CARTS } from './rideVehicles.js';
import { chromosomeModels, DEFAULT_NDB_MODEL } from './chromosomeLibrary.js';

const proteins = [
  ['1MBN', 'Myoglobin', 'Eight α-helices surround a heme group that binds oxygen in muscle. Ride the loops to trace each helix.'],
  ['1EMA', 'Green fluorescent protein', 'Eleven β-strands form a barrel around the part of the protein that glows green.'],
  ['1UBQ', 'Ubiquitin', 'This small protein helps mark other proteins for recycling. Follow the chain from a β-sheet into an α-helix.'],
  ['1CLL', 'Calmodulin', 'A long central helix connects two lobes. Each lobe can bind two calcium ions.'],
  ['1TIM', 'TIM barrel', 'Alternating β-strands and α-helices form the barrel of the enzyme triosephosphate isomerase.'],
  ['1HK0', 'Gamma D-crystallin', 'Two domains rich in β-sheets fit together in this protein from the lens of the human eye.'],
  ['1AOI', 'Nucleosome', 'In a nucleosome, a segment of DNA wraps around a core of eight histone proteins.']
].map(([id, name, description]) => ({id, name, description, detail: 'PDB · ' + id}));

const chromosomes = [
  DEFAULT_NDB_MODEL, 'chr-model', 'cheng-k562-chr19', 'cheng-imr90-chr14',
  'oliveira-gm12878-chr8', 'bintu-hct116-chr21-34-37mb-untreated'
].map(id => {
  const model = chromosomeModels[id];
  const segment = id.startsWith('bintu-');
  return {
    id, name: 'Chromosome ' + model.chromosome.replace(/^chr/, ''),
    detail: model.cellLine + (segment ? ' · 34–37 Mb' : ' · NDB'),
    description: segment ? 'Explore a short stretch of chromosome 21 from 34 to 37 Mb in untreated HCT116 cells. Bintu et al. (2018).'
      : 'Follow the folded path of chromatin in a 3D model from ' + model.study + '. Each bead represents a stretch of DNA.'
  };
});

const el = id => document.getElementById(id);
const pad = n => String(n).padStart(2, '0');
const labels = { HELIX: 'α-helix', SHEET: 'β-sheet', DNA: 'Nucleic acid', LOOP: 'Loop', LIFT: 'Return' };

export function createStation({ world, state, load, chooseLibrary, board, exit, setSpeed, settings, colors, showStatus }) {
  createIcons({icons: { ArrowLeft, ArrowRight, ChevronDown, Dna, Focus, Gauge, LayoutGrid, Maximize,
    Minimize, Mountain, Mouse, Play, Share2, SlidersHorizontal, Spline, Volume2, VolumeX },
    attrs: { 'aria-hidden': 'true', 'stroke-width': 1.85 }});
  const dialog = el('choices');
  const grid = el('choice-grid');
  const more = el('more-circuits');
  const types = document.querySelectorAll('[data-category]');
  const list = () => state.structure?.isChromosome ? chromosomes : proteins;
  const current = () => list().findIndex(item => item.id === state.sourceCode);
  function syncCart() {
    el('cart-name').textContent = world.cart.name;
    el('cart-photo').src = world.cart.thumbnail;
  }
  function syncTheme() {
    const theme = el('theme-select');
    el('scene-name').textContent = theme.selectedOptions[0].text;
    el('scene-photo').src = './scenery/thumbs/' + theme.value + '.webp';
  }
  function syncSpeed() {
    const input = el('dock-speed');
    input.value = state.speedMultiplier;
    input.style.setProperty('--fill', ((input.valueAsNumber-input.min) / (input.max-input.min) * 100) + '%');
    el('dock-speed-val').textContent = state.speedMultiplier.toFixed(2) + '×';
  }
  function sync() {
    if (!state.track) return;
    const { chain, sampleMeta } = state.track;
    const { sourceCode: id, structure, chainId, encodeRide } = state;
    const chrom = !!structure.isChromosome;
    const item = list()[current()];
    const model = chrom && chromosomeModels[id];
    for (const button of types) button.setAttribute('aria-pressed', String(chrom === (button.dataset.category === 'chromosome')));
    const count = chain.length.toLocaleString('en-US') + (chrom ? ' beads' : chain.isNucleic ? ' nucleotides' : ' residues');
    const heading = item?.name || (model ? 'Chromosome ' + model.chromosome.replace(/^chr/, '') :
      chrom ? 'Chromosome ' + chainId : id || structure.pdbId || 'Local structure');
    el('circuit-number').textContent = item ? 'Circuit ' + pad(current()+1) + ' / ' + pad(list().length) : 'Custom circuit';
    el('circuit-title').textContent = heading;
    el('circuit-title').classList.toggle('long-title', heading.length > 13);
    el('circuit-source').textContent = !id ? 'Local' : chrom ? (encodeRide ? 'ENCODE' : 'NDB') :
      /^[0-9][a-z0-9]{3}$/i.test(id) ? 'PDB ' + id : 'AlphaFold';
    el('circuit-details').textContent = (chrom ? model?.cellLine || id || 'Local model' : 'Chain ' + chainId) + '  ·  ' + count;
    el('circuit-description').textContent = item?.description || model?.description || structure.title || '';
    const legend = el('circuit-legend');
    legend.replaceChildren();
    if (world.colorMode === 'ss' && chrom) {
      for (const tag of el('chromatin-legend').children) legend.append(tag.cloneNode(true));
    } else if (world.colorMode === 'ss') {
      const sections = new Set(sampleMeta.map(p => p.ss));
      for (const [key, name] of Object.entries(labels)) {
        if (!sections.has(key)) continue;
        const tag = document.createElement('span');
        const dot = document.createElement('i');
        dot.style.backgroundColor = colors[key];
        tag.append(dot, name);
        legend.append(tag);
      }
    }
    el('board-ride').disabled = false;
  }

  function openPicker(carts) {
    const chrom = !!state.structure?.isChromosome;
    el('choices-heading').textContent = carts ? 'Choose a cart' : chrom ? 'Chromosome circuits' : 'Protein circuits';
    dialog.classList.toggle('carts', carts);
    dialog.classList.toggle('proteins', !carts && !chrom);
    grid.replaceChildren();
    for (const item of carts ? CARTS : list()) {
      const button = document.createElement('button');
      button.setAttribute('aria-pressed', String(item.id === (carts ? world.cart.id : state.sourceCode)));
      const image = document.createElement('img');
      image.alt = '';
      image.src = carts ? item.thumbnail : './circuits/' + item.id + '.webp';
      const name = document.createElement('strong');
      name.textContent = item.name;
      button.append(image, name);
      if (!carts) {
        const detail = document.createElement('span');
        detail.textContent = item.detail;
        button.append(detail);
      }
      button.addEventListener('click', () => {
        dialog.close();
        if (carts) {
          world.setCart(item.id);
          syncCart();
        } else load(item.id);
      });
      grid.append(button);
    }
    more.hidden = carts;
    more.firstChild.textContent = chrom ? 'Browse all NDB and ENCODE models' : 'Load a PDB, UniProt ID or local file';
    dialog.showModal();
    dialog.scrollTop = 0;
  }

  for (const button of types) button.addEventListener('click', () => {
    settings(false);
    chooseLibrary(button.dataset.category === 'chromosome');
  });
  function step(direction) {
    const next = current() < 0 ? (direction > 0 ? 0 : list().length - 1) :
      (current() + direction + list().length) % list().length;
    load(list()[next].id);
  }
  el('next-circuit').onclick = () => step(1);
  el('previous-circuit').onclick = () => step(-1);
  el('browse-circuits').onclick = () => openPicker(false);
  el('choose-cart').onclick = () => openPicker(true);
  dialog.querySelector('.scenery-heading button').onclick = () => dialog.close();
  dialog.onclick = e => {
    if (e.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) dialog.close();
  };
  more.onclick = () => {
    dialog.close();
    settings(true);
    el('control-panel').scrollTop = 0;
    el(state.structure?.isChromosome ? 'chrom-collection' : 'pdb-input').focus();
  };
  el('center-circuit').onclick = () => world.resetView();
  el('close-panel').onclick = () => settings(false);
  el('choose-scene').onclick = () => el('btn-scenery').click();
  el('theme-select').addEventListener('change', syncTheme);
  el('dock-speed').oninput = event => setSpeed(event.target.valueAsNumber);
  el('board-ride').onclick = board;
  el('exit-ride').onclick = exit;
  const full = el('btn-fullscreen');
  full.hidden = !document.fullscreenEnabled;
  full.onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch { showStatus('Full screen is unavailable in this browser.'); }
  };
  document.addEventListener('fullscreenchange', () => {
    full.title = document.fullscreenElement ? 'Exit full screen' : 'Full screen';
    full.setAttribute('aria-label', full.title);
  });
  // Font loading and changes in the length of a title can move the stage on mobile.
  new ResizeObserver(() => {
    if (world.boarding) world.frameParkOverview();
  }).observe(el('park-stage'));
  syncCart();
  syncTheme();
  return { sync, syncSpeed };
}
