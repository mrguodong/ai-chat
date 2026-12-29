import { describe, expect, it } from "vitest";
import { deriveTitle } from "./title";

const FAMILY = "👨‍👩‍👧"; // one visible character made of several code points joined by ZWJ

describe("deriveTitle", () => {
  it("returns a short message unchanged", () => {
    expect(deriveTitle("旅行の計画を立てたい")).toBe("旅行の計画を立てたい");
  });

  it("keeps a message of exactly 30 characters without an ellipsis (boundary)", () => {
    const message = "あ".repeat(30);

    expect(deriveTitle(message)).toBe(message);
  });

  it("cuts a message of 31 characters to the first 30 and adds an ellipsis (boundary)", () => {
    expect(deriveTitle("あ".repeat(31))).toBe(`${"あ".repeat(30)}…`);
  });

  it("uses only the beginning of a long message", () => {
    const title = deriveTitle(`${"a".repeat(30)}THE-REST-IS-DROPPED`);

    expect(title).toBe(`${"a".repeat(30)}…`);
  });

  it("collapses newlines, tabs and repeated spaces into single spaces and trims the ends", () => {
    expect(deriveTitle("  Hello\n\n  world\t\tagain  ")).toBe("Hello world again");
  });

  it("treats full-width spaces as whitespace too", () => {
    expect(deriveTitle("　こんにちは　　世界　")).toBe("こんにちは 世界");
  });

  it("counts after collapsing whitespace, so padding does not eat into the 30 characters", () => {
    const message = `${"a".repeat(10)}\n\n\n\n\n\n\n\n${"b".repeat(19)}`; // collapses to 10 + 1 + 19 = 30

    expect(deriveTitle(message)).toBe(`${"a".repeat(10)} ${"b".repeat(19)}`);
  });

  it("never splits an emoji", () => {
    expect(deriveTitle("😀".repeat(40))).toBe(`${"😀".repeat(30)}…`);
  });

  it("never splits a multi-code-point emoji sequence at the cut", () => {
    const message = `${"a".repeat(29)}${FAMILY}tail`; // the family emoji is the 30th character

    expect(deriveTitle(message)).toBe(`${"a".repeat(29)}${FAMILY}…`);
  });

  it.each([
    ["an empty string", ""],
    ["only spaces", "   "],
    ["only newlines and tabs", "\n\t\n"],
  ])("returns null for %s", (_label, message) => {
    expect(deriveTitle(message)).toBeNull();
  });

  it("honours a custom maximum length", () => {
    expect(deriveTitle("abcdef", 3)).toBe("abc…");
    expect(deriveTitle("abc", 3)).toBe("abc");
  });

  it.each([0, -1, 1.5, Number.NaN])("rejects an invalid maximum length (%s)", (max) => {
    expect(() => deriveTitle("abc", max)).toThrow(RangeError);
  });
});
