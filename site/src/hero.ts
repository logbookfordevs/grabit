import { clock } from "@/data";
import { $, image } from "@/dom";
import light from "@/light.json";

export const setUpHero = (): void => {
  const hero = $(".hero");
  const frame = $<HTMLImageElement>("#hero-frame");
  const range = $<HTMLInputElement>("#strip-range");
  const theme = $<HTMLMetaElement>('meta[name="theme-color"]');
  const cells = light.map(({ id }) => image(`/film/strip/${id}.webp`));
  const full = new Map<string, HTMLImageElement>();
  $("#strip-cells").append(...cells);

  const load = (id: string): HTMLImageElement => {
    const known = full.get(id) ?? image(`/film/hero/${id}.webp`);
    full.set(id, known);

    return known;
  };

  const show = async (moved: boolean): Promise<void> => {
    const index = range.valueAsNumber;
    const pick = light[index];
    if (!pick) return;

    cells.forEach((cell, i) => cell.toggleAttribute("data-on", i === index));
    range.setAttribute("aria-valuetext", clock(pick.t));
    if (!moved) return;

    await load(pick.id).decode().catch(() => undefined);
    if (range.valueAsNumber !== index) return;

    frame.src = `/film/hero/${pick.id}.webp`;
    frame.alt = `Sintel at ${clock(pick.t)}`;
    hero.style.setProperty("--ground", pick.ground);
    hero.style.setProperty("--ink", pick.ink);
    theme.content = pick.ground;
  };

  // The chosen cell is wider than the rest, so the pointer is matched to cells, not to an even scale.
  const follow = (event: PointerEvent): void => {
    const shown = cells.filter((cell) => cell.offsetWidth > 0);
    const hit = shown.find((cell) => event.clientX <= cell.getBoundingClientRect().right) ?? shown.at(-1);
    const index = hit ? cells.indexOf(hit) : -1;
    if (index < 0 || index === range.valueAsNumber) return;
    range.valueAsNumber = index;
    void show(true);
  };

  const strip = $("#strip");
  let dragging = false;
  range.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    range.focus({ preventScroll: true });
    range.setPointerCapture(event.pointerId);
    dragging = true;
    follow(event);
  });
  range.addEventListener("pointermove", (event) => {
    if (dragging || event.pointerType === "mouse") follow(event);
  });
  for (const type of ["pointerup", "pointercancel"] as const) range.addEventListener(type, () => { dragging = false; });
  range.addEventListener("input", () => void show(true));
  strip.addEventListener("pointerenter", () => light.forEach(({ id }) => load(id)), { once: true });
  range.addEventListener("focus", () => light.forEach(({ id }) => load(id)), { once: true });

  void show(false);
};
