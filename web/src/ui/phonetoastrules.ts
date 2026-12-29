// The two rules of the phone's short messages (ui/phonetoasts.tsx), without the page, so they can be tested.
export interface Scene { layers: number[]; page: string }
export interface Box { left: number; right: number; top: number; bottom: number }
/** `layers`: a number for each sheet, question or screen that is open, the same one as long as it is open. */
/** He moved on: something opened over the page, or he touched the screen and the page or what lies on it changed. */
export function movedOn(was: Scene, now: Scene, touched: boolean): boolean {
  return now.layers.some((l) => !was.layers.includes(l)) || (touched && (now.layers.length !== was.layers.length || now.page !== was.page));
}
/** The top edge for a message so it lies clear of every button: where it is, or higher. Null when there is no room above. */
export function apart(m: Box, buttons: Box[], min: number, gap = 8): number | null {
  const h = m.bottom - m.top;
  let top = m.top;
  for (let i = 0; i < 40; i++) {
    const hit = buttons.filter((b) => b.right > m.left && b.left < m.right && b.bottom > top - gap && b.top < top + h + gap);
    if (!hit.length) return top;
    top = Math.min(...hit.map((b) => b.top)) - gap - h - .5;
    if (top < min) return null;
  }
  return null;
}
