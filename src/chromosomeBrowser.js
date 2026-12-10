import { chromosomeModels, DEFAULT_NDB_MODEL } from './chromosomeLibrary.js';
import { getEncodeCatalog, getEncodeTrajectories } from './encodeLibrary.js';

const byId = id => document.getElementById(id);
const collection = byId('chrom-collection');
const study = byId('ndb-study');
const cell = byId('ndb-cell');
const chromosome = byId('chromosome-select');
const biosample = byId('encode-model');
const encodeChr = byId('encode-chr');
const replica = byId('encode-replica');
const ride = byId('encode-load');
const status = byId('encode-status');
const models = Object.entries(chromosomeModels);
const compare = (a, b) => String(a).localeCompare(String(b), 'en', { numeric: true });
const distinct = values => [...new Set(values)].sort(compare);

function options(select, items, initial) {
  select.replaceChildren(...items.map(([id, label]) => new Option(label, id)));
  if (items.some(([id]) => String(id) === String(initial))) select.value = initial;
}

function filterNDB(preferred) {
  const matchingStudy = models.filter(([, model]) => !study.value || model.study === study.value);
  options(cell, [['', 'All cell types'], ...distinct(matchingStudy.map(([, m]) => m.cellLine)).map(x => [x, x])], cell.value);
  const matchingCell = matchingStudy.filter(([, model]) => !cell.value || model.cellLine === cell.value);
  options(chromosome, matchingCell.map(([id, model]) => [id, model.title]), preferred);
}

function showCollection(name) {
  collection.value = name;
  byId('ndb-picker').hidden = name !== 'ndb';
  byId('encode-picker').hidden = name !== 'encode';
}

export function createChromosomeBrowser(loadNDB, loadEncode, cancelLoad) {
  let catalog = [];
  let trajectories = [];
  let generation = 0;
  options(study, [['', 'All studies'], ...distinct(models.map(([, m]) => m.study)).map(x => [x, x])]);
  study.value = chromosomeModels[DEFAULT_NDB_MODEL].study;
  filterNDB(DEFAULT_NDB_MODEL);

  function selectNDB(id) {
    const model = chromosomeModels[id];
    if (!model) return;
    showCollection('ndb');
    if (study.value && study.value !== model.study) study.value = model.study;
    if (cell.value && cell.value !== model.cellLine) cell.value = '';
    filterNDB(id);
  }

  function fillReplicas(preferred) {
    const records = trajectories.filter(t => String(t.chromosome) === encodeChr.value);
    options(replica, records.map(t => [t.id, String(t.replica)]), preferred);
    ride.disabled = !replica.value;
  }

  async function prepareEncode(modelId, trajectoryId) {
    const request = ++generation;
    showCollection('encode');
    ride.disabled = true;
    trajectories = [];
    encodeChr.replaceChildren();
    replica.replaceChildren();
    status.textContent = 'Loading available models…';
    try {
      const list = await getEncodeCatalog();
      if (generation !== request) return;
      catalog = list.filter(m => !m.unavailable && m.trajectoryCount > 0)
        .sort((a, b) => compare(a.biosample, b.biosample) || compare(a.id, b.id));
      if (!catalog.length) throw Error('No ENCODE models are available.');
      options(biosample, catalog.map(m => [m.id, m.biosample + ' · ' + m.assembly + ' · ' + m.id]), modelId);
      if (modelId && biosample.value !== modelId) throw Error('This ENCODE model is unavailable.');
      const records = await getEncodeTrajectories(biosample.value);
      if (generation !== request) return;
      const chosen = trajectoryId ? records.find(t => t.id === trajectoryId) : records[0];
      if (!chosen) throw Error('This chromosome and replica are unavailable.');
      trajectories = records;
      const names = distinct(records.map(t => String(t.chromosome)));
      options(encodeChr, names.map(chr => [chr, 'chr' + chr]), chosen.chromosome);
      fillReplicas(chosen.id);
      status.textContent = '';
      return { model: catalog.find(m => m.id === biosample.value), trajectory: chosen };
    } catch (err) {
      if (generation === request) status.textContent = err.message;
      throw err;
    }
  }

  function changeSelection() {
    cancelLoad();
    status.textContent = '';
  }
  for (const field of [study, cell]) field.addEventListener('change', () => {
    filterNDB(chromosome.value);
    loadNDB(chromosome.value);
  });
  chromosome.addEventListener('change', () => loadNDB(chromosome.value));
  collection.addEventListener('change', () => {
    changeSelection();
    showCollection(collection.value);
    if (collection.value === 'ndb') loadNDB(chromosome.value);
    else prepareEncode(biosample.value).catch(() => {});
  });
  biosample.addEventListener('change', () => {
    changeSelection();
    prepareEncode(biosample.value).catch(() => {});
  });
  encodeChr.addEventListener('change', () => { changeSelection(); fillReplicas(); });
  replica.addEventListener('change', changeSelection);
  ride.addEventListener('click', () => loadEncode(biosample.value, replica.value));
  return { selectNDB, prepareEncode, cancelPending: () => { ++generation; } };
}
