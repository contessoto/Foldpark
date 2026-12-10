const COMPARTMENT_COLORS = {
  A1: '#f43f5e', A2: '#f59e0b',
  B1: '#22d3ee', B2: '#3b82f6', B3: '#8b5cf6', B4: '#c084fc',
  A: '#fb7185', B: '#60a5fa'
};

export function compartmentColor(type) {
  const code = String(type ?? '').trim().toUpperCase();
  if (Object.hasOwn(COMPARTMENT_COLORS, code)) return COMPARTMENT_COLORS[code];
  if (/^[AB]\d+$/.test(code)) return COMPARTMENT_COLORS[code[0]];
  return '#94a3b8';
}

const bpFormat = new Intl.NumberFormat('en-US');

export function genomicInterval(bead) {
  if (Number.isFinite(bead.startBp) && Number.isFinite(bead.endBp)) {
    return `${bpFormat.format(bead.startBp)}–${bpFormat.format(bead.endBp)} bp`;
  }
  return `Bead ${bead.resSeq}`;
}
