export const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;
export const esc = (s: unknown) => String(s).replace(/[&<>"']/g, ch => '&#' + ch.charCodeAt(0) + ';');
export const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

const SCREENS = ['title', 'game', 'result', 'tutorial', 'settings'] as const;
export type Screen = typeof SCREENS[number];
export function show(id: Screen) {
  for (const s of SCREENS) $('#' + s).hidden = s !== id;
  scrollTo(0, 0);
}

/** オーバーレイでボタンを出し、押されたボタンの番号を返す */
export function choose(html: string, btns: { label: string; sub?: boolean }[], cls = ''): Promise<number> {
  return new Promise(res => {
    const ov = $('#ov'), b = $('#ovb');
    b.className = 'ovb ' + cls;
    b.innerHTML = html + (btns.length ? `<div class="row">${btns.map((x, i) => `<button class="btn${x.sub ? ' sub' : ''}" data-i="${i}">${esc(x.label)}</button>`).join('')}</div>` : '');
    b.querySelectorAll<HTMLButtonElement>('.row .btn').forEach(el => el.onclick = () => { hideOv(); res(+el.dataset.i!); });
    ov.hidden = false;
    b.querySelector<HTMLButtonElement>('.row .btn:not(.sub)')?.focus();
  });
}
export function overlay(html: string, cls = '') {
  const b = $('#ovb');
  b.className = 'ovb ' + cls;
  b.innerHTML = html;
  $('#ov').hidden = false;
  return b;
}
export function hideOv() { $('#ov').hidden = true; }

let bnT = 0;
/** 画面中央の大きな告知 */
export function banner(main: string, sub = '', ms = 1400, tone = '') {
  const el = $('#banner');
  el.className = 'banner ' + tone;
  el.innerHTML = `<b>${esc(main)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}`;
  el.hidden = false;
  void el.offsetWidth;
  el.classList.add('on');
  clearTimeout(bnT);
  bnT = window.setTimeout(() => { el.classList.remove('on'); el.hidden = true; }, ms);
  return sleep(Math.min(ms, 1100));
}
