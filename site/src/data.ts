export type Cue = { start: number; end: number; text: string };

// Captions grabit saved for this scene, times as in the film.
export const CUES: Cue[] = [
  { start: 107.25, end: 110.5, text: "This blade has a dark past." },
  { start: 111.8, end: 115.8, text: "It has shed much innocent blood." },
  { start: 118, end: 121.45, text: "You're a fool for traveling alone,\nso completely unprepared." },
  { start: 121.75, end: 124.8, text: "You're lucky your blood's still flowing." },
  { start: 125.25, end: 126.3, text: "Thank you." },
  { start: 127.5, end: 129, text: "So..." },
  { start: 129.4, end: 133.8, text: "What brings you to\nthe land of the gatekeepers?" },
  { start: 135, end: 137.5, text: "I'm searching for someone." },
  { start: 138, end: 142.2, text: "Someone very dear?\nA kindred spirit?" },
  { start: 143.4, end: 145, text: "A dragon." },
];

// `--frames changes` on 1:44-2:27, with the crop focus for each still.
export const CHANGES: { time: string; at: number; alt: string }[] = [
  { time: "104.000", at: 32, alt: "A dim fire seen from above" },
  { time: "109.375", at: 38, alt: "An old man lifts a long blade" },
  { time: "115.875", at: 28, alt: "They sit across a small fire" },
  { time: "118.167", at: 58, alt: "The woman looks up" },
  { time: "120.083", at: 62, alt: "The man ladles soup" },
  { time: "123.167", at: 30, alt: "She reaches for a bowl" },
  { time: "126.375", at: 58, alt: "The whole tent, lit by the fire" },
  { time: "131.042", at: 42, alt: "Her face, lit from below" },
  { time: "134.083", at: 50, alt: "Her reflection in the bowl" },
  { time: "138.167", at: 52, alt: "The man leans closer" },
  { time: "141.042", at: 46, alt: "Her answer, in close-up" },
];

export const clock = (seconds: number, digits = 0): string => {
  const units = 10 ** digits;
  const total = Math.round(seconds * units) / units;
  const minutes = Math.floor(total / 60);

  return `${minutes}:${(total - minutes * 60).toFixed(digits).padStart(digits ? digits + 3 : 2, "0")}`;
};

export const stamp = (seconds: number): string => {
  const ms = Math.round(seconds * 1000);
  const two = (value: number) => String(value).padStart(2, "0");

  return `${two(Math.floor(ms / 3600000))}:${two(Math.floor(ms / 60000) % 60)}:${two(Math.floor(ms / 1000) % 60)},${String(ms % 1000).padStart(3, "0")}`;
};

export const stillName = (seconds: number): string => `t${seconds.toFixed(3).padStart(10, "0")}`;

// Same rule as the CLI: keep cues that touch the section and trim them to it.
export const cuesBetween = (start: number, end: number): Cue[] =>
  CUES.filter((cue) => cue.end > start && cue.start < end).map((cue) => ({
    ...cue,
    start: Math.max(cue.start, start),
    end: Math.min(cue.end, end),
  }));
