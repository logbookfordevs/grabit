import { $, setCommand } from "@/dom";

const timers = new WeakMap<HTMLElement, number>();

export const copyFrom = async (button: HTMLElement, text: string, label: HTMLElement = button): Promise<void> => {
  label.dataset.label ??= label.textContent ?? "";
  let message = "Copied";
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    message = "Copy failed";
  }

  label.style.minInlineSize = `${label.offsetWidth}px`;
  label.textContent = message;
  $("#status").textContent = message === "Copied" ? `Copied: ${text}` : "Could not copy. Select the command and copy it by hand.";

  window.clearTimeout(timers.get(button));
  timers.set(button, window.setTimeout(() => {
    label.textContent = label.dataset.label ?? "";
  }, 1800));
};

export const setUpCopy = (): void => {
  document.querySelectorAll(".command code, #recipes code, .json b, .hero-action code").forEach((code) => setCommand(code, code.textContent ?? ""));

  document.querySelectorAll<HTMLElement>("[data-copy]").forEach((button) => {
    button.addEventListener("click", () => void copyFrom(button, button.dataset.copy ?? ""));
  });

  document.querySelectorAll<HTMLLIElement>("#recipes li").forEach((row) => {
    const command = row.querySelector("code")?.textContent ?? "";
    const button = document.createElement("button");
    const label = document.createElement("span");
    button.type = "button";
    label.textContent = "Copy";
    button.append(...row.childNodes, label);
    row.append(button);
    button.addEventListener("click", () => void copyFrom(button, command, label));
  });
};
