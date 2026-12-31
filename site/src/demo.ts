import { copyFrom } from "@/copy";
import { clock, cuesBetween, stamp, stillName } from "@/data";
import { $, clamp, image, setCommand } from "@/dom";
import peaks from "@/peaks.json";

const FIRST = 104;
const LAST = 147;
const SHORTEST = 3;
const TITLE = "Sintel - Open Movie by Blender Foundation";

type Mode = "mp3" | "mp4" | "srt" | "jpg";

const FLAGS: Record<Mode, string> = { mp3: "", mp4: " --mp4", srt: " --captions-only", jpg: " --frames 1 --sheet" };

const label = (seconds: number): string => `${Math.floor(seconds / 60)}m${String(seconds % 60).padStart(2, "0")}s`;

const drawWave = (canvas: HTMLCanvasElement, from: number, to: number, bars: number, played: number): void => {
  const ratio = Math.min(2, window.devicePixelRatio);
  const { clientWidth, clientHeight } = canvas;
  if (!clientWidth) return;
  canvas.width = clientWidth * ratio;
  canvas.height = clientHeight * ratio;

  const context = canvas.getContext("2d");
  if (!context) return;
  const step = canvas.width / bars;
  const perSecond = peaks.length / (LAST - FIRST);

  for (let bar = 0; bar < bars; bar += 1) {
    const at = from + ((to - from) * bar) / bars;
    const begin = Math.floor((at - FIRST) * perSecond);
    const width = Math.max(1, Math.ceil(((to - from) / bars) * perSecond));
    const peak = Math.max(...peaks.slice(begin, begin + width), 0) / 100;
    const height = Math.max(2 * ratio, Math.sqrt(peak) * canvas.height * 0.82);
    context.fillStyle = at < played ? "oklch(0.6 0.18 38)" : "oklch(0.86 0.05 65)";
    context.fillRect(bar * step, (canvas.height - height) / 2, step * 0.62, height);
  }
};

export const setUpDemo = (): void => {
  const stage = $("#stage");
  const video = $<HTMLVideoElement>("#scene");
  const play = $<HTMLButtonElement>("#play");
  const cutter = $("#cutter");
  const handles = { from: $("#from"), to: $("#to") };
  const wave = $<HTMLCanvasElement>("#wave");
  const srt = $("#srt");
  const stills = $("#stills");
  const head = $("#head");
  let from = 135;
  let to = 145;
  let mode: Mode = "mp4";

  $("#cutter-cells").append(...Array.from({ length: 22 }, (_, i) => image(`/film/scene/${105 + i * 2}.webp`)));

  const place = (seconds: number): string => `${((seconds - FIRST) / (LAST - FIRST)) * 100}%`;
  const now = (): number => video.currentTime + FIRST;

  const renderStills = (): void => {
    const count = to - from + 1;
    const { clientWidth: width, clientHeight: height } = stage;
    const fits = (columns: number) => Math.ceil(count / columns) * ((width / columns) * (170 / 400) + 4) <= height;
    let columns = 1;
    while (columns < 12 && !fits(columns)) columns += 1;
    stills.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
    stills.toggleAttribute("data-many", width / columns < 120);
    stills.replaceChildren(...Array.from({ length: count }, (_, i) => {
      const figure = document.createElement("figure");
      const caption = document.createElement("figcaption");
      caption.textContent = clock(i ? from + i - 0.042 : from, 2);
      figure.append(image(`/film/scene/${clamp(from + i, FIRST + 1, LAST)}.webp`), caption);

      return figure;
    }));
  };

  const renderSubtitles = (): void => {
    const cues = cuesBetween(from, to);
    srt.replaceChildren(...cues.map((cue, i) => {
      const block = document.createElement("span");
      block.dataset.start = String(cue.start);
      block.dataset.end = String(cue.end);
      block.textContent = `${i + 1}\n${stamp(cue.start)} --> ${stamp(cue.end)}\n${cue.text}\n\n`;

      return block;
    }));
    if (!cues.length) srt.textContent = "Nobody speaks in this part. Drag a handle to include a line.";
  };

  const renderResult = (): void => {
    if (mode === "mp3") drawWave(wave, from, to, Math.round(clamp(wave.clientWidth / 9, 40, 160)), now());
    if (mode === "srt") renderSubtitles();
    if (mode === "jpg") renderStills();
  };

  const command = (): string => `grabit https://youtu.be/eRsGyueVLvQ --section ${clock(from)}-${clock(to)}${FLAGS[mode]}`;

  const fileText = (): string => {
    const part = `(${label(from)}-${label(to)})`;
    if (mode !== "jpg") return `${TITLE} ${part}.${mode}`;
    const count = to - from + 1;

    return `${count} stills, ${stillName(from)}.jpg to ${stillName(to - 0.042)}.jpg, and ${count > 36 ? "two sheets" : "a sheet"} with all of them`;
  };

  const render = (): void => {
    handles.from.style.insetInlineStart = place(from);
    handles.to.style.insetInlineStart = place(to);
    $("#window").style.cssText = `left:${place(from)};right:calc(100% - ${place(to)})`;
    $("#out-left").style.width = place(from);
    $("#out-right").style.width = `calc(100% - ${place(to)})`;

    for (const [key, value, low, high] of [["from", from, FIRST, to - SHORTEST], ["to", to, from + SHORTEST, LAST]] as const) {
      handles[key].setAttribute("aria-valuemin", String(low));
      handles[key].setAttribute("aria-valuemax", String(high));
      handles[key].setAttribute("aria-valuenow", String(value));
      handles[key].setAttribute("aria-valuetext", clock(value));
    }

    $("#range-text").textContent = `${clock(from)} to ${clock(to)}`;
    setCommand($("#demo-command"), command());
    $("#demo-file").textContent = fileText();
    $("#mini-srt").textContent = cuesBetween(from, to).at(-1)?.text.replaceAll("\n", " ") ?? "No speech";
    drawWave($<HTMLCanvasElement>("#mini-wave"), from, to, 24, 0);
    renderResult();
  };

  const seek = (seconds: number): void => {
    video.currentTime = clamp(seconds - FIRST, 0, LAST - FIRST - 0.05);
  };

  const setPart = (nextFrom: number, nextTo: number, look: number): void => {
    if (nextFrom === from && nextTo === to) return;
    from = nextFrom;
    to = nextTo;
    video.pause();
    seek(look);
    render();
  };

  const moveFrom = (value: number) => {
    const next = clamp(Math.round(value), FIRST, to - SHORTEST);
    setPart(next, to, next);
  };
  const moveTo = (value: number) => {
    const next = clamp(Math.round(value), from + SHORTEST, LAST);
    setPart(from, next, next);
  };

  const drag = (element: HTMLElement, move: (seconds: number, grabbed: { from: number; to: number; offset: number }) => void): void => {
    element.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      element.setPointerCapture(event.pointerId);
      if (element.tabIndex >= 0) element.focus({ preventScroll: true });
      const box = cutter.getBoundingClientRect();
      const read = (x: number) => FIRST + ((x - box.left) / box.width) * (LAST - FIRST);
      const grabbed = { from, to, offset: read(event.clientX) };
      const follow = (next: PointerEvent) => move(read(next.clientX), grabbed);
      const stop = () => {
        element.removeEventListener("pointermove", follow);
        element.removeEventListener("pointerup", stop);
        element.removeEventListener("pointercancel", stop);
      };
      element.addEventListener("pointermove", follow);
      element.addEventListener("pointerup", stop);
      element.addEventListener("pointercancel", stop);
    });
  };

  drag(handles.from, moveFrom);
  drag(handles.to, moveTo);
  drag($("#window"), (seconds, grabbed) => {
    const length = grabbed.to - grabbed.from;
    const next = clamp(Math.round(grabbed.from + seconds - grabbed.offset), FIRST, LAST - length);
    setPart(next, next + length, next);
  });

  for (const [handle, move, read] of [[handles.from, moveFrom, () => from], [handles.to, moveTo, () => to]] as const) {
    handle.addEventListener("keydown", (event) => {
      const steps: Record<string, number> = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -5, PageUp: 5, Home: -99, End: 99 };
      const step = steps[event.key];
      if (step === undefined) return;
      event.preventDefault();
      move(read() + step);
    });
  }

  $("#keep").addEventListener("change", (event) => {
    mode = (event.target as HTMLInputElement).value as Mode;
    stage.dataset.mode = mode;
    render();
  });

  const showTime = (): void => {
    const at = now();
    head.style.insetInlineStart = place(clamp(at, from, to));
    if (mode === "mp3") renderResult();
    if (mode === "srt") {
      srt.querySelectorAll<HTMLElement>("span").forEach((block) => {
        const on = !video.paused && at >= Number(block.dataset.start) && at < Number(block.dataset.end);
        if (on && !block.hasAttribute("data-on")) srt.scrollTo({ top: block.offsetTop - srt.clientHeight / 3 });
        block.toggleAttribute("data-on", on);
      });
    }
  };

  const tick = (): void => {
    if (video.paused) return;
    if (now() >= to) {
      video.pause();
      seek(from);
      return;
    }
    showTime();
    requestAnimationFrame(tick);
  };

  play.addEventListener("click", () => {
    if (!video.paused) {
      video.pause();
      return;
    }
    if (now() < from || now() >= to - 0.2) seek(from);
    video.play().catch(() => {
      $("#status").textContent = "The scene could not play. Try again.";
    });
  });
  video.addEventListener("play", () => {
    play.textContent = "Pause";
    head.style.opacity = "1";
    tick();
  });
  video.addEventListener("pause", () => {
    play.textContent = "Play this part";
    showTime();
  });

  new IntersectionObserver(([entry]) => {
    if (entry && !entry.isIntersecting) video.pause();
  }).observe(stage);

  $("#demo-copy").addEventListener("click", (event) => void copyFrom(event.currentTarget as HTMLElement, command()));
  new ResizeObserver(render).observe(stage);
  video.addEventListener("loadedmetadata", () => seek(142), { once: true });
  render();
};
