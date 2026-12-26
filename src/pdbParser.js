// PDB & mmCIF Parser for Foldpark
// Supports protein backbones (CA), nucleic acid backbones (C4'/P),
// HELIX/SHEET records + geometric P-SEA secondary structure fallback,
// disulfide bonds (SSBOND), cofactors/ions (HETATM), and multi-chain assemblies.

const WATER_RESNAMES = new Set(['HOH', 'WAT', 'DOD', 'H2O', 'SOL', 'TIP', 'TIP3']);
const BUFFER_IGNORE = new Set(['SO4', 'PO4', 'GOL', 'EDO', 'PEG', 'DMS', 'ACT', 'CL', 'NA', 'K', 'BR', 'IOD', 'FMT', 'TRS', 'MES', 'MPD', 'CIT']);
const NUCLEIC_RESNAMES = new Set(['A', 'C', 'G', 'U', 'T', 'DA', 'DC', 'DG', 'DT', 'DU', 'DI', 'ADE', 'CYT', 'GUA', 'THY', 'URA']);
const MODIFIED_AA_IN_CHAIN = new Set(['MSE', 'SEP', 'TPO', 'PTR', 'CSO', 'HYP', 'MLY', 'KCX', 'PCA', 'CRO', 'CME', 'CSD']);

const AA_FULL_NAMES = {
  ALA: 'Alanine', ARG: 'Arginine', ASN: 'Asparagine', ASP: 'Aspartate',
  CYS: 'Cysteine', GLN: 'Glutamine', GLU: 'Glutamate', GLY: 'Glycine',
  HIS: 'Histidine', ILE: 'Isoleucine', LEU: 'Leucine', LYS: 'Lysine',
  MET: 'Methionine', PHE: 'Phenylalanine', PRO: 'Proline', SER: 'Serine',
  THR: 'Threonine', TRP: 'Tryptophan', TYR: 'Tyrosine', VAL: 'Valine',
  MSE: 'Selenomethionine', CRO: 'GFP Chromophore',
  DA: 'dA (DNA)', DC: 'dC (DNA)', DG: 'dG (DNA)', DT: 'dT (DNA)',
  A: 'Adenosine', C: 'Cytidine', G: 'Guanosine', U: 'Uridine'
};

// Kyte-Doolittle hydrophobicity scale [-4.5, +4.5] normalized to [0, 1]
const KYTE_DOOLITTLE = {
  ILE: 4.5, VAL: 4.2, LEU: 3.8, PHE: 2.8, CYS: 2.5, MET: 1.9, ALA: 1.8,
  GLY: -0.4, THR: -0.7, SER: -0.8, TRP: -0.9, TYR: -1.3, PRO: -1.6,
  HIS: -3.2, GLU: -3.5, GLN: -3.5, ASP: -3.5, ASN: -3.5, LYS: -3.9, ARG: -4.5
};

export function getResidueFullName(resName) {
  return AA_FULL_NAMES[resName] || resName;
}

export function getHydrophobicityNormalized(resName) {
  const val = KYTE_DOOLITTLE[resName];
  if (val === undefined) return 0.5;
  return (val + 4.5) / 9.0;
}

export function parseStructureText(text, filename = 'structure.pdb') {
  const trimmed = text.trimStart();
  const isCif = filename.toLowerCase().endsWith('.cif') ||
                filename.toLowerCase().endsWith('.mmcif') ||
                trimmed.startsWith('data_') ||
                trimmed.includes('\n_atom_site.');
  const structure = isCif ? parseMMCIF(text, filename) : parsePDB(text, filename);
  structure.sourceText = text;
  structure.sourceFormat = isCif ? 'cif' : 'pdb';
  return structure;
}

function dist3(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.hypot(dx, dy, dz);
}

function dihedralDeg(p0, p1, p2, p3) {
  const b1 = { x: p1.x - p0.x, y: p1.y - p0.y, z: p1.z - p0.z };
  const b2 = { x: p2.x - p1.x, y: p2.y - p1.y, z: p2.z - p1.z };
  const b3 = { x: p3.x - p2.x, y: p3.y - p2.y, z: p3.z - p2.z };

  const cross = (u, v) => ({
    x: u.y * v.z - u.z * v.y,
    y: u.z * v.x - u.x * v.z,
    z: u.x * v.y - u.y * v.x
  });
  const dot = (u, v) => u.x * v.x + u.y * v.y + u.z * v.z;
  const len = (u) => Math.hypot(u.x, u.y, u.z) || 1e-9;

  const n1 = cross(b1, b2);
  const n2 = cross(b2, b3);
  const b2Len = len(b2);
  const b2u = { x: b2.x / b2Len, y: b2.y / b2Len, z: b2.z / b2Len };
  const m1 = cross(n1, b2u);

  const x = dot(n1, n2);
  const y = dot(m1, n2);
  return Math.atan2(y, x) * (180 / Math.PI);
}

// Geometric secondary structure inference (P-SEA style CA distance + dihedral)
// Used when HELIX/SHEET records are absent (e.g. raw trajectory / custom PDBs)
function inferSecondaryStructureGeometric(residues, isNucleic) {
  if (isNucleic) {
    for (const r of residues) r.ss = 'DNA';
    return;
  }
  const n = residues.length;
  const raw = new Array(n).fill('LOOP');
  for (let i = 1; i < n - 3; i++) {
    const d2 = dist3(residues[i], residues[i + 2]);
    const d3 = dist3(residues[i], residues[i + 3]);
    const d4 = i + 4 < n ? dist3(residues[i], residues[i + 4]) : 99;
    const tau = dihedralDeg(residues[i - 1], residues[i], residues[i + 1], residues[i + 2]);

    if (d3 >= 4.4 && d3 <= 6.2 && d4 >= 4.9 && d4 <= 7.4 && tau >= 20 && tau <= 90) {
      raw[i] = 'HELIX';
      raw[i + 1] = 'HELIX';
      raw[i + 2] = 'HELIX';
    } else if (d2 >= 6.1 && d2 <= 7.8 && d3 >= 8.2 && (Math.abs(tau) >= 115)) {
      raw[i] = 'SHEET';
      raw[i + 1] = 'SHEET';
    }
  }
  for (let i = 0; i < n; i++) {
    residues[i].ss = raw[i];
  }
}

function parsePDB(text, filename) {
  const lines = text.split(/\r?\n/);
  let pdbId = filename.replace(/\.(pdb|ent|cif|mmcif)$/i, '').toUpperCase().slice(0, 8);
  let titleParts = [];
  const helixRanges = [];
  const sheetRanges = [];
  const ssbonds = [];
  const chainMap = new Map(); // chainId -> Map(resKey -> residue data)
  const ligandMap = new Map(); // ligKey -> { resName, chain, resSeq, atoms: [] }

  let inFirstModel = true;
  let atomCountInModel = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length < 6) continue;
    const rec = line.slice(0, 6).trim();

    if (rec === 'HEADER') {
      const idCand = line.slice(62, 66).trim();
      if (idCand) pdbId = idCand;
    } else if (rec === 'TITLE') {
      titleParts.push(line.slice(10, 80).trim());
    } else if (rec === 'HELIX') {
      const initChain = (line[19] || 'A').trim() || 'A';
      const initSeq = parseInt(line.slice(21, 25), 10);
      const endChain = (line[31] || initChain).trim() || initChain;
      const endSeq = parseInt(line.slice(33, 37), 10);
      if (!Number.isNaN(initSeq) && !Number.isNaN(endSeq)) {
        helixRanges.push({ label: line.slice(11,14).trim(), chain: initChain, endChain, start: initSeq, end: endSeq });
      }
    } else if (rec === 'SHEET') {
      const initChain = (line[21] || 'A').trim() || 'A';
      const initSeq = parseInt(line.slice(22, 26), 10);
      const endChain = (line[32] || initChain).trim() || initChain;
      const endSeq = parseInt(line.slice(33, 37), 10);
      if (!Number.isNaN(initSeq) && !Number.isNaN(endSeq)) {
        sheetRanges.push({ chain: initChain, endChain, start: initSeq, end: endSeq });
      }
    } else if (rec === 'SSBOND') {
      const c1 = (line[15] || 'A').trim() || 'A';
      const s1 = parseInt(line.slice(17, 21), 10);
      const c2 = (line[29] || c1).trim() || c1;
      const s2 = parseInt(line.slice(31, 35), 10);
      if (!Number.isNaN(s1) && !Number.isNaN(s2)) {
        ssbonds.push({ chain1: c1, resSeq1: s1, chain2: c2, resSeq2: s2 });
      }
    } else if (rec === 'ENDMDL') {
      if (atomCountInModel > 0) {
        inFirstModel = false;
      }
    } else if ((rec === 'ATOM' || rec === 'HETATM') && inFirstModel) {
      const altLoc = line[16] || ' ';
      if (altLoc !== ' ' && altLoc !== 'A' && altLoc !== '1') continue;

      const atomName = line.slice(12, 16).trim();
      const resName = line.slice(17, 20).trim();
      const chainId = (line[21] || 'A').trim() || 'A';
      const resSeq = parseInt(line.slice(22, 26), 10);
      const iCode = (line[26] || ' ').trim();
      const x = parseFloat(line.slice(30, 38));
      const y = parseFloat(line.slice(38, 46));
      const z = parseFloat(line.slice(46, 54));
      const bFactor = parseFloat(line.slice(60, 66)) || 0;
      const element = (line.slice(76, 78).trim() || atomName[0] || 'C').toUpperCase();

      if (Number.isNaN(x) || Number.isNaN(y) || Number.isNaN(z) || Number.isNaN(resSeq)) continue;
      atomCountInModel++;

      const isPolymerAtom = rec === 'ATOM' || MODIFIED_AA_IN_CHAIN.has(resName);

      if (isPolymerAtom) {
        const isNucleic = NUCLEIC_RESNAMES.has(resName);
        const isGuide = (!isNucleic && (atomName === 'CA' || (resName === 'CRO' && atomName === 'CA2'))) ||
                        (isNucleic && (atomName === "C4'" || atomName === 'C4*' || atomName === 'P'));

        if (isGuide) {
          if (!chainMap.has(chainId)) chainMap.set(chainId, new Map());
          const resMap = chainMap.get(chainId);
          const resKey = `${resSeq}:${iCode}`;
          // Prefer C4' over P for nucleic acids if both appear
          if (!resMap.has(resKey) || (isNucleic && (atomName === "C4'" || atomName === 'C4*'))) {
            resMap.set(resKey, {
              chain: chainId,
              resSeq,
              iCode,
              resName,
              atomName,
              x, y, z,
              bFactor,
              isNucleic,
              ss: isNucleic ? 'DNA' : 'LOOP'
            });
          }
        }
      }

      // Collect visible cofactors / ligands / metal ions (including GFP CRO chromophore!)
      if (rec === 'HETATM' && !WATER_RESNAMES.has(resName) && !BUFFER_IGNORE.has(resName)) {
        if (resName !== 'MSE') {
          const ligKey = `${chainId}:${resName}:${resSeq}`;
          if (!ligandMap.has(ligKey)) {
            ligandMap.set(ligKey, {
              key: ligKey,
              resName,
              chain: chainId,
              resSeq,
              atoms: []
            });
          }
          if (element !== 'H') {
            ligandMap.get(ligKey).atoms.push({ atomName, element, x, y, z });
          }
        }
      }
    }
  }

  return finalizeParsedStructure({
    pdbId,
    title: titleParts.join(' ').replace(/\s+/g, ' ').trim() || `Structure ${pdbId}`,
    chainMap,
    helixRanges,
    sheetRanges,
    ssbonds,
    ligandMap
  });
}

// Lightweight tokenizer for mmCIF loop_ tables
function tokenizeCIFLine(line) {
  const tokens = [];
  let i = 0;
  const n = line.length;
  while (i < n) {
    while (i < n && /\s/.test(line[i])) i++;
    if (i >= n || line[i] === '#') break;
    if (line[i] === "'" || line[i] === '"') {
      const quote = line[i++];
      let start = i;
      while (i < n && !(line[i] === quote && (i + 1 >= n || /\s/.test(line[i + 1])))) i++;
      tokens.push(line.slice(start, i));
      i++;
    } else {
      let start = i;
      while (i < n && !/\s/.test(line[i])) i++;
      tokens.push(line.slice(start, i));
    }
  }
  return tokens;
}

function parseMMCIF(text, filename) {
  const lines = text.split(/\r?\n/);
  let pdbId = filename.replace(/\.(pdb|ent|cif|mmcif)$/i, '').toUpperCase().slice(0, 10);
  let title = '';
  const helixRanges = [];
  const sheetRanges = [];
  const ssbonds = [];
  const chainMap = new Map();
  const ligandMap = new Map();

  let i = 0;
  let firstModelNum = null;

  while (i < lines.length) {
    const line = lines[i].trim();
    if (line.startsWith('data_')) {
      pdbId = line.slice(5).trim() || pdbId;
      i++;
      continue;
    }
    if (line.startsWith('_struct.title')) {
      const rest = line.slice('_struct.title'.length).trim();
      if (rest) {
        title = rest.replace(/^['"]|['"]$/g, '');
      } else if (i + 1 < lines.length) {
        title = lines[i + 1].trim().replace(/^;|^['"]|['"]$/g, '');
      }
      i++;
      continue;
    }

    if (line === 'loop_') {
      i++;
      const headers = [];
      while (i < lines.length && lines[i].trim().startsWith('_')) {
        headers.push(lines[i].trim());
        i++;
      }
      if (headers.length === 0) continue;
      const prefix = headers[0].split('.')[0];

      if (prefix === '_atom_site' || prefix === '_struct_conf' || prefix === '_struct_sheet_range') {
        const colIdx = {};
        headers.forEach((h, idx) => { colIdx[h] = idx; });

        while (i < lines.length) {
          const raw = lines[i].trim();
          if (!raw || raw === '#' || raw === 'loop_' || raw.startsWith('_') || raw.startsWith('data_')) break;
          if (raw.startsWith(';')) { i++; continue; }
          const row = tokenizeCIFLine(raw);
          i++;
          if (row.length < headers.length) continue;

          if (prefix === '_struct_conf') {
            const confType = row[colIdx['_struct_conf.conf_type_id']] || '';
            if (confType.startsWith('HELX')) {
              const c1 = row[colIdx['_struct_conf.beg_auth_asym_id']] || row[colIdx['_struct_conf.beg_label_asym_id']] || 'A';
              const s1 = parseInt(row[colIdx['_struct_conf.beg_auth_seq_id']] || row[colIdx['_struct_conf.beg_label_seq_id']], 10);
              const s2 = parseInt(row[colIdx['_struct_conf.end_auth_seq_id']] || row[colIdx['_struct_conf.end_label_seq_id']], 10);
              if (!Number.isNaN(s1) && !Number.isNaN(s2)) {
                const id = row[colIdx['_struct_conf.pdbx_PDB_helix_id']];
                helixRanges.push({ label: id && !['.', '?'].includes(id) ? id : '', chain: c1, endChain: c1, start: s1, end: s2 });
              }
            }
          } else if (prefix === '_struct_sheet_range') {
            const c1 = row[colIdx['_struct_sheet_range.beg_auth_asym_id']] || row[colIdx['_struct_sheet_range.beg_label_asym_id']] || 'A';
            const s1 = parseInt(row[colIdx['_struct_sheet_range.beg_auth_seq_id']] || row[colIdx['_struct_sheet_range.beg_label_seq_id']], 10);
            const s2 = parseInt(row[colIdx['_struct_sheet_range.end_auth_seq_id']] || row[colIdx['_struct_sheet_range.end_label_seq_id']], 10);
            if (!Number.isNaN(s1) && !Number.isNaN(s2)) {
              sheetRanges.push({ chain: c1, endChain: c1, start: s1, end: s2 });
            }
          } else if (prefix === '_atom_site') {
            const modelNum = row[colIdx['_atom_site.pdbx_PDB_model_num']] || '1';
            if (firstModelNum === null) firstModelNum = modelNum;
            if (modelNum !== firstModelNum) continue;

            const altId = row[colIdx['_atom_site.label_alt_id']] || '.';
            if (altId !== '.' && altId !== '?' && altId !== 'A' && altId !== '1') continue;

            const group = row[colIdx['_atom_site.group_PDB']] || 'ATOM';
            const atomName = row[colIdx['_atom_site.auth_atom_id']] || row[colIdx['_atom_site.label_atom_id']] || '';
            const resName = row[colIdx['_atom_site.auth_comp_id']] || row[colIdx['_atom_site.label_comp_id']] || '';
            const chainId = row[colIdx['_atom_site.auth_asym_id']] || row[colIdx['_atom_site.label_asym_id']] || 'A';
            const resSeq = parseInt(row[colIdx['_atom_site.auth_seq_id']] || row[colIdx['_atom_site.label_seq_id']], 10);
            const x = parseFloat(row[colIdx['_atom_site.Cartn_x']]);
            const y = parseFloat(row[colIdx['_atom_site.Cartn_y']]);
            const z = parseFloat(row[colIdx['_atom_site.Cartn_z']]);
            const bFactor = parseFloat(row[colIdx['_atom_site.B_iso_or_equiv']]) || 0;
            const element = (row[colIdx['_atom_site.type_symbol']] || atomName[0] || 'C').toUpperCase();

            if (Number.isNaN(x) || Number.isNaN(y) || Number.isNaN(z) || Number.isNaN(resSeq)) continue;

            const isPolymer = group === 'ATOM' || MODIFIED_AA_IN_CHAIN.has(resName);
            if (isPolymer) {
              const isNucleic = NUCLEIC_RESNAMES.has(resName);
              const isGuide = (!isNucleic && (atomName === 'CA' || (resName === 'CRO' && atomName === 'CA2'))) ||
                              (isNucleic && (atomName === "C4'" || atomName === 'C4*' || atomName === 'P'));
              if (isGuide) {
                if (!chainMap.has(chainId)) chainMap.set(chainId, new Map());
                const resMap = chainMap.get(chainId);
                const resKey = `${resSeq}:`;
                if (!resMap.has(resKey) || (isNucleic && atomName === "C4'")) {
                  resMap.set(resKey, {
                    chain: chainId,
                    resSeq,
                    iCode: '',
                    resName,
                    atomName,
                    x, y, z,
                    bFactor,
                    isNucleic,
                    ss: isNucleic ? 'DNA' : 'LOOP'
                  });
                }
              }
            }

            if (group === 'HETATM' && !WATER_RESNAMES.has(resName) && !BUFFER_IGNORE.has(resName) && resName !== 'MSE') {
              const ligKey = `${chainId}:${resName}:${resSeq}`;
              if (!ligandMap.has(ligKey)) {
                ligandMap.set(ligKey, { key: ligKey, resName, chain: chainId, resSeq, atoms: [] });
              }
              if (element !== 'H') {
                ligandMap.get(ligKey).atoms.push({ atomName, element, x, y, z });
              }
            }
          }
        }
        continue;
      }
    }
    i++;
  }

  return finalizeParsedStructure({
    pdbId,
    title: title || `Structure ${pdbId}`,
    chainMap,
    helixRanges,
    sheetRanges,
    ssbonds,
    ligandMap
  });
}

function finalizeParsedStructure({ pdbId, title, chainMap, helixRanges, sheetRanges, ssbonds, ligandMap }) {
  const chains = [];
  const hasExplicitSS = helixRanges.length > 0 || sheetRanges.length > 0;

  for (const [chainId, resMap] of chainMap.entries()) {
    const residues = Array.from(resMap.values());
    if (residues.length < 8) continue;

    const isNucleic = residues.filter(r => r.isNucleic).length > residues.length * 0.5;

    if (isNucleic) {
      residues.forEach(r => { r.ss = 'DNA'; });
    } else if (hasExplicitSS) {
      for (const r of residues) {
        for (const h of helixRanges) {
          if (h.chain === chainId && r.resSeq >= h.start && r.resSeq <= h.end) {
            r.ss = 'HELIX';
            // Adjacent HELIX records can touch with no intervening coil.
            r.secondaryStart = h.start;
            if (h.label) r.helixLabel = h.label;
            break;
          }
        }
        if (r.ss === 'LOOP') {
          for (const s of sheetRanges) {
            if (s.chain === chainId && r.resSeq >= s.start && r.resSeq <= s.end) {
              r.ss = 'SHEET';
              r.secondaryStart = s.start;
              break;
            }
          }
        }
      }
    } else {
      inferSecondaryStructureGeometric(residues, false);
    }

    // Compute SS summary stats
    let helixCount = 0;
    let sheetCount = 0;
    for (const r of residues) {
      if (r.ss === 'HELIX') helixCount++;
      else if (r.ss === 'SHEET') sheetCount++;
    }

    chains.push({
      id: chainId,
      isNucleic,
      inferredSS: !isNucleic && !hasExplicitSS,
      residues,
      length: residues.length,
      helixPct: Math.round((helixCount / residues.length) * 100),
      sheetPct: Math.round((sheetCount / residues.length) * 100)
    });
  }

  if (chains.length === 0) {
    throw new Error('No polypeptide (CA) or nucleic acid (C4\'/P) chain with ≥ 8 residues found in file.');
  }

  // Compute global center of mass across all polymer chains so multi-chain assemblies align cleanly
  let sumX = 0, sumY = 0, sumZ = 0, totalRes = 0;
  for (const c of chains) {
    for (const r of c.residues) {
      sumX += r.x;
      sumY += r.y;
      sumZ += r.z;
      totalRes++;
    }
  }
  const center = { x: sumX / totalRes, y: sumY / totalRes, z: sumZ / totalRes };

  const ligands = Array.from(ligandMap.values()).filter(l => l.atoms.length > 0 && l.atoms.length <= 150);

  return {
    pdbId,
    title,
    chains,
    ligands,
    ssbonds,
    center
  };
}
