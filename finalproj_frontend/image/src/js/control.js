function setHint(text) {
  byId('status').textContent = text;
}

function placeLegend() {
  const sidebar = byId('sidebar');
  if (!sidebar.hidden && window.matchMedia('(max-width: 760px)').matches) {
    byId('layerlist').after(legend);
  } else {
    sidebar.before(legend);
  }
}
window.matchMedia('(max-width: 760px)').addEventListener('change', placeLegend);

function showPanel(id) {
  for (const [panel, button] of [['sidebar', 'btn-layers'], ['analysis', 'btn-analysis']]) {
    byId(panel).hidden = id !== panel;
    byId(button).setAttribute('aria-expanded', String(id === panel));
  }
  placeLegend();
}

function closeMenus() {
  for (const menu of document.querySelectorAll('.menu.open')) {
    menu.classList.remove('open');
    menu.querySelector('.menu-btn').setAttribute('aria-expanded', 'false');
  }
}

for (const button of document.querySelectorAll('.menu > .menu-btn')) {
  button.onclick = () => {
    const menu = button.parentElement;
    const shouldOpen = !menu.classList.contains('open');
    closeMenus();
    if (shouldOpen) {
      menu.classList.add('open');
      button.setAttribute('aria-expanded', 'true');
    }
  };
}

byId('btn-layers').onclick = () => showPanel(byId('sidebar').hidden ? 'sidebar' : null);
byId('btn-analysis').onclick = () => showPanel(byId('analysis').hidden ? 'analysis' : null);
for (const button of document.querySelectorAll('.close')) button.onclick = () => showPanel(null);
byId('home').onclick = () => { stopDrawing(); showPanel(null); fitRegion(); setHint('加里曼丹五省全區'); };
byId('draw').onclick = drawFeature;
byId('example').onclick = () => loadExample();
byId('land-example').onclick = () => loadExample(true);
byId('clear').onclick = () => setSelection(null);
byId('impact').onclick = () => analyze('impact');
byId('intersect').onclick = () => analyze('intersect');

document.addEventListener('click', event => {
  if (!event.target.closest('.menu > .menu-btn')) closeMenus();
  const action = event.target.dataset.action;
  if (action) measure(action);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    stopDrawing();
    closeMenus();
    showPanel(null);
    setHint('回到地圖瀏覽模式。');
  }
});

let previousZoom;
function updateZoom() {
  if (tileZoom() !== previousZoom) updateLegend();
  previousZoom = tileZoom();
  byId('zoom').textContent = '目前層級 Z' + tileZoom();
}
view.on('change:resolution', updateZoom);
updateZoom();
initLayers();
