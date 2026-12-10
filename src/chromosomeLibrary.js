import { ndbCatalog } from './ndbCatalog.js';

export const DEFAULT_NDB_MODEL = 'contessoto-a549-chr1';

export const chromosomeModels = {
  'chr-model': {
    study: 'Mello et al. (2026)', cellLine: 'GM12878', chromosome: '22',
    title: 'GM12878 · chromosome 22',
    description: 'GM12878 • chr22 • hg19 • 50 kb beads • replicate 1, frame 1',
    source: 'https://ndb.rice.edu/d/Mello_etal_2026_GM12878_500-frames/GM12878-chr22-500-frames.cndb',
    credit: 'Mello et al. · Source CNDB ↗',
    note: 'Simulated structure. The modeled 50 kb grid extends beyond the hg19 chromosome end.'
  },
  'nir-cs1a': {
    study: 'Nir et al. (2018)', cellLine: 'GM23248', chromosome: '19',
    title: 'GM23248 · chromosome 19 region CS1A',
    description: 'GM23248 • chr19 region CS1A • hg19 • model 1',
    source: 'https://doi.org/10.1371/journal.pgen.1007872',
    credit: 'Nir et al. (2018) · Model source ↗',
    note: 'The source assigns the same genomic interval to all beads in this traced segment.'
  },
  ...ndbCatalog
};
