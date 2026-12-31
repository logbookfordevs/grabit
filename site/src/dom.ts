export const $ = <T extends Element = HTMLElement>(selector: string): T => {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`Missing ${selector}`);

  return found;
};

export const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

// Options such as --captions-only wrap between words, never inside one.
export const setCommand = (code: Element, text: string): void => {
  code.replaceChildren(...text.split(" ").flatMap((word, i) => {
    const span = document.createElement("span");
    span.className = "word";
    span.textContent = word;

    return i ? [" ", span] : [span];
  }));
};

export const image = (src: string, alt = ""): HTMLImageElement => {
  const img = new Image();
  img.alt = alt;
  img.decoding = "async";
  img.src = src;

  return img;
};
