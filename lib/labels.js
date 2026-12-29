// A 3x5 font for timestamps, because many ffmpeg builds (Homebrew's included) lack drawtext.
const GLYPHS = {
  0: "111101101101111",
  1: "010110010010111",
  2: "111001111100111",
  3: "111001111001111",
  4: "101101111001001",
  5: "111100111001111",
  6: "111100111101111",
  7: "111001001001001",
  8: "111101111101111",
  9: "111101111001111",
  ":": "000010000010000",
  ".": "000000000000010",
};

function cellTime(seconds) {
  const hundredths = Math.round(seconds * 100);
  const h = Math.floor(hundredths / 360000);
  const m = Math.floor(hundredths / 6000) % 60;
  const s = ((hundredths % 6000) / 100).toFixed(2).padStart(5, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

function drawText(canvas, width, text, left, top, scale) {
  [...text].forEach((char, index) => {
    [...GLYPHS[char]].forEach((bit, pixel) => {
      if (bit !== "1") {
        return;
      }
      const x = left + (index * 4 + (pixel % 3)) * scale;
      const y = top + Math.floor(pixel / 3) * scale;
      for (let dy = 0; dy < scale; dy += 1) {
        for (let dx = 0; dx < scale && x + dx < width; dx += 1) {
          canvas.fill(255, ((y + dy) * width + x + dx) * 4, ((y + dy) * width + x + dx + 1) * 4);
        }
      }
    });
  });
}

module.exports = { cellTime, drawText };
