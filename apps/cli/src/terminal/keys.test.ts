import { describe, expect, test } from "bun:test";
import type { Key } from "node:readline";
import { toAction } from "./keys";

function key(name: string | undefined, extra: Partial<Key> = {}): Key {
  return { name, ctrl: false, meta: false, shift: false, ...extra };
}

describe("toAction", () => {
  test("普通字符是插入，大小写、空格、中文都按原文插入", () => {
    expect(toAction("l", key("l"))).toEqual({ type: "insert", text: "l" });
    expect(toAction("A", key("a", { shift: true }))).toEqual({ type: "insert", text: "A" });
    expect(toAction(" ", key("space"))).toEqual({ type: "insert", text: " " });
    expect(toAction("中", key(undefined))).toEqual({ type: "insert", text: "中" });
    expect(toAction("5", key("5"))).toEqual({ type: "insert", text: "5" });
  });

  test("回车、Tab、退格、方向键", () => {
    expect(toAction("\n", key("enter"))).toEqual({ type: "submit" });
    expect(toAction("\r", key("return"))).toEqual({ type: "submit" });
    expect(toAction("\t", key("tab"))).toEqual({ type: "complete" });
    expect(toAction("\t", key("tab", { shift: true }))).toEqual({ type: "complete" });
    expect(toAction("^?", key("backspace"))).toEqual({ type: "backspace" });
    expect(toAction(undefined, key("delete"))).toEqual({ type: "delete" });
    expect(toAction(undefined, key("left"))).toEqual({ type: "left" });
    expect(toAction(undefined, key("right"))).toEqual({ type: "right" });
    expect(toAction(undefined, key("up"))).toEqual({ type: "historyPrev" });
    expect(toAction(undefined, key("down"))).toEqual({ type: "historyNext" });
    expect(toAction(undefined, key("home"))).toEqual({ type: "home" });
    expect(toAction(undefined, key("end"))).toEqual({ type: "end" });
  });

  test("Ctrl 组合键", () => {
    expect(toAction("\x03", key("c", { ctrl: true }))).toEqual({ type: "interrupt" });
    expect(toAction("\x04", key("d", { ctrl: true }))).toEqual({ type: "eof" });
    expect(toAction("\x0c", key("l", { ctrl: true }))).toEqual({ type: "clearScreen" });
    expect(toAction("\x15", key("u", { ctrl: true }))).toEqual({ type: "deleteToStart" });
    expect(toAction("\x0b", key("k", { ctrl: true }))).toEqual({ type: "deleteToEnd" });
    expect(toAction("\x17", key("w", { ctrl: true }))).toEqual({ type: "deleteWordLeft" });
    expect(toAction("\x01", key("a", { ctrl: true }))).toEqual({ type: "home" });
    expect(toAction("\x05", key("e", { ctrl: true }))).toEqual({ type: "end" });
    expect(toAction("\x08", key("h", { ctrl: true }))).toEqual({ type: "backspace" });
    expect(toAction("\x0a", key("j", { ctrl: true }))).toEqual({ type: "submit" });
  });

  test("Alt 组合、功能键和没有对应动作的键返回 null", () => {
    expect(toAction(undefined, key("x", { meta: true }))).toBeNull();
    expect(toAction("\x1bOP", key("f1"))).toBeNull();
    expect(toAction(undefined, key("pageup"))).toBeNull();
    expect(toAction(undefined, key("escape"))).toBeNull();
    expect(toAction("\x1a", key("z", { ctrl: true }))).toBeNull();
    expect(toAction(undefined, key(undefined))).toBeNull();
  });
});
