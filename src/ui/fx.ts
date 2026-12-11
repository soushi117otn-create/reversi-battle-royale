// 画面の演出部品
export function critPop(board: HTMLElement, n: number, mine: boolean) {
  const host = board.parentElement ?? document.body;
  const el = document.createElement('div');
  el.className = 'critpop' + (mine ? '' : ' foe');
  el.innerHTML = `<b>クリティカル!</b><small>${n}枚 一気返し</small>`;
  el.style.top = `${board.offsetTop + board.offsetHeight * 0.42}px`;
  host.appendChild(el);
  setTimeout(() => el.remove(), 950);
}
