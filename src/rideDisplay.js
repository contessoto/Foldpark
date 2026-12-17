// The view preferences are local to this tab. Shared URLs describe the ride.
export function createRideDisplay(state) {
  const el = id => document.getElementById(id);
  const body = document.body;
  const panel = el('control-panel');
  const immersive = el('auto-hide');
  const stats = el('ride-stats');
  const pages = panel.querySelectorAll('#settings-pages button');
  const held = new Set();
  let timer;
  let keyboard = false;

  function showPage(pageId) {
    for (const button of pages) {
      const page = el(button.getAttribute('aria-controls'));
      page.hidden = page.id !== pageId;
      button.setAttribute('aria-pressed', String(!page.hidden));
    }
    panel.scrollTop = 0;
  }
  for (const button of pages) {
    button.addEventListener('click', () => showPage(button.getAttribute('aria-controls')));
  }

  for (const group of panel.querySelectorAll('.settings-group')) {
    group.addEventListener('toggle', () => {
      if (group.open && group.offsetHeight) group.scrollIntoView({block: 'nearest'});
    });
  }

  function canHide() {
    return immersive.checked && state.isPlaying && !body.classList.contains('boarding') &&
      panel.classList.contains('hidden') && held.size === 0 &&
      el('speed-toggle').getAttribute('aria-expanded') !== 'true' &&
      !document.querySelector('dialog[open]') &&
      !(keyboard && document.activeElement.closest('#top-hud, #bottom-scrubber'));
  }

  function wake() {
    clearTimeout(timer);
    body.classList.remove('immersed');
    if (canHide()) {
      timer = setTimeout(() => {
        if (canHide()) body.classList.add('immersed');
      }, 3000);
    }
  }
  function applyStats() {
    body.classList.toggle('show-ride-stats', stats.checked);
  }
  applyStats();
  stats.addEventListener('change', applyStats);
  immersive.addEventListener('change', wake);

  // Never hide controls mid-gesture or while a keyboard user is navigating them.
  window.addEventListener('pointerdown', e => {
    keyboard = false;
    held.add(e.pointerId);
    wake();
  }, true);
  for (const type of ['pointerup', 'pointercancel']) {
    window.addEventListener(type, e => {
      held.delete(e.pointerId);
      wake();
    }, true);
  }
  window.addEventListener('blur', () => { held.clear(); wake(); });
  window.addEventListener('keydown', e => {
    if (e.key === 'Tab') keyboard = true;
    wake();
  }, true);
  window.addEventListener('pointermove', e => {
    if (state.isPlaying && !held.size && e.pointerType !== 'touch') wake();
  }, {passive: true});
  for (const type of ['click', 'focusin', 'wheel', 'resize', 'focus']) {
    window.addEventListener(type, wake, { passive: true });
  }
  for (const dialog of document.querySelectorAll('dialog')) dialog.addEventListener('close', wake);

  return {
    wake,
    toggleImmersive() {
      immersive.click();
      return immersive.checked;
    },
    panelChanged(open, showLibrary) {
      if (open) {
        showPage('basic-settings');
        for (const group of panel.querySelectorAll('.settings-group')) {
          group.open = showLibrary && group.id === 'structure-choices';
        }
        if (showLibrary) el('structure-choices').scrollIntoView({block: 'start'});
      }
      wake();
    }
  };
}
