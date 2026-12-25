export function element(tag: string, className: string, text = ""): HTMLElement {
  const one = document.createElement(tag);
  one.className = className;
  one.textContent = text;
  return one;
}

export const hasFocus = (box: HTMLElement): boolean => box.contains(document.activeElement);

/** To a box that is not a control: for the keyboard to go on from there, and the screen reader to read it. */
export function focusOn(box: HTMLElement): void {
  box.tabIndex = -1;
  box.focus({ preventScroll: true });
}

/** Touches the page only if the text changes, and hides the element without one. */
export function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
  element.hidden = text === "";
}
