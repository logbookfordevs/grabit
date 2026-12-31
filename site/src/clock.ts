import { clock, CUES, stamp, stillName } from "@/data";
import { $, image } from "@/dom";

const START = 135;
const LENGTH = 10;

export const setUpClock = (): void => {
  const range = $<HTMLInputElement>("#clock-range");
  const still = $<HTMLImageElement>("#clock-still");
  const times = Array.from({ length: LENGTH }, (_, i) => (i ? START + i - 0.042 : START));
  const cues = CUES.filter((cue) => cue.end > START);
  const path = (time: number) => `/film/clock/${stillName(time)}.webp`;

  const thumbs = times.map((time) => {
    const img = image("");
    img.loading = "lazy";
    img.src = path(time);

    return img;
  });
  $("#clock-stills").append(...thumbs);

  const blocks = cues.map((cue) => {
    const block = document.createElement("span");
    block.textContent = cue.text;
    block.style.cssText = `left:${(cue.start - START) * LENGTH}%;width:${(cue.end - cue.start) * LENGTH}%`;

    return block;
  });
  $("#clock-cues").append(...blocks);

  const show = (): void => {
    const at = range.valueAsNumber;
    const near = times.findLast((time) => time <= at + 0.001) ?? START;
    const index = cues.findIndex((cue) => at >= cue.start - 0.001 && at <= cue.end);
    const cue = cues[index];

    range.setAttribute("aria-valuetext", clock(at, 1));
    $("#clock-line").style.insetInlineStart = `${(at - START) * LENGTH}%`;
    $("#clock-now").textContent = clock(at, 1);
    $("#clock-file").textContent = `${stillName(near)}.jpg`;
    $("#clock-cue").innerText = cue ? `${stamp(cue.start)} --> ${stamp(cue.end)}\n${cue.text.replaceAll("\n", " ")}` : "Nobody is speaking";
    blocks.forEach((block, i) => block.toggleAttribute("data-on", i === index));
    if (!still.src.endsWith(path(near))) still.src = path(near);
  };

  range.addEventListener("input", show);
  show();
};
