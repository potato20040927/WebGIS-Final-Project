function setHint(text) {
  byId('status').textContent = text;
}

function toggleSidebar() {
  const hidden = byId('sidebar').toggleAttribute('hidden');
  byId('btn-layers').setAttribute('aria-expanded', String(!hidden));
}

byId('btn-layers').onclick = toggleSidebar;
byId('home').onclick = () => { stopDrawing(); fitRegion(); setHint('加里曼丹五省全區'); };
byId('draw').onclick = drawFeature;
byId('example').onclick = loadExample;
byId('clear').onclick = () => setSelection(null);
byId('impact').onclick = () => analyze('impact');
byId('intersect').onclick = () => analyze('intersect');

byId('measure').onclick = event => {
  const action = event.target.dataset.action;
  if (action) measure(action);
};
document.addEventListener('click', event => {
  if (event.target.tagName !== 'SUMMARY') byId('measure').open = false;
  if (!event.target.closest('#sidebar, #btn-layers') && !byId('sidebar').hidden) toggleSidebar();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    stopDrawing();
    byId('measure').open = false;
    if (!byId('sidebar').hidden) toggleSidebar();
    setHint('回到地圖瀏覽模式。');
  }
});

function updateZoom() {
  byId('zoom').textContent = '目前層級 Z' + Math.floor(view.getZoom());
}
view.on('change:resolution', updateZoom);
updateZoom();
initLayers();
