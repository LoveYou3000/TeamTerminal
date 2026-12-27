/** xterm 实例的创建与尺寸计算。 */

import { FitAddon } from "@xterm/addon-fit";
import { type ITheme, Terminal } from "@xterm/xterm";

/** 终端配色（深色），背景色与 styles.css 的 --tt-term-bg 一致。 */
const TERM_BG = "#0d1117";
const XTERM_THEME: ITheme = {
  background: TERM_BG,
  foreground: "#c9d1d9",
  cursor: "#58a6ff",
  cursorAccent: TERM_BG,
  selectionBackground: "rgba(56, 139, 253, 0.4)",
  black: "#484f58",
  red: "#ff7b72",
  green: "#7ee787",
  yellow: "#e3b341",
  blue: "#79c0ff",
  magenta: "#d2a8ff",
  cyan: "#56d4dd",
  white: "#b1bac4",
  brightBlack: "#6e7681",
  brightRed: "#ffa197",
  brightGreen: "#56d364",
  brightYellow: "#e3b341",
  brightBlue: "#a5d6ff",
  brightMagenta: "#dcbdfb",
  brightCyan: "#b3f0ff",
  brightWhite: "#f0f6fc",
};

/**
 * 让终端填满容器。FitAddon 按小数行高算行数，而渲染时每行像素会取整，
 * 实际高度可能比容器多出几像素，放不下时逐行回退。
 */
export function fitToHost(term: Terminal, fit: FitAddon, host: HTMLElement): void {
  fit.fit();
  const element = term.element;
  if (!element) {
    return;
  }
  const style = getComputedStyle(host);
  const available =
    host.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  for (let attempt = 0; attempt < 4 && term.rows > 1; attempt += 1) {
    if (element.getBoundingClientRect().height <= available) {
      break;
    }
    term.resize(term.cols, term.rows - 1);
  }
}

/** 创建带 FitAddon 的终端实例；还没 open，由调用方决定挂到哪里。 */
export function createTerminal(): { term: Terminal; fit: FitAddon } {
  const term = new Terminal({
    cursorBlink: true,
    fontFamily:
      "'JetBrains Mono', 'SF Mono', 'SFMono-Regular', Menlo, Consolas, 'Liberation Mono', monospace",
    fontSize: 13,
    scrollback: 5000,
    theme: XTERM_THEME,
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  return { term, fit };
}
