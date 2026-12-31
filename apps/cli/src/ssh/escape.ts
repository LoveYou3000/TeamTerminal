/**
 * ssh 风格的转义序列：新行开头（刚按过回车，或会话刚开始）输入的 `~` 不直接发给远端，
 * 等下一个字符再决定：
 *
 *   ~.   断开连接
 *   ~?   显示转义帮助
 *   ~~   发送一个 ~
 *   ~x   其他情况原样发送 ~ 和 x
 *
 * 哪些输入算「行首」：终端自动回复的查询响应（光标位置 `\x1b[1;1R`、设备属性 `\x1b[?62;c`、
 * OSC 回复等）也会出现在 stdin 里，它们不是用户敲的字符，不能把行首状态冲掉；用户按的方向键、
 * F1 等 CSI / SS3 序列同理。带括号粘贴（`\x1b[200~` … `\x1b[201~`）里的内容按普通输入处理，
 * 所以粘贴 "~." 也会生效。
 *
 * 所有字节（包括转义序列）都原样转发给远端，这里只决定怎么识别 `~`。
 */

const ESC = 0x1b;
const BEL = 0x07;
const TILDE = 0x7e;
const DOT = 0x2e;
const QUESTION = 0x3f;
const CR = 0x0d;
const LF = 0x0a;

type SequenceState =
  /** 不在转义序列里。 */
  | "none"
  /** 收到了 ESC，等下一个字节判断序列类型。 */
  | "esc"
  /** CSI：ESC [ … 直到 0x40–0x7e 的终结字节。 */
  | "csi"
  /** OSC：ESC ] … 直到 BEL 或 ST（ESC \）。 */
  | "osc"
  /** OSC 里收到了 ESC，看下一个是不是 \（ST）。 */
  | "oscEsc"
  /** DCS / APC / PM / SOS：以 ST 结尾。 */
  | "string"
  /** 字符串类序列里收到了 ESC。 */
  | "stringEsc"
  /** SS3：ESC O + 一个字节（应用模式的方向键、F1–F4）。 */
  | "ss3";

export interface EscapeResult {
  /** 要发给远端的数据。 */
  data: Uint8Array;
  action?: "disconnect" | "help";
}

export class EscapeFilter {
  /** 当前是否在行首（用户刚按过回车，或会话刚开始）。 */
  private atLineStart = true;
  private pendingTilde = false;
  private sequence: SequenceState = "none";

  feed(chunk: Uint8Array): EscapeResult {
    const out: number[] = [];
    let disconnect = false;
    let help = false;
    for (const byte of chunk) {
      if (disconnect) {
        break;
      }

      // 转义序列（终端响应、方向键、粘贴标记）：原样转发，不影响行首状态
      if (this.sequence !== "none") {
        out.push(byte);
        this.consumeSequenceByte(byte);
        continue;
      }
      if (byte === ESC) {
        out.push(byte);
        this.sequence = "esc";
        continue;
      }

      if (this.pendingTilde) {
        this.pendingTilde = false;
        if (byte === DOT) {
          disconnect = true;
          break;
        }
        if (byte === QUESTION) {
          help = true;
          this.atLineStart = true;
          continue;
        }
        if (byte === TILDE) {
          out.push(TILDE);
          this.atLineStart = false;
          continue;
        }
        out.push(TILDE, byte);
        this.atLineStart = byte === CR || byte === LF;
        continue;
      }
      if (this.atLineStart && byte === TILDE) {
        this.pendingTilde = true;
        continue;
      }
      out.push(byte);
      this.atLineStart = byte === CR || byte === LF;
    }
    return {
      data: Uint8Array.from(out),
      action: disconnect ? "disconnect" : help ? "help" : undefined,
    };
  }

  private consumeSequenceByte(byte: number): void {
    switch (this.sequence) {
      case "esc":
        if (byte === 0x5b /* [ */) {
          this.sequence = "csi";
        } else if (byte === 0x5d /* ] */) {
          this.sequence = "osc";
        } else if (byte === 0x4f /* O */) {
          this.sequence = "ss3";
        } else if (byte === 0x50 || byte === 0x5e || byte === 0x5f || byte === 0x58 /* P ^ _ X */) {
          this.sequence = "string";
        } else if (byte === ESC) {
          // 连续两个 ESC：还是等下一个字节
        } else {
          // Alt+字符：算用户输入，不在行首了
          this.sequence = "none";
          this.atLineStart = false;
        }
        break;
      case "csi":
        // 参数和中间字节 0x20–0x3f，终结字节 0x40–0x7e
        if (byte >= 0x40 && byte <= 0x7e) {
          this.sequence = "none";
        }
        break;
      case "osc":
        if (byte === BEL) {
          this.sequence = "none";
        } else if (byte === ESC) {
          this.sequence = "oscEsc";
        }
        break;
      case "oscEsc":
        this.sequence = byte === 0x5c /* \ */ ? "none" : "osc";
        break;
      case "string":
        if (byte === ESC) {
          this.sequence = "stringEsc";
        }
        break;
      case "stringEsc":
        if (byte === 0x5c /* \ */) {
          this.sequence = "none";
        } else if (byte === ESC) {
          this.sequence = "stringEsc";
        } else {
          this.sequence = "string";
        }
        break;
      case "ss3":
        this.sequence = "none";
        break;
      case "none":
        break;
    }
  }
}
