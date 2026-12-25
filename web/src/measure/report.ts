/** The result of a measurement, over the model. */
export function showReport(text: string): void {
  const box = document.createElement("pre");
  box.className = "load-report";
  box.textContent = text;
  document.body.append(box);
}

/** Trains in the last drawing. */
export const trainsDrawn = (): number => Number(document.documentElement.dataset.trains ?? 0);
