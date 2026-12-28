import qrcode from 'qrcode-generator';

const dialog = document.getElementById('share-ride');
const title = document.getElementById('share-structure');
const qr = document.getElementById('share-qr');
const qrError = document.getElementById('share-qr-error');
const save = document.getElementById('save-share-qr');
const link = document.getElementById('share-url');
const feedback = document.getElementById('share-feedback');

async function copyLink(selectOnFailure) {
  const url = link.value;
  try {
    await navigator.clipboard.writeText(url);
    if (dialog.open && link.value === url) feedback.textContent = 'Link copied.';
  } catch {
    if (!selectOnFailure || !dialog.open || link.value !== url) return;
    link.focus();
    link.select();
    feedback.textContent = 'Use your device’s Copy command for the selected link.';
  }
}

function makeQRImage(url) {
  const code = qrcode(0, 'M');
  code.addData(url, 'Byte');
  code.make();
  const modules = code.getModuleCount();
  const quietZone = 4;
  const side = modules + 2 * quietZone;
  const scale = Math.ceil(1200 / side);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = side * scale;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000';
  for (let row = 0; row < modules; row++) {
    for (let col = 0; col < modules; col++) {
      if (code.isDark(row, col)) ctx.fillRect((col + quietZone) * scale, (row + quietZone) * scale, scale, scale);
    }
  }
  return canvas.toDataURL('image/png');
}

export function openRideShare(url, structureName, sourceCode, trackId) {
  const address = new URL(url);
  const local = ['localhost','127.0.0.1','[::1]'].includes(address.hostname);
  const comparing = address.searchParams.has('compare') || address.searchParams.has('challenge');
  const kind = !comparing ? 'ride' : address.searchParams.has('challenge') ? 'question' : 'comparison';
  document.getElementById('share-title').textContent = local ? 'Local preview link' : 'Share this '+kind;
  dialog.classList.toggle('local-preview', local);
  link.setAttribute('aria-label',kind+' link');
  qr.alt='Scan this QR code to open the '+kind;
  title.textContent = structureName;
  link.value = url;
  feedback.textContent = '';
  qr.hidden = save.hidden = true;
  qr.removeAttribute('src');
  save.removeAttribute('href');
  qrError.hidden = true;
  if(local) {
    feedback.textContent = 'This preview opens on this computer while the local server is running.';
    dialog.showModal();
    return;
  }
  try {
    const png = makeQRImage(url);
    qr.src = save.href = png;
    save.download = `foldpark-${sourceCode}-${trackId}`.replace(/[^\w-]/g, '-') + '.png';
    qr.hidden = save.hidden = false;
  } catch {
    qrError.hidden = false;
  }
  dialog.showModal();
  copyLink(false);
}

document.getElementById('copy-share').addEventListener('click', () => copyLink(true));
document.getElementById('close-share').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', event => {
  if (event.target !== dialog) return;
  const { left, top, right, bottom } = dialog.getBoundingClientRect();
  if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) dialog.close();
});
