/* Start page (index.html): choosing a tournament opens the code prompt (js/gate.js). Plus the page's decoration. */
(function () {
  document.querySelectorAll('.choice').forEach((a) => a.addEventListener('click', (e) => {
    if (window.HWGate && HWGate.open(a.dataset.page)) e.preventDefault();   // else: follow the link as a guest
  }));

  const still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (still) return;

  // gold dust slowly rising in the background
  const dust = document.getElementById('dust');
  if (dust) {
    let html = '';
    for (let k = 0; k < 34; k++) {
      html += `<i style="left:${(Math.random() * 100).toFixed(1)}%;--s:${(1.5 + Math.random() * 3).toFixed(1)}px;` +
        `--d:${(11 + Math.random() * 14).toFixed(1)}s;--delay:${(-Math.random() * 25).toFixed(1)}s;` +
        `--dx:${Math.round(Math.random() * 120 - 60)}px;--o:${(.35 + Math.random() * .5).toFixed(2)}"></i>`;
    }
    dust.innerHTML = html;
  }

  // cards: a slight 3D tilt toward the mouse, and a glow that follows it (mouse only, not touch)
  const fine = window.matchMedia && matchMedia('(hover: hover) and (pointer: fine)').matches;
  if (!fine) return;
  document.querySelectorAll('.choice').forEach((card) => {
    card.addEventListener('pointermove', (e) => {
      const r = card.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
      card.style.setProperty('--mx', (x * 100).toFixed(1) + '%');
      card.style.setProperty('--my', (y * 100).toFixed(1) + '%');
      card.style.setProperty('--ry', ((x - 0.5) * 8).toFixed(2) + 'deg');
      card.style.setProperty('--rx', ((0.5 - y) * 6).toFixed(2) + 'deg');
    });
    card.addEventListener('pointerleave', () => {
      card.style.setProperty('--rx', '0deg');
      card.style.setProperty('--ry', '0deg');
    });
  });
})();
