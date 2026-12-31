import { $, clamp } from "@/dom";

type Box = { x: number; y: number; width: number; height: number };

// Where 9:03.00 sits in each sheet, in sheet pixels.
const FILM = { width: 1884, height: 2021, cell: { x: 944, y: 1125, width: 468, height: 200 } };
const FIRE = { width: 1888, height: 2021, cell: { x: 946, y: 900, width: 469, height: 200 } };

const ramp = (value: number, from: number, to: number): number => clamp((value - from) / (to - from), 0, 1);
const smooth = (value: number): number => value * value * (3 - 2 * value);

export const setUpDive = (): void => {
  const dive = $("#dive");
  const layers = [
    { element: $("#sheet-film"), words: $("#dive-one"), sheet: FILM },
    { element: $("#sheet-fire"), words: $("#dive-two"), sheet: FIRE },
  ];
  const fire = $<HTMLImageElement>("#dive-fire");
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");

  const rest = (sheet: typeof FILM): Box => {
    const { innerWidth: width, innerHeight: height } = window;
    const side = clamp(width * 0.04, 20, 96);
    if (width <= 860) {
      const top = Math.max(height * 0.36, 280);
      const fitted = Math.min(width - side * 2, ((height - top - 20) * sheet.width) / sheet.height);

      return { x: (width - fitted) / 2, y: top, width: fitted, height: (fitted * sheet.height) / sheet.width };
    }
    const fitted = Math.min(width * 0.54, ((height - 48) * sheet.width) / sheet.height);
    const tall = (fitted * sheet.height) / sheet.width;

    return { x: width - side - fitted, y: (height - tall) / 2, width: fitted, height: tall };
  };

  const paint = (): void => {
    if (!dive.hasAttribute("data-live")) return;
    const box = dive.getBoundingClientRect();
    if (box.bottom < -100 || box.top > window.innerHeight + 100) return;
    const { innerWidth: width, innerHeight: height } = window;
    const progress = clamp(-box.top / (box.height - height), 0, 1);
    const second = progress >= 0.5;
    const depth = smooth(second ? 1 - ramp(progress, 0.54, 0.86) : ramp(progress, 0.12, 0.46));

    layers.forEach(({ element, words, sheet }, i) => {
      const on = second === (i === 1);
      element.style.visibility = on ? "visible" : "hidden";
      const seen = i ? ramp(progress, 0.76, 0.86) : 1 - ramp(progress, 0.12, 0.2);
      words.style.opacity = String(seen);
      words.style.visibility = seen > 0 ? "visible" : "hidden";
      if (!on) return;

      const base = rest(sheet);
      const unit = base.width / sheet.width;
      const cell = { x: base.x + sheet.cell.x * unit, y: base.y + sheet.cell.y * unit, width: sheet.cell.width * unit, height: sheet.cell.height * unit };
      const most = Math.max(width / cell.width, height / cell.height) * 1.02;
      const scale = most ** depth;
      const travel = (scale - 1) / (most - 1);
      const centerX = cell.x + cell.width / 2 + (width / 2 - cell.x - cell.width / 2) * travel;
      const centerY = cell.y + cell.height / 2 + (height / 2 - cell.y - cell.height / 2) * travel;

      element.style.width = `${base.width}px`;
      element.style.transform = `translate(${centerX - (cell.x + cell.width / 2 - base.x) * scale}px, ${centerY - (cell.y + cell.height / 2 - base.y) * scale}px) scale(${scale})`;

      const wide = cell.width * scale;
      fire.style.width = `${cell.width * most}px`;
      fire.style.transform = `translate(${centerX - wide / 2}px, ${centerY - (cell.height * scale) / 2}px) scale(${scale / most})`;
      fire.style.opacity = String(ramp(depth, 0.3, 0.6));
    });
  };

  const choose = (): void => {
    dive.toggleAttribute("data-live", !calm.matches && window.innerHeight >= 560);
    if (dive.hasAttribute("data-live")) {
      paint();
      return;
    }
    for (const { element, words } of layers) {
      element.removeAttribute("style");
      words.removeAttribute("style");
    }
  };

  calm.addEventListener("change", choose);
  window.addEventListener("resize", choose);
  let waiting = false;
  window.addEventListener("scroll", () => {
    if (waiting) return;
    waiting = true;
    requestAnimationFrame(() => {
      waiting = false;
      paint();
    });
  }, { passive: true });
  choose();
};
