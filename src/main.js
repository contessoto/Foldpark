import { createRideDisplay } from './rideDisplay.js';
import { createStation } from './boarding.js';
import { createExplorer, positionOnRide } from './explorer.js';
import { structureKey } from './structureKey.js';
import { createGuidedRide } from './guidedRide.js';
import { nextRideCamera } from './rideCamera.js';
import { parseStructureText, getResidueFullName } from './pdbParser.js';
import { buildCoasterTrack, sampleTrackAtU, stepCoasterPhysics } from './coasterMath.js';
import { resolveLinkedQuality } from './qualityManager.js';
import { CoasterWorld } from './coasterScene.js';
import { parseChromosomeFile } from './chromosome.js';
import { loadEncodeRide } from './encodeLibrary.js';
import { createChromosomeBrowser } from './chromosomeBrowser.js';
import { chromosomeModels, DEFAULT_NDB_MODEL } from './chromosomeLibrary.js';
import { compartmentColor, genomicInterval } from './chromatinStyle.js';
import { CoasterAudio } from './coasterAudio.js';
import { createRideCapture } from './rideCapture.js';
import { openRideShare } from './rideShare.js';
import { createContactMap } from './contactMap.js';
import {
  generateChimeraXScript,
  generateVMDScript,
  generatePyMOLScript,
  triggerTextDownload
} from './exporters.js';

const PRESET_DESCRIPTIONS = {
  '1MBN': '1MBN • Sperm Whale Myoglobin (8 α-Helices + Heme Cofactor)',
  '1EMA': '1EMA • Green Fluorescent Protein GFP (β-Barrel + Chromophore)',
  '1UBQ': '1UBQ • Human Ubiquitin (Classic β-Grasp Fold)',
  '1CLL': '1CLL • Human Calmodulin (Central Helix + 4 Ca²⁺ Ions)',
  '1TIM': '1TIM • Triosephosphate Isomerase ((α/β)₈ TIM Barrel)',
  '1HK0': '1HK0 • Human γD-Crystallin (Double Greek-Key β-Sandwich)',
  '1AOI': '1AOI • Nucleosome Core Particle (DNA Superhelix + Histone Octamer)'
};

let latestLoad = 0;
const PRESET_IDS = new Set(Object.keys(PRESET_DESCRIPTIONS));

const viewportEl = document.getElementById('viewport');
const themeSelect = document.getElementById('theme-select');
const qualitySelect = document.getElementById('quality-select');
const speedSlider = document.getElementById('speed-slider');
const initialParams = new URLSearchParams(location.search);
// Start the requested bundled structure while WebGL initializes. Leave remote
// lookups, ENCODE and custom files on their existing on-demand paths.
function bundledPath(id) {
  if (Object.hasOwn(chromosomeModels, id)) return chromosomeModels[id].path || './chromosomes/' + id + '.ndb';
  return PRESET_IDS.has(id) ? './pdbs/' + id + '.pdb' : null;
}

function initialStructure(params) {
  if (params.has('encode')) return null;
  const id = params.has('chromosome') ? params.get('chromosome') || DEFAULT_NDB_MODEL
    : (params.get('pdb') || '1MBN').trim().toUpperCase();
  const path = bundledPath(id);
  if (!path) return null;
  const response = fetch(path);
  if (path.endsWith('.cndb')) {
    // The reader is only needed for HDF5. Its normal import handles failures.
    import('hdf5-indexed-reader/dist/hdf5-indexed-reader.esm.js').catch(() => {});
  }
  return { path, response };
}
let firstRequest = initialStructure(initialParams);
const linkedTheme = initialParams.get('theme');
if ([...themeSelect.options].some(option => option.value === linkedTheme)) {
  themeSelect.value = linkedTheme;
}
const touchFirst = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
const linkedQuality = resolveLinkedQuality(initialParams.get('quality'), {
  coarsePointer: touchFirst,
  mobile: navigator.userAgentData?.mobile
});
if (qualitySelect && [...qualitySelect.options].some(option => option.value === linkedQuality)) {
  qualitySelect.value = linkedQuality;
}
const world = new CoasterWorld(viewportEl, themeSelect.value, qualitySelect?.value || 'auto');
const audio = new CoasterAudio();
const compactRideScreen = window.matchMedia('(max-width: 1280px)');
const viewByLibrary = {
  protein: { smoothing: document.getElementById('smooth-slider').valueAsNumber / 100, sourceBeads: false },
  chromosome: { smoothing: 0.90, sourceBeads: false }
};

// App state
const appState = {
  sourceCode: '1MBN', // PDB/UniProt code for shareable URLs (null if local uploaded file)
  structure: null,
  encodeRide: null,
  chainId: 'A',
  track: null,
  isPlaying: false,
  rideView: 'cockpit',
  speedMultiplier: Number(speedSlider.defaultValue),
  helixLoopScale: 1.45,
  smoothing: viewByLibrary.protein.smoothing,
  physicsMode: 'physics', // 'physics' | 'constant'
  closeLoop: true,
  ride: {
    u: 0.0,
    speed: 17.5,
    gForce: 1.0,
    isOnLift: false
  }
};

// UI References
const ui = {
  proteinTitle: document.getElementById('hud-protein-title'),
  hudSpeed: document.getElementById('hud-speed'),
  hudGForce: document.getElementById('hud-gforce'),
  hudResidue: document.getElementById('hud-residue'),
  hudSSBadge: document.getElementById('hud-ss-badge'),
  chainStats: document.getElementById('chain-stats'),
  presetSelect: document.getElementById('preset-select'),
  pdbInput: document.getElementById('pdb-input'),
  btnFetchPdb: document.getElementById('btn-fetch-pdb'),
  fileUpload: document.getElementById('file-upload'),
  chainSelect: document.getElementById('chain-select'),
  statusMsg: document.getElementById('status-msg'),
  helixLoopSlider: document.getElementById('helix-loop-slider'),
  helixLoopVal: document.getElementById('helix-loop-val'),
  smoothSlider: document.getElementById('smooth-slider'),
  smoothVal: document.getElementById('smooth-val'),
  btnPhysicsMode: document.getElementById('btn-physics-mode'),
  btnCloseLoop: document.getElementById('btn-close-loop'),
  camBtns: Array.from(document.querySelectorAll('.cam-btn')),
  btnRideCamera: document.getElementById('btn-ride-camera'),
  btnWebXR: document.getElementById('btn-webxr'),
  btnResetLook: document.getElementById('btn-reset-look'),
  btnMotionLook: document.getElementById('btn-motion-look'),
  motionPanelSlot: document.getElementById('motion-panel-slot'),
  colorSelect: document.getElementById('color-select'),
  themeSelect,
  qualitySelect,
  chkAtoms: document.getElementById('chk-atoms'),
  chkChains: document.getElementById('chk-chains'),
  chkSupports: document.getElementById('chk-supports'),
  expChimeraX: document.getElementById('exp-chimerax'),
  expVMD: document.getElementById('exp-vmd'),
  expPyMOL: document.getElementById('exp-pymol'),
  btnShare: document.getElementById('btn-share'),
  btnAudio: document.getElementById('btn-audio'),
  btnToggleUI: document.getElementById('btn-toggle-ui'),
  btnChromosomePicker: document.getElementById('btn-chromosome-picker'),
  controlPanel: document.getElementById('control-panel'),
  btnPlay: document.getElementById('btn-play'),
  btnRestart: document.getElementById('btn-restart'),
  lblNter: document.getElementById('lbl-nter'),
  lblCter: document.getElementById('lbl-cter'),
  ssBarContainer: document.getElementById('ss-bar-container'),
  ssCanvas: document.getElementById('ss-strip-canvas'),
  playhead: document.getElementById('scrubber-playhead'),
  dropOverlay: document.getElementById('drop-overlay')
};

const contactMap = createContactMap(() => setPanelOpen(false));

function showStatus(msg, isError = false, autoHideMs = 4200) {
  clearTimeout(showStatus._timer);
  ui.statusMsg.textContent = msg;
  ui.statusMsg.classList.toggle('error', isError);
  ui.statusMsg.classList.remove('hidden');
  if (isError && appState.track) document.getElementById('board-ride').disabled = false;
  if (autoHideMs > 0) {
    showStatus._timer = setTimeout(() => {
      ui.statusMsg.classList.add('hidden');
    }, autoHideMs);
  }
}

function buildShareableURL() {
  const url = new URL(window.location.href);
  for (const key of ['pdb', 'chromosome', 'encode', 'trajectory', 'tour', 'partner', 'compare', 'challenge']) url.searchParams.delete(key);
  if (guide.stopNumber) {
    url.searchParams.set('tour', guide.stopNumber);
    if (guide.onPartner) url.searchParams.set('partner', '1');
  }
  if (appState.encodeRide) {
    url.searchParams.set('encode', appState.sourceCode);
    url.searchParams.set('trajectory', appState.encodeRide.trajectory.id);
  } else {
    url.searchParams.set(appState.structure.isChromosome ? 'chromosome' : 'pdb', appState.sourceCode);
  }
  url.searchParams.set('chain', appState.chainId);
  url.searchParams.set('speed', appState.speedMultiplier.toFixed(2));
  url.searchParams.set('loop', String(Math.round(appState.helixLoopScale * 100)));
  url.searchParams.set('smooth', String(Math.round(appState.smoothing * 100)));
  url.searchParams.set('cam', appState.rideView);
  url.searchParams.set('cart', world.cart.id);
  url.searchParams.delete('zoom');
  if (appState.rideView !== 'orbit' && world.targetRideZoom !== 1) {
    url.searchParams.set('zoom', world.targetRideZoom.toFixed(3));
  }
  url.searchParams.set('physics', appState.physicsMode);
  url.searchParams.set('closed', appState.closeLoop ? '1' : '0');
  url.searchParams.set('color', ui.colorSelect.value);
  url.searchParams.set('theme', ui.themeSelect.value);
  url.searchParams.set('atoms', ui.chkAtoms.checked ? '1' : '0');
  url.searchParams.set('chains', ui.chkChains.checked ? '1' : '0');
  url.searchParams.set('supports', ui.chkSupports.checked ? '1' : '0');
  if (contactMap.enabled) url.searchParams.set('contacts', '1');
  else url.searchParams.delete('contacts');
  return url.toString();
}

const chromosomeSelect = document.getElementById('chromosome-select');
const libraryButtons = [...document.querySelectorAll('[data-library]')];
const colorMap = { HELIX: '#ff3d8b', SHEET: '#ffb703', LOOP: '#22d3ee', DNA: '#a855f7', LIFT: '#475569' };

let encodeController;
const browser = createChromosomeBrowser(loadPreset, loadEncodeModel, () => {
  beginLoad();
  document.getElementById('board-ride').disabled = !appState.track;
  ui.statusMsg.classList.add('hidden');
});

function beginLoad() {
  comparison?.close();
  if (latestLoad > 0 && firstComparison) clearComparisonURL();
  encodeController?.abort();
  encodeController = null;
  browser.cancelPending();
  document.getElementById('board-ride').disabled = true;
  return ++latestLoad;
}

function showLibraryPicker(chrom) {
  document.getElementById('protein-library').hidden = chrom;
  document.getElementById('chromosome-library').hidden = !chrom;
  libraryButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.library === (chrom ? 'chromosome' : 'protein'))));
}

function syncStructureControls() {
  const chrom = Boolean(appState.structure.isChromosome);
  const model = appState.encodeRide?.model || (chrom && chromosomeModels[appState.sourceCode]);
  showLibraryPicker(chrom);
  ui.btnChromosomePicker.hidden = !chrom || !ui.controlPanel.classList.contains('hidden');
  const source = document.getElementById('model-source');
  source.hidden = !model;
  const note = document.getElementById('model-note');
  note.hidden = !model;
  note.textContent = appState.encodeRide ? 'Simulated chromosome. The ride follows the first available frame of this replica.' : model?.note || '';
  if (model) {
    source.href = model.source;
    source.textContent = model.credit || ('ENCODE · ' + model.id + ' ↗');
  }
  document.getElementById('file-label').textContent = chrom ? 'Open .ndb / .cndb' : 'Open .pdb / .cif';
  document.getElementById('beads-label').textContent = chrom ? 'Source chromatin beads' : 'Cα atoms';
  document.getElementById('smooth-label').textContent = chrom ? 'Chromosome track smoothing' : 'Track smoothing';
  document.getElementById('smooth-fine').textContent = chrom ? 'Follow individual beads' : 'More detail';
  document.getElementById('smooth-broad').textContent = chrom ? 'Broader curves' : 'Rounder turns';
  document.getElementById('chains-label').textContent = chrom ? 'Other segments' : 'Other chains';
  document.getElementById('location-label').textContent = chrom ? 'GENOMIC LOCATION' : 'CURRENT RESIDUE';
  document.getElementById('protein-legend').hidden = chrom;
  document.getElementById('chromatin-legend').hidden = !chrom;
  document.getElementById('protein-export').hidden = chrom;
  document.getElementById('visual-section-label').textContent = chrom ? 'Visuals' : 'Visuals & export';
  ui.helixLoopSlider.closest('.slider-group').hidden = chrom;
  const colorOptions = ui.colorSelect.options;
  for (const opt of colorOptions) {
    if (opt.value === 'ss') opt.textContent = chrom ? 'Chromatin compartments' : 'Secondary structure (α/β)';
    if (opt.value === 'rainbow') opt.textContent = chrom ? 'Rainbow (genomic order)' : 'Rainbow (N → C)';
    if (['bfactor', 'hydro'].includes(opt.value)) opt.disabled = opt.hidden = chrom;
  }
  if (ui.colorSelect.selectedOptions[0]?.disabled) ui.colorSelect.value = 'ss';
  world.colorMode = ui.colorSelect.value;
  setClosedCircuit(appState.closeLoop);
}

let linkedStop = Number(new URLSearchParams(location.search).get('tour'));

function acceptStructure(structure, sourceCode, title, preferredChain = null, encodeRide = null) {
  appState.structure = structure;
  appState.sourceCode = sourceCode;
  appState.encodeRide = encodeRide;
  const view = viewByLibrary[structure.isChromosome ? 'chromosome' : 'protein'];
  appState.smoothing = view.smoothing;
  ui.chkAtoms.checked = view.sourceBeads;
  world.showAtoms = view.sourceBeads;
  const percent = Math.round(100 * appState.smoothing);
  ui.smoothSlider.value = String(percent);
  ui.smoothVal.textContent = percent + '%';
  if (!structure.isChromosome) ui.presetSelect.value = sourceCode || '';
  else if (!encodeRide && sourceCode) browser.selectNDB(sourceCode);
  else if (!sourceCode) chromosomeSelect.selectedIndex = -1;
  ui.proteinTitle.textContent = title;
  ui.proteinTitle.title = title;
  syncStructureControls();
  populateChainDropdown(structure, preferredChain);
  rebuildCoaster(true);
  // A shared tour stop opens paused. Ordinary ride links always start at the station.
  if (Number.isInteger(linkedStop) && linkedStop > 0 && linkedStop <= 5 && sourceCode && world.boarding) {
    const params = new URLSearchParams(location.search);
    boardRide({ guided: true, stop: linkedStop, partner: params.get('partner') === '1' });
    if (params.has('cam')) setCameraMode(stationCamera);
  }
  // Shared positions only belong to the originally requested model and chain.
  if (latestLoad === 1 && firstComparison && sourceCode && world.boarding) {
    if (!preferredChain || preferredChain === appState.chainId) {
      openComparison(firstComparison);
    } else {
      clearComparisonURL();
      queueMicrotask(() => showStatus('The linked chain is unavailable. Choose a chain to compare.', false, 6500));
    }
  }
  linkedStop = null;
}

function refreshChromatinLegend(chain) {
  const legend = document.getElementById('chromatin-legend');
  const types = [...new Set(chain.residues.map(bead => bead.compartment || 'NA'))].sort();
  legend.replaceChildren();
  for (const type of types) {
    const label = document.createElement('span');
    const dot = document.createElement('i');
    dot.style.backgroundColor = compartmentColor(type);
    label.append(dot, type === 'NA' ? 'Unassigned' : type);
    legend.appendChild(label);
  }
  if (appState.closeLoop) {
    const extra = document.createElement('span');
    const dot = document.createElement('i');
    dot.className = 'dot-lift';
    extra.append(dot, 'Return');
    legend.appendChild(extra);
  }
}

function populateChainDropdown(structure, preferredChainId = null) {
  ui.chainSelect.replaceChildren();
  for (const ch of structure.chains) {
    const opt = document.createElement('option');
    opt.value = ch.id;
    opt.textContent = ch.isChromosome ? `${ch.id} (${ch.length} beads)` : ch.isNucleic
      ? `Chain ${ch.id} (${ch.length} nt • DNA/RNA)`
      : `Chain ${ch.id} (${ch.length} aa • ${ch.helixPct}% α, ${ch.sheetPct}% β)`;
    ui.chainSelect.appendChild(opt);
  }

  let target = structure.chains.find(c => c.id === preferredChainId);
  if (!target) {
    target = structure.chains[0];
  }
  appState.chainId = target.id;
  ui.chainSelect.value = target.id;
}

function rebuildCoaster(resetPosition = false) {
  if (!appState.structure) return;

  const prevU = appState.ride.u;
  // A new smoothing radius changes distances along the rail. Keep the rider at the
  // same genomic locus while reshaping an already loaded chromosome.
  const previousTrack = appState.track;
  const anchor = !resetPosition && previousTrack?.chain.isChromosome && previousTrack.smoothing !== appState.smoothing
    ? sampleTrackAtU(previousTrack, prevU) : null;

  appState.track = buildCoasterTrack(appState.structure, appState.chainId, {
    smoothing: appState.smoothing,
    helixLoopScale: appState.helixLoopScale,
    closeLoop: appState.closeLoop,
    bankingStrength: 1.15
  });

  world.rebuildSceneForTrack(appState.structure, appState.track);
  if (guide.active) guide.end();
  explorer.setTrack(appState.track);

  const ch = appState.track.chain;
  if (ridePair?.chain === ch) ridePair.update(appState.track);
  else clearRidePair();
  contactMap.setChain(ch);
  ui.chainStats.textContent = `${ch.length} ${ch.isChromosome ? 'beads' : ch.isNucleic ? 'nt' : 'aa'} • ${Math.round(appState.track.totalLength)} m`;

  const firstRes = ch.residues[0];
  const lastRes = ch.residues[ch.residues.length - 1];
  if (!ch.isChromosome) {
    const legend = document.getElementById('protein-legend');
    legend.replaceChildren();
    for (const item of structureKey(appState.track, colorMap).items) {
      const span = document.createElement('span');
      const dot = document.createElement('i');
      dot.style.backgroundColor = item.color;
      span.append(dot, item.name);
      legend.append(span);
    }
    document.getElementById('beads-label').textContent = ch.isNucleic ? 'Backbone atoms' : 'Cα atoms';
  }
  if (ch.isChromosome) {
    ui.lblNter.textContent = firstRes.startBp == null ? `Bead ${firstRes.resSeq}` : `${firstRes.startBp.toLocaleString('en-US')} bp`;
    ui.lblCter.textContent = lastRes.endBp == null ? `Bead ${lastRes.resSeq}` : `${lastRes.endBp.toLocaleString('en-US')} bp`;
    refreshChromatinLegend(ch);
  } else {
    ui.lblNter.textContent = `${ch.isNucleic ? "5′" : 'N-ter'}: ${firstRes.resName} ${firstRes.resSeq}`;
    ui.lblCter.textContent = `${ch.isNucleic ? "3′" : 'C-ter'}: ${lastRes.resName} ${lastRes.resSeq}`;
  }

  drawSecondaryStructureStrip(appState.track);
  station.sync();
  const source = document.getElementById('circuit-source').textContent;
  const title = document.getElementById('circuit-title').textContent;
  ui.proteinTitle.parentElement.dataset.circuit = title;
  ui.proteinTitle.textContent = ch.isChromosome
    ? title + ' · ' + (chromosomeModels[appState.sourceCode]?.cellLine || source)
    : title + ' · ' + source + ' · Chain ' + ch.id;
  if (world.boarding && !resetPosition) world.frameParkOverview();

  if (resetPosition) {
    appState.ride.u = 0.0;
    resetCartSpeed();
    world.resetCockpitLook();
    world.frameParkOverview();
  } else {
    appState.ride.u = prevU;
    if (anchor?.meta.isLift) {
      const oldStart = previousTrack.nativeEndU;
      const newStart = appState.track.nativeEndU;
      if (oldStart < 1 && newStart < 1) {
        const returnFraction = Math.max(0, (prevU - oldStart) / (1 - oldStart));
        appState.ride.u = newStart + returnFraction * (1 - newStart);
      }
    } else if (anchor) {
      const samples = appState.track.sampleMeta;
      const i = samples.findIndex(sample => sample.resFloat >= anchor.resFloat);
      if (i === 0) appState.ride.u = 0;
      else if (i > 0) {
        const a = samples[i - 1], b = samples[i];
        const fraction = (anchor.resFloat - a.resFloat) / (b.resFloat - a.resFloat);
        appState.ride.u = a.u + fraction * (b.u - a.u);
      }
    }
  }

  const sample = world.updateCartAndCamera(appState.ride.u);
  updateTelemetryHUD(sample);
}

function drawSecondaryStructureStrip(track) {
  const canvas = ui.ssCanvas;
  const rect = ui.ssBarContainer.getBoundingClientRect();
  const width = Math.max(300, Math.floor(rect.width || 600));
  canvas.width = width;
  canvas.height = 18;
  const ctx = canvas.getContext('2d');

  const { M, sampleMeta } = track;
  for (let x = 0; x < width; x++) {
    const idx = Math.min(M - 1, Math.floor((x / width) * M));
    const ss = sampleMeta[idx].ss || 'LOOP';
    ctx.fillStyle = ss === 'CHROMATIN' ? compartmentColor(sampleMeta[idx].residue.compartment) : (colorMap[ss] || colorMap.LOOP);
    ctx.fillRect(x, 0, 1, 18);
  }
}

async function loadPreset(id, preferredChain = null) {
  const request = beginLoad();
  const chrom = Object.hasOwn(chromosomeModels, id);
  if (!chrom && !PRESET_IDS.has(id)) {
    showStatus('This model is not in the Foldpark library.', true, 6000);
    return;
  }
  showStatus(`Loading ${chrom ? chromosomeModels[id].title : id}…`, false, 0);
  try {
    const path = bundledPath(id);
    const requestForPath = firstRequest?.path === path ? firstRequest.response : fetch(path);
    firstRequest = null;
    const response = await requestForPath;
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const parsed = chrom ? await parseChromosomeFile(new File([await response.blob()], path.split('/').pop()))
      : parseStructureText(await response.text(), path);
    if (request !== latestLoad) return;
    acceptStructure(parsed, id, chrom ? chromosomeModels[id].description : PRESET_DESCRIPTIONS[id], preferredChain);
    ui.statusMsg.classList.add('hidden');
  } catch (err) {
    if (request === latestLoad) showStatus(`Could not load ${id}: ${err.message}`, true, 6500);
  }
}

async function loadEncodeModel(id, trajectoryId, preferredChain = null) {
  const request = beginLoad();
  encodeController = new AbortController();
  const signal = encodeController.signal;
  showStatus('Loading the selected ENCODE conformation…', false, 0);
  try {
    const choice = await browser.prepareEncode(id, trajectoryId);
    if (!choice || request !== latestLoad) return;
    const structure = await loadEncodeRide(id, choice.trajectory.id, { signal });
    if (request !== latestLoad) return;
    acceptStructure(structure, id, structure.title, preferredChain, choice);
    ui.statusMsg.classList.add('hidden');
  } catch (err) {
    if (request === latestLoad) showStatus('Could not load this ENCODE ride. ' + err.message, true, 8000);
  }
}

async function fetchRemoteStructure(rawCode, preferredChain = null) {
  const code = rawCode.trim().toUpperCase();
  if (!code) return;

  if (PRESET_IDS.has(code)) {
    await loadPreset(code, preferredChain);
    return;
  }

  const request = beginLoad();
  ui.btnFetchPdb.disabled = true;
  showStatus(`Fetching "${code}" from RCSB PDB / AlphaFold DB...`, false, 0);

  try {
    let text = null;
    let filename = `${code}.pdb`;

    if (/^[0-9][A-Z0-9]{3}$/.test(code)) {
      const pdbResp = await fetch(`https://files.rcsb.org/download/${code}.pdb`);
      if (pdbResp.ok) {
        text = await pdbResp.text();
        filename = `${code}.pdb`;
      } else {
        const cifResp = await fetch(`https://files.rcsb.org/download/${code}.cif`);
        if (!cifResp.ok) throw new Error(`PDB ID ${code} not found on RCSB.`);
        text = await cifResp.text();
        filename = `${code}.cif`;
      }
    } else {
      const uniprot = code.replace(/^AF-/, '').replace(/-F1.*$/, '');
      let pdbUrl = `https://alphafold.ebi.ac.uk/files/AF-${uniprot}-F1-model_v4.pdb`;
      try {
        const apiResp = await fetch(`https://alphafold.ebi.ac.uk/api/prediction/${uniprot}`);
        if (apiResp.ok) {
          const entries = await apiResp.json();
          if (Array.isArray(entries) && entries[0]?.pdbUrl) {
            pdbUrl = entries[0].pdbUrl;
          }
        }
      } catch (_) {
        // Fallback to direct v4 URL
      }
      const afResp = await fetch(pdbUrl);
      if (!afResp.ok) throw new Error(`ID "${code}" not found on RCSB PDB or AlphaFold DB.`);
      text = await afResp.text();
      filename = `AF-${uniprot}.pdb`;
    }

    if (request !== latestLoad) return;
    const parsed = parseStructureText(text, filename);
    const displayID = filename.startsWith('AF-') ? filename.slice(0, -4) : parsed.pdbId;
    acceptStructure(parsed, code, `${displayID} • ${parsed.title}`, preferredChain);
    showStatus(`Structure ${displayID} loaded!`, false, 3500);
  } catch (err) {
    if (request === latestLoad) showStatus(err.message, true, 6500);
  } finally {
    ui.btnFetchPdb.disabled = false;
  }
}

async function handleLocalFile(file) {
  if (!file) return;
  const request = beginLoad();
  showStatus(`Reading ${file.name}…`, false, 0);
  try {
    const chrom = /\.(cndb|ndb)$/i.test(file.name);
    const parsed = chrom ? await parseChromosomeFile(file) : parseStructureText(await file.text(), file.name);
    if (request !== latestLoad) return;
    acceptStructure(parsed, null, `${file.name} • ${parsed.title}`);
    showStatus(chrom ? 'First chromosome conformation loaded.' : 'Structure loaded.', false, 3200);
  } catch (err) {
    if (request === latestLoad) showStatus(`Could not open ${file.name}: ${err.message}`, true, 8000);
  } finally {
    ui.fileUpload.value = '';
  }
}

function updateTelemetryHUD(sample) {
  if (!sample) return;
  contactMap.setPosition(sample.meta.isLift ? -1 : sample.meta.resIdx);
  const kmh = Math.round(appState.ride.speed * 3.6);
  ui.hudSpeed.textContent = `${kmh} km/h`;
  ui.hudGForce.textContent = `${appState.ride.gForce.toFixed(1)} G`;

  const meta = sample.meta;
  ui.hudSSBadge.style.color = '';
  const nucleic = appState.track.chain.isNucleic;
  const context = meta.isLift ? 'SCENIC TRACK' : appState.structure.isChromosome ? 'GENOMIC LOCATION'
    : nucleic ? 'CURRENT NUCLEOTIDE' : 'CURRENT RESIDUE';
  const locationLabel = document.getElementById('location-label');
  if (locationLabel.textContent !== context) locationLabel.textContent = context;
  if (meta.isLift) {
    ui.hudResidue.textContent = appState.structure.isChromosome ? 'Back to start' : nucleic ? '3′ → 5′' : 'C → N';
    ui.hudSSBadge.textContent = 'RETURN';
    ui.hudSSBadge.className = 'ss-badge ss-lift';
  } else if (appState.structure.isChromosome) {
    const bead = meta.residue;
    ui.hudResidue.textContent = genomicInterval(bead);
    ui.hudSSBadge.textContent = bead.compartment && bead.compartment !== 'NA' ? bead.compartment : 'Unassigned';
    ui.hudSSBadge.className = 'ss-badge ss-chromatin';
    ui.hudSSBadge.style.color = compartmentColor(bead.compartment);
  } else {
    const r = meta.residue;
    ui.hudResidue.textContent = nucleic ? `${r.resName} ${r.resSeq}` : `${r.resName} ${r.resSeq} • ${getResidueFullName(r.resName)}`;
    if (meta.ss === 'HELIX') {
      ui.hudSSBadge.textContent = r.helixLabel ? 'Helix ' + r.helixLabel : 'α-helix';
      ui.hudSSBadge.className = 'ss-badge ss-helix';
    } else if (meta.ss === 'SHEET') {
      ui.hudSSBadge.textContent = 'β-SHEET';
      ui.hudSSBadge.className = 'ss-badge ss-sheet';
    } else if (meta.ss === 'DNA') {
      ui.hudSSBadge.textContent = 'NUCLEIC ACID';
      ui.hudSSBadge.className = 'ss-badge ss-dna';
    } else {
      ui.hudSSBadge.textContent = 'LOOP / TURN';
      ui.hudSSBadge.className = 'ss-badge ss-loop';
    }
  }

  ui.playhead.style.left = `${(sample.u * 100).toFixed(2)}%`;
}

// Wire UI Events
ui.presetSelect.addEventListener('change', (e) => loadPreset(e.target.value));
function chooseLibrary(chrom) {
  showLibraryPicker(chrom);
  if (Boolean(appState.structure?.isChromosome) === chrom && appState.structure) {
    beginLoad();
    station.sync();
    ui.statusMsg.classList.add('hidden');
    return;
  }
  loadPreset(chrom ? (chromosomeSelect.value || DEFAULT_NDB_MODEL) : (ui.presetSelect.value || '1MBN'));
}
libraryButtons.forEach(button => button.addEventListener('click', () => chooseLibrary(button.dataset.library === 'chromosome')));

ui.btnChromosomePicker.addEventListener('click', () => {
  setPanelOpen(true, true);
  if (document.getElementById('chromosome-library').hidden) chooseLibrary(true);
  const picker = document.getElementById('encode-picker').hidden ? chromosomeSelect : document.getElementById('encode-chr');
  picker.focus({ preventScroll: true });
  picker.scrollIntoView({ block: 'nearest' });
});

ui.btnFetchPdb.addEventListener('click', () => fetchRemoteStructure(ui.pdbInput.value));
ui.pdbInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') fetchRemoteStructure(ui.pdbInput.value);
});

ui.fileUpload.addEventListener('change', (e) => {
  if (e.target.files?.[0]) handleLocalFile(e.target.files[0]);
});

ui.chainSelect.addEventListener('change', (e) => {
  appState.chainId = e.target.value;
  rebuildCoaster(true);
});

// The settings slider defines the range for all three views of the same speed.
const rideSpeed = document.getElementById('ride-speed');
const speedToggle = document.getElementById('speed-toggle');
const speedInputs = [speedSlider, document.getElementById('dock-speed'), rideSpeed];
const speedOutputs = document.querySelectorAll('[data-speed-output]');
for (const input of speedInputs) {
  input.min = speedSlider.min;
  input.max = speedSlider.max;
  input.step = speedSlider.step;
  input.addEventListener('input', () => setRideSpeed(input.valueAsNumber));
}

function setRideSpeed(multiplier) {
  appState.speedMultiplier = multiplier;
  const label = multiplier.toFixed(2) + '×';
  const fill = 100 * (multiplier - speedSlider.min) / (speedSlider.max - speedSlider.min);
  for (const input of speedInputs) {
    input.value = String(multiplier);
    input.style.setProperty('--fill', fill + '%');
    input.setAttribute('aria-valuetext', label);
  }
  for (const output of speedOutputs) output.textContent = label;
  speedToggle.setAttribute('aria-label', 'Ride speed ' + label);
}

function resetCartSpeed() {
  appState.ride.speed = 16 * appState.speedMultiplier;
  appState.ride.appliedMultiplier = appState.speedMultiplier;
}

// On narrow screens, borrow the timeline's space while adjusting the speed.
function showSpeedControl(open) {
  speedToggle.setAttribute('aria-expanded', String(open));
  speedToggle.title = open ? 'Return to timeline' : 'Adjust ride speed';
  if (open) rideSpeed.focus({ preventScroll: true });
}
speedToggle.addEventListener('click', () => showSpeedControl(speedToggle.getAttribute('aria-expanded') !== 'true'));
document.addEventListener('pointerdown', event => {
  if (speedToggle.getAttribute('aria-expanded') === 'true' && !event.target.closest('#speed-toggle, #ride-speed-control')) {
    showSpeedControl(false);
  }
});
window.matchMedia('(max-width: 789px)').addEventListener('change', () => showSpeedControl(false));

// Update the readout while dragging. Rebuild the meshes when the thumb settles
// or on release so long chromosome tracks keep rendering during the gesture.
let shapeTimer;
function applyTrackShape() {
  clearTimeout(shapeTimer);
  if (appState.track && (appState.track.smoothing !== appState.smoothing ||
      appState.track.helixLoopScale !== appState.helixLoopScale)) rebuildCoaster(false);
}
for (const [control, readout, key] of [
  [ui.helixLoopSlider, ui.helixLoopVal, 'helixLoopScale'],
  [ui.smoothSlider, ui.smoothVal, 'smoothing']
]) {
  const readShape = () => {
    readout.textContent = `${control.value}%`;
    appState[key] = control.valueAsNumber / 100;
    if (key === 'smoothing') {
      viewByLibrary[appState.structure?.isChromosome ? 'chromosome' : 'protein'].smoothing = appState.smoothing;
    }
  };
  control.addEventListener('input', () => {
    readShape();
    clearTimeout(shapeTimer);
    shapeTimer = setTimeout(applyTrackShape, 140);
  });
  control.addEventListener('change', () => {
    readShape();
    applyTrackShape();
  });
}

function setPhysicsMode(mode) {
  appState.physicsMode = mode;
  const isGrav = mode === 'physics';
  ui.btnPhysicsMode.classList.toggle('active', isGrav);
  ui.btnPhysicsMode.textContent = isGrav ? 'Gravity' : 'Constant speed';
}

ui.btnPhysicsMode.addEventListener('click', () => {
  setPhysicsMode(appState.physicsMode === 'physics' ? 'constant' : 'physics');
});

function setClosedCircuit(closed) {
  appState.closeLoop = closed;
  ui.btnCloseLoop.classList.toggle('active', closed);
  ui.btnCloseLoop.textContent = closed ? 'Closed circuit' : (appState.structure?.isChromosome ? 'Start → end' : 'N → C only');
}

ui.btnCloseLoop.addEventListener('click', () => {
  setClosedCircuit(!appState.closeLoop);
  rebuildCoaster(false);
});

const cameraNames = { cockpit: 'First person', chase: 'Third person', orbit: 'Global view', stereo: 'Stereo VR' };
const cameraNotice = document.getElementById('camera-notice');
let noticeTimeout, stationCamera = appState.rideView;

function showRideNotice(text) {
  clearTimeout(noticeTimeout);
  cameraNotice.textContent = text;
  cameraNotice.style.top = document.getElementById('top-hud').getBoundingClientRect().bottom + 12 + 'px';
  cameraNotice.classList.add('visible');
  noticeTimeout = setTimeout(() => cameraNotice.classList.remove('visible'), 1300);
}

function setCameraMode(mode, { fromControl = false } = {}) {
  appState.rideView = mode;
  if (fromControl || world.boarding) stationCamera = mode;
  const name = cameraNames[mode];
  document.getElementById('active-view').textContent = name;
  const hint = name + ' · Switch to ' + cameraNames[nextRideCamera(mode)] + ' (C)';
  ui.btnRideCamera.dataset.view = mode;
  ui.btnRideCamera.setAttribute('aria-label', 'Switch camera. ' + hint);
  ui.btnRideCamera.title = hint;
  ui.camBtns.forEach(b => b.classList.toggle('active', b.dataset.cam === mode));
  if (world.boarding) return;
  world.setCameraMode(mode);
  if (fromControl) showRideNotice(name);
  if (mode === 'orbit') {
    world.frameParkOverview();
  } else if (mode === 'cockpit' && fromControl && compactRideScreen.matches && !ui.controlPanel.classList.contains('hidden')) {
    setPanelOpen(false);
    (world.boarding ? document.getElementById('browse-circuits') : ui.btnToggleUI).focus({ preventScroll: true });
  }
}

ui.btnRideCamera.addEventListener('click', () => {
  setCameraMode(nextRideCamera(appState.rideView), { fromControl: true });
});

ui.camBtns.forEach(btn => {
  btn.addEventListener('click', () => setCameraMode(btn.dataset.cam, { fromControl: true }));
});

ui.btnResetLook.addEventListener('click', () => world.resetView());

const motionLook = world.motionLook;
ui.btnMotionLook.hidden = !(touchFirst || navigator.maxTouchPoints > 0);
const motionMessages = {
  waiting: 'Hold your phone comfortably. Waiting for motion data…',
  active: 'Move your phone or drag to look around. Use Reset View to face forward.',
  denied: 'Motion permission was denied. You can still drag to look around.',
  unavailable: 'No motion data is available. Drag to look around, or try Motion look again.',
};
motionLook.onChange = state => {
  ui.btnMotionLook.setAttribute('aria-pressed', String(motionLook.enabled));
  ui.btnMotionLook.title = motionLook.enabled ? 'Turn off motion look' : 'Look around by moving your phone';
  if (motionMessages[state]) showStatus(motionMessages[state]);
};
ui.btnMotionLook.addEventListener('click', () => {
  if (motionLook.enabled) {
    motionLook.stop();
    showStatus('Motion look off. Drag to look around.');
  } else if (world.cameraMode === 'orbit') {
    showStatus('Choose Cart, Chase or Stereo to use motion look. Drag to rotate the park view.');
  } else if (!motionLook.supported) {
    showStatus('Motion sensors are unavailable in this browser. Drag to look around.');
  } else {
    motionLook.start();
  }
});

ui.btnShare.addEventListener('click', () => {
  if (!appState.structure) {
    showStatus('Load a structure before sharing your ride.');
    return;
  }
  if (!appState.sourceCode) {
    showStatus('This ride uses a local file. Send the file to your colleagues so they can open it in Foldpark.', false, 8000);
    return;
  }
  const shareUrl = buildShareableURL();
  window.history.replaceState(null, '', shareUrl);
  openRideShare(shareUrl, ui.proteinTitle.textContent, appState.sourceCode, appState.encodeRide?.trajectory.id || appState.chainId);
});

// WebXR Immersive VR Launch (with automatic fallback to Split-Screen Stereo VR if no headset detected)
ui.btnWebXR.addEventListener('click', async () => {
  if (navigator.xr) {
    try {
      const supported = await navigator.xr.isSessionSupported('immersive-vr');
      if (supported) {
        await world.toggleVRSession();
        return;
      }
    } catch (_) {
      // Fallback to stereo mode
    }
  }
  setCameraMode('stereo');
  if (world.boarding) boardRide();
  showStatus('Immersive VR is unavailable. Switched to split-screen stereo.', false, 5000);
});

ui.colorSelect.addEventListener('change', (e) => {
  world.colorMode = e.target.value;
  rebuildCoaster(false);
});

const sceneryDialog = document.getElementById('scenery-picker');
const sceneryOptions = document.getElementById('scenery-options');
for (const option of ui.themeSelect.options) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'scenery-card';
  button.dataset.theme = option.value;
  const preview = new Image();
  preview.alt = '';
  preview.loading = 'lazy';
  preview.width = 300;
  preview.height = 156;
  preview.src = `./scenery/thumbs/${option.value}.webp`;
  const label = document.createElement('span');
  label.textContent = option.textContent;
  button.append(preview, label);
  button.addEventListener('click', () => {
    ui.themeSelect.value = option.value;
    ui.themeSelect.dispatchEvent(new Event('change'));
    sceneryDialog.close();
  });
  sceneryOptions.appendChild(button);
}

function syncSceneryPicker() {
  for (const button of sceneryOptions.children) {
    button.setAttribute('aria-pressed', String(button.dataset.theme === ui.themeSelect.value));
  }
}
syncSceneryPicker();
ui.themeSelect.addEventListener('change', () => {
  world.setTheme(ui.themeSelect.value);
  syncSceneryPicker();
});
function syncAutoQualityLabel(state = world.quality.getState()) {
  if (!ui.qualitySelect) return;
  const autoOpt = ui.qualitySelect.querySelector('option[value="auto"]');
  if (autoOpt) {
    autoOpt.textContent = state.mode === 'auto'
      ? `Auto (${state.preset.label})`
      : 'Auto (Adaptive)';
  }
}
syncAutoQualityLabel();
world.onQualityChange = syncAutoQualityLabel;
ui.qualitySelect?.addEventListener('change', () => {
  const next = world.setQualityMode(ui.qualitySelect.value);
  syncAutoQualityLabel(next);
});
document.getElementById('btn-scenery').addEventListener('click', () => {
  sceneryDialog.showModal();
  sceneryOptions.querySelector('[aria-pressed="true"]').focus();
});
document.getElementById('btn-close-scenery').addEventListener('click', () => sceneryDialog.close());
sceneryDialog.addEventListener('click', event => {
  if (event.target !== sceneryDialog) return;
  const box = sceneryDialog.getBoundingClientRect();
  if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) {
    sceneryDialog.close();
  }
});

ui.chkAtoms.addEventListener('change', (e) => {
  const library = appState.structure?.isChromosome ? 'chromosome' : 'protein';
  viewByLibrary[library].sourceBeads = e.target.checked;
  world.showAtoms = e.target.checked;
  world.applyVisibilityFlags();
});
ui.chkChains.addEventListener('change', (e) => {
  world.showOtherChains = e.target.checked;
  world.applyVisibilityFlags();
});
ui.chkSupports.addEventListener('change', (e) => {
  world.showSupports = e.target.checked;
  world.applyVisibilityFlags();
});

// Molecular Software Exporters (ChimeraX / VMD / PyMOL)
ui.expChimeraX.addEventListener('click', () => {
  if (!appState.structure || !appState.track) return;
  const code = generateChimeraXScript(appState.structure, appState.track, appState.speedMultiplier);
  const fname = `coaster_${appState.structure.pdbId}_${appState.chainId}_chimerax.py`;
  triggerTextDownload(fname, code);
  showStatus(`Downloaded ChimeraX script (${fname})! Open it directly in ChimeraX.`, false, 4500);
});

ui.expVMD.addEventListener('click', () => {
  if (!appState.structure || !appState.track) return;
  const code = generateVMDScript(appState.structure, appState.track, appState.speedMultiplier);
  const fname = `coaster_${appState.structure.pdbId}_${appState.chainId}_vmd.tcl`;
  triggerTextDownload(fname, code);
  showStatus(`Downloaded VMD script (${fname})! Run with: vmd -e ${fname}`, false, 4500);
});

ui.expPyMOL.addEventListener('click', () => {
  if (!appState.structure || !appState.track) return;
  const code = generatePyMOLScript(appState.structure, appState.track, appState.speedMultiplier);
  const fname = `coaster_${appState.structure.pdbId}_${appState.chainId}_pymol.pml`;
  triggerTextDownload(fname, code);
  showStatus(`Downloaded PyMOL script (${fname})! Open in PyMOL and press Play.`, false, 4500);
});

// Audio & UI Panel Toggles
ui.btnAudio.addEventListener('click', () => {
  const on = audio.toggle();
  ui.btnAudio.classList.toggle('active', on);
  ui.btnAudio.setAttribute('aria-pressed', String(on));
  ui.btnAudio.title = on ? 'Turn sound off' : 'Turn sound on';
});

const display = createRideDisplay(appState);

function setPanelOpen(open, showLibrary = false) {
  // At the station, only the structure library can open this drawer.
  if (open && world.boarding && !showLibrary) return;
  document.body.classList.toggle('panel-open', open);
  if (open) {
    document.getElementById('panel-title').textContent = world.boarding ? 'Structure library' : 'Ride settings';
  }
  ui.controlPanel.classList.toggle('hidden', !open);
  ui.btnToggleUI.setAttribute('aria-expanded', String(open));
  display.panelChanged(open, showLibrary);
  ui.btnChromosomePicker.hidden = open || !appState.structure?.isChromosome;
  if (!ui.btnMotionLook.hidden) {
    const parent = open ? ui.motionPanelSlot : document.getElementById('top-hud');
    parent.append(ui.btnMotionLook);
  }
}

function togglePanel() {
  setPanelOpen(ui.controlPanel.classList.contains('hidden'));
}

ui.btnToggleUI.setAttribute('aria-controls', ui.controlPanel.id);
ui.btnToggleUI.addEventListener('click', togglePanel);
world.renderer.domElement.addEventListener('pointerdown', (event) => {
  if (event.isPrimary && event.button === 0 && !ui.controlPanel.classList.contains('hidden')) {
    setPanelOpen(false);
  }
});

function rewindRide() {
  if (guide.active) guide.end();
  seek(0);
}

function seek(u) {
  appState.ride.u = u;
  if (appState.track) updateTelemetryHUD(world.updateCartAndCamera(u));
}

function boardRide({ guided = false, start = 0, stop = 1, partner = false } = {}) {
  if (!appState.track || !world.boarding || document.getElementById('board-ride').disabled) return;
  setPanelOpen(false);
  explorer.leave();
  document.body.classList.remove('boarding');
  world.setBoarding(false);
  setCameraMode(appState.rideView);
  drawSecondaryStructureStrip(appState.track);
  resetCartSpeed();
  world.resetCockpitLook();
  if (guided) guide.start(stop, partner);
  else {
    seek(start);
    world.beginApproach();
    setPlaying(true);
    if (!world.quality.reducedMotion && !world.renderer.xr.isPresenting && appState.rideView !== 'stereo') {
      viewportEl.animate([{opacity:.32}, {opacity:1}], {duration:380, easing:'ease-out'});
    }
  }
}

function exitRide() {
  if (world.boarding || world.renderer.xr.isPresenting) return;
  clearRidePair();
  cameraNotice.classList.remove('visible');
  if (guide.active) guide.end();
  showSpeedControl(false);
  if (appState.isPlaying) togglePlay();
  audio.update(0, 0, false, false);
  setPanelOpen(false);
  document.body.classList.add('boarding');
  world.setBoarding(true);
  setCameraMode(stationCamera);
  explorer.enter();
  rewindRide();
}

// The comparison view is only loaded on request. It borrows the current
// renderer and pauses the station, including its idle rotation.
let comparison, ridePair, opening = false;
function clearRidePair() {
  ridePair?.end();
  ridePair=null;
}
const firstComparison = initialParams.has('challenge')
  ? { challenge: true, value: initialParams.get('challenge') }
  : initialParams.has('compare') ? { value: initialParams.get('compare') } : null;
const compareButton = document.getElementById('view-compare');
function clearComparisonURL() {
  const url = new URL(location.href);
  if (!url.searchParams.has('compare') && !url.searchParams.has('challenge')) return;
  url.searchParams.delete('compare');
  url.searchParams.delete('challenge');
  history.replaceState(history.state, '', url);
}
async function openComparison(link = {}) {
  const track = appState.track;
  if (opening || comparison || !track || !world.boarding || document.getElementById('board-ride').disabled) return;
  opening = true;
  compareButton.setAttribute('aria-busy','true');
  try {
    const { openPairView, mountPairRide } = await import('./compare.js');
    if (track !== appState.track || !world.boarding || document.getElementById('board-ride').disabled) return;
    comparison = openPairView({
      world, track, selected: explorer.selectedIndex, link, shareable: !!appState.sourceCode,
      title: document.getElementById('circuit-title').textContent,
      source: document.getElementById('circuit-source').textContent,
      detail: document.getElementById('circuit-details').textContent,
      id: appState.sourceCode,
      note: chromosomeModels[appState.sourceCode]?.note || '',
      attribution: appState.encodeRide ? appState.structure.title :
        chromosomeModels[appState.sourceCode]?.study || '',
      share(mode, sites) {
        const url = new URL(buildShareableURL());
        // Keep a class link short and independent of this device's render settings.
        for (const key of [...url.searchParams.keys()]) {
          if (!['chromosome','encode','trajectory','pdb','chain'].includes(key)) url.searchParams.delete(key);
        }
        url.hash = '';
        url.searchParams.set(mode,sites.map(i=>i+1).join('-'));
        const name = mode === 'challenge' ? 'Distance challenge' : 'Compare positions';
        openRideShare(url.href, name + ' · ' + ui.proteinTitle.textContent,
          appState.sourceCode, appState.encodeRide?.trajectory.id || appState.chainId);
      },
      ride(index,selection) {
        boardRide({start:positionOnRide(track,index)});
        if(world.boarding) return;
        ridePair=mountPairRide(track,selection,{
          jump(u) {
            setPlaying(false);
            resetCartSpeed();
            seek(u);
            display.wake();
          },
          compare() {
            if (world.renderer.xr.isPresenting) return;
            exitRide();
            openComparison({value:selection.indices.map(i=>i+1).join('-'),active:selection.active});
          }
        });
      },
      closed() {
        comparison = null;
        clearComparisonURL();
        if (document.activeElement === document.body) compareButton.focus({preventScroll:true});
        world.frames.invalidate();
      }
    });
  } catch (error) {
    console.error(error);
    showStatus('Could not open the comparison. Please try again.', true, 4000);
  } finally {
    opening = false;
    compareButton.removeAttribute('aria-busy');
  }
}
compareButton.addEventListener('click', () => openComparison());

const explorer = createExplorer(world, colorMap, start => boardRide({ start }));
const station = createStation({
  world, state: appState, load: loadPreset, chooseLibrary, board: boardRide, exit: exitRide,
  settings: setPanelOpen, explorer, showStatus
});
const guide = createGuidedRide({ world, state: appState, seek, setCameraMode, setPlaying });
document.getElementById('start-tour').onclick = () => boardRide({ guided: true });
world.setBoarding(true);
world.renderer.xr.addEventListener('sessionstart', boardRide);

function togglePlay() {
  if (world.boarding) return boardRide();
  setPlaying(!appState.isPlaying);
}

function setPlaying(playing) {
  appState.isPlaying = playing;
  if (playing && guide.active) guide.travel();
  if (appState.isPlaying && !appState.closeLoop && appState.ride.u >= 1) {
    rewindRide();
  }
  ui.btnPlay.textContent = appState.isPlaying ? '⏸' : '▶';
  ui.btnPlay.setAttribute('aria-label', appState.isPlaying ? 'Pause ride' : 'Play ride');
  display.wake();
}

ui.btnPlay.addEventListener('click', togglePlay);
ui.btnRestart.addEventListener('click', () => {
  rewindRide();
  resetCartSpeed();
  if (!appState.isPlaying) togglePlay();
});

// Sequence Strip Interactive Scrubbing
let scrubbing = false;
function scrubToPointer(clientX) {
  if (!appState.track) return;
  const rect = ui.ssBarContainer.getBoundingClientRect();
  const frac = Math.max(0, Math.min(0.9999, (clientX - rect.left) / Math.max(1, rect.width)));
  if (guide.active) guide.end();
  seek(frac);
}

ui.ssBarContainer.addEventListener('pointerdown', (e) => {
  if (guide.active && guide.selectMarker(e.clientX)) return;
  scrubbing = true;
  scrubToPointer(e.clientX);
});
window.addEventListener('pointermove', (e) => {
  if (scrubbing) scrubToPointer(e.clientX);
});
window.addEventListener('pointerup', () => { scrubbing = false; });

// Drag & Drop .pdb / .cif anywhere on window
window.addEventListener('dragover', (e) => {
  e.preventDefault();
  ui.dropOverlay.classList.remove('hidden');
});
window.addEventListener('dragleave', (e) => {
  if (e.relatedTarget === null) ui.dropOverlay.classList.add('hidden');
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  ui.dropOverlay.classList.add('hidden');
  if (e.dataTransfer?.files?.[0]) {
    handleLocalFile(e.dataTransfer.files[0]);
  }
});

// Keyboard Shortcuts
window.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return;
  if (e.code === 'Escape' && speedToggle.getAttribute('aria-expanded') === 'true') {
    showSpeedControl(false);
    speedToggle.focus({ preventScroll: true });
    return;
  }
  if (e.code === 'Escape' && !ui.controlPanel.classList.contains('hidden')) {
    setPanelOpen(false);
    (world.boarding ? document.getElementById('browse-circuits') : ui.btnToggleUI).focus({ preventScroll: true });
    return;
  }
  if ((e.target.tagName === 'INPUT' && e.target !== rideSpeed) || e.target.tagName === 'SELECT') return;
  if (e.code === 'Escape') {
    if (explorer.hasSelection) explorer.dismiss();
    else if (guide.active) guide.end();
    else exitRide();
  } else if (e.code === 'Space') {
    if (e.target.closest('button, a')) return;
    e.preventDefault();
    togglePlay();
  } else if (e.code === 'KeyR') {
    rewindRide();
  } else if (e.code === 'KeyI' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && !world.boarding) {
    showRideNotice(display.toggleImmersive() ? 'Immersive mode on' : 'Immersive mode off');
  } else if (e.code === 'KeyH' && !world.boarding && !e.repeat) {
    togglePanel();
  } else if (e.code === 'KeyC' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && !world.boarding) {
    ui.btnRideCamera.click();
  } else if (e.key === '1') {
    setCameraMode('cockpit', { fromControl: true });
  } else if (e.key === '2') {
    setCameraMode('chase', { fromControl: true });
  } else if (e.key === '3') {
    setCameraMode('orbit', { fromControl: true });
  } else if (e.key === '4') {
    setCameraMode('stereo');
  }
});

window.addEventListener('resize', () => {
  if (appState.track) drawSecondaryStructureStrip(appState.track);
});

// Animation Loop
const renderClip = createRideCapture(world, appState);
let lastTime = performance.now();
let nextTelemetryTime = 0;
let lastSpinFrame = 0;
world.renderer.setAnimationLoop((now) => {
  const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
  lastTime = now;
  if (comparison) { comparison.draw(now); return; }
  if (renderClip(now, dt)) {
    audio.update(0, 0, false, false);
    return;
  }

  if (!world.frames.shouldRender(appState.isPlaying, scrubbing)) return;
  if (world.boarding && world.controls.autoRotate) {
    // Limit the unattended preview to 30 fps. Manual camera and ride run at full rate.
    if (now - lastSpinFrame < 1000 / 30 - 1) return;
    const step = Math.min(0.08, (now - lastSpinFrame) / 1000);
    lastSpinFrame = now;
    station.advanceCart(step);
    world.render(step);
    return;
  }
  if (world.boarding) {
    world.render(dt);
    return;
  }

  if (appState.track) {
    let sample;
    if (appState.isPlaying && !scrubbing) {
      const priorU = appState.ride.u;
      const { reachedEnd } = stepCoasterPhysics(appState.track, appState.ride, dt, {
        speedMultiplier: appState.speedMultiplier,
        physicsMode: appState.physicsMode
      });
      if (!guide.advance(priorU) && reachedEnd && !appState.closeLoop) setPlaying(false);
      world.setRideTelemetry(appState.ride.gForce);
      sample = world.updateCartAndCamera(appState.ride.u, dt);
    } else {
      world.setRideTelemetry(1.0);
      sample = world.updateCartAndCamera(appState.ride.u);
    }
    if (appState.isPlaying ? now >= nextTelemetryTime : nextTelemetryTime !== 0) {
      updateTelemetryHUD(sample);
      nextTelemetryTime = appState.isPlaying ? now + 80 : 0;
    }

    audio.update(
      appState.ride.speed,
      appState.ride.u * appState.track.totalLength,
      appState.ride.isOnLift,
      appState.isPlaying && !scrubbing
    );
  }

  world.render(dt, appState.isPlaying && !scrubbing);
});

// Initialize from URL query parameters (?pdb=1EMA&chain=A&speed=1.5&smooth=38&cam=cockpit) if provided!
(function initFromURL() {
  const params = new URLSearchParams(window.location.search);
  const pdbParam = (params.get('pdb') || '1MBN').trim().toUpperCase();
  const chainParam = params.get('chain') || null;
  const library = params.has('chromosome') || params.has('encode') ? 'chromosome' : 'protein';
  const speedParam = Number(params.get('speed'));
  const loopParam = parseInt(params.get('loop'), 10);
  const smoothParam = parseInt(params.get('smooth'), 10);
  const camParam = params.get('cam');
  const zoomParam = parseFloat(params.get('zoom'));
  if (zoomParam >= 0.55 && zoomParam <= 3) world.setRideZoom(zoomParam);

  setRideSpeed(speedParam >= speedSlider.min && speedParam <= speedSlider.max ? speedParam : appState.speedMultiplier);
  if (!Number.isNaN(loopParam) && loopParam >= 0 && loopParam <= 240) {
    appState.helixLoopScale = loopParam / 100;
    ui.helixLoopSlider.value = String(loopParam);
    ui.helixLoopVal.textContent = `${loopParam}%`;
  }
  if (!Number.isNaN(smoothParam) && smoothParam >= 0 && smoothParam <= 100) {
    viewByLibrary[library].smoothing = smoothParam / 100;
    appState.smoothing = viewByLibrary[library].smoothing;
    ui.smoothSlider.value = String(smoothParam);
    ui.smoothVal.textContent = `${smoothParam}%`;
  }
  if (['cockpit', 'chase', 'orbit', 'stereo'].includes(camParam)) {
    setCameraMode(camParam);
  }
  setPanelOpen(false);
  if (params.get('contacts') === '1') {
    setPanelOpen(false);
    contactMap.setOpen(true);
  }

  const physics = params.get('physics');
  if (physics === 'physics' || physics === 'constant') setPhysicsMode(physics);
  const closed = params.get('closed');
  if (closed === '0' || closed === '1') setClosedCircuit(closed === '1');
  const linkedColor = params.get('color');
  if ([...ui.colorSelect.options].some(option => option.value === linkedColor)) {
    ui.colorSelect.value = linkedColor;
    ui.colorSelect.dispatchEvent(new Event('change'));
  }
  const atomsParam = params.get('atoms');
  if (atomsParam === '0' || atomsParam === '1') viewByLibrary[library].sourceBeads = atomsParam === '1';
  for (const [name, control] of [['chains', ui.chkChains], ['supports', ui.chkSupports]]) {
    const value = params.get(name);
    if (value === '0' || value === '1') {
      control.checked = value === '1';
      control.dispatchEvent(new Event('change'));
    }
  }

  if (params.has('encode')) loadEncodeModel(params.get('encode'), params.get('trajectory'), chainParam);
  else if (params.has('chromosome')) loadPreset(params.get('chromosome') || DEFAULT_NDB_MODEL, chainParam);
  else fetchRemoteStructure(pdbParam, chainParam);
})();
