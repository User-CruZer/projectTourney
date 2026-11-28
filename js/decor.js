/*
 * Decoration for the control pages (wastes.html, hologram.html); styles in css/decor.css.
 * Adds the background layers, the logo shine, and replays small animations when something changes
 * (turn banner, toast). Purely visual: it never touches the draft or the bracket.
 */
(function () {
  const cfg = window.TOURNEY_CONFIG || {};
  const holo = cfg.MODE === 'hologram';
  const body = document.body;
  body.classList.add('decor', holo ? 'decor-holo' : 'decor-ww');
  const still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const small = window.innerWidth <= 700;

  // background: two drifting glows, Hologram scanlines, a few rising specks (not on phones / reduced motion)
  const bg = document.createElement('div');
  bg.className = 'decor-bg';
  bg.setAttribute('aria-hidden', 'true');
  let dust = '';
  if (!still && !small) {
    for (let k = 0; k < 16; k++) {
      dust += `<i style="left:${(Math.random() * 100).toFixed(1)}%;--s:${(1.5 + Math.random() * 2).toFixed(1)}px;` +
        `--d:${(14 + Math.random() * 14).toFixed(1)}s;--delay:${(-Math.random() * 28).toFixed(1)}s;` +
        `--dx:${Math.round(Math.random() * 100 - 50)}px;--o:${(.25 + Math.random() * .4).toFixed(2)}"></i>`;
    }
  }
  bg.innerHTML = '<span class="glow g1"></span><span class="glow g2"></span>' + (holo ? '<span class="scan"></span>' : '') +
    `<span class="dust">${dust}</span>`;
  body.prepend(bg);

  // a shine over the header logo, clipped to its shape (the logo is put in by HW.brand in js/common.js)
  const logo = document.querySelector('#brand .brand-logo');
  if (logo) {
    const shine = document.createElement('span');
    shine.className = 'brand-shine';
    shine.style.setProperty('--logo', `url("${logo.src}")`);   // full address: a url() in a CSS variable resolves against css/
    logo.parentElement.appendChild(shine);
  }

  /** Restart a CSS animation class on an element. */
  const replay = (el, cls) => { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); };

  // the turn banner slides in when the turn changes (not when the page first fills it in)
  // (the class goes on the status bar: js/control.js rewrites the banner's own classes on every redraw)
  const turn = document.getElementById('turn-label'), bar = turn && turn.closest('.statusbar');
  if (turn && bar) {
    let last = null, timer = null;
    new MutationObserver(() => {
      const text = turn.textContent;
      if (last !== null && text !== last && text !== '—') {
        replay(bar, 'turn-in');
        clearTimeout(timer);
        timer = setTimeout(() => bar.classList.remove('turn-in'), 700);
      }
      last = text;
    }).observe(turn, { childList: true, characterData: true, subtree: true });
  }

  // a toast that's already showing gets a little bump when a new message replaces it
  const toast = document.getElementById('toast');
  if (toast) {
    // (a toast that just appeared already slides in; only a message replacing a visible one gets the bump)
    new MutationObserver((records) => {
      const justShown = records.some((r) => r.type === 'attributes');
      if (!toast.hidden && !justShown) replay(toast, 'again');
    }).observe(toast, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
  }
})();
