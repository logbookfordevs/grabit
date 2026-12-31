import { CHANGES, clock, stillName } from "@/data";
import { $, image } from "@/dom";

const END = 147;

export const setUpChanges = (): void => {
  const shots = CHANGES.map(({ time, at, alt }, i) => {
    const start = Number(time);
    const shot = document.createElement("li");
    const name = document.createElement("span");
    const img = image("", alt);
    img.loading = "lazy";
    img.src = `/film/changes/${stillName(start)}.webp`;
    shot.style.setProperty("--span", (Number(CHANGES[i + 1]?.time ?? END) - start).toFixed(3));
    shot.style.setProperty("--at", `${at}%`);
    name.textContent = clock(start);
    shot.append(img, name);

    return shot;
  });

  $("#shots").append(...shots);
};
