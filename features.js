/* Feature list shared by popup and options page. */
window.FK_FEATURES = [
  { key: 'visibility', title: 'Troca de aba e minimizar', desc: 'A página sempre se vê como visível.' },
  { key: 'focus', title: 'Perda de foco da janela', desc: 'Esconde quando você clica em outro programa.' },
  { key: 'animation', title: 'Manter player rodando', desc: 'Animações e progresso do vídeo continuam com a aba escondida.' },
  { key: 'lifecycle', title: 'Congelamento da aba', desc: 'Esconde os avisos de "aba congelada/retomada".' },
  { key: 'noDiscard', title: 'Não descarregar a aba', desc: 'Impede o Chrome de liberar a aba da memória.' },
  { key: 'mouseLeave', title: 'Mouse saindo da página', desc: 'Para sites que pausam quando o cursor sai. Pode afetar menus.' }
];

window.FK_renderFeatures = function (container, settings, onChange) {
  container.textContent = '';
  for (const f of window.FK_FEATURES) {
    const row = document.createElement('label');
    row.className = 'row';
    row.innerHTML = '<div class="label"><b></b><small></small></div><span class="switch"><input type="checkbox"><span></span></span>';
    row.querySelector('b').textContent = f.title;
    row.querySelector('small').textContent = f.desc;
    const input = row.querySelector('input');
    input.checked = !!settings.features[f.key];
    input.addEventListener('change', () => onChange(f.key, input.checked));
    container.appendChild(row);
  }
};
