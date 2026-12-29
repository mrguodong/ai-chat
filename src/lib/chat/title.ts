const DEFAULT_MAX_LENGTH = 30;

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * A conversation title taken from the beginning of a message: whitespace runs
 * (including newlines) collapse to one space and the text is cut to `maxLength`
 * user-perceived characters (an emoji is one character), with "…" when cut.
 * Returns null when nothing is left after trimming.
 */
export function deriveTitle(message: string, maxLength: number = DEFAULT_MAX_LENGTH): string | null {
  if (!Number.isInteger(maxLength) || maxLength < 1) {
    throw new RangeError("maxLength must be a positive integer");
  }

  const text = message.replace(/\s+/g, " ").trim();
  if (text.length === 0) {
    return null;
  }

  const characters = Array.from(segmenter.segment(text), (part) => part.segment);
  if (characters.length <= maxLength) {
    return text;
  }
  return `${characters.slice(0, maxLength).join("")}…`;
}
