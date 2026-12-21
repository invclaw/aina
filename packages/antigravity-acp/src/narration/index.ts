const NARRATION_PREFIXES = ["I will", "I'll", "I’ll"];

export function isNarration(text: string): boolean {
  const lines = text.split("\n").filter((l) => l.trim().length > 0);
  if (lines.length === 0) return false;
  return lines.every((l) => {
    const line = l.replace(/^\s+/, "");
    return NARRATION_PREFIXES.some((p) => line.startsWith(p));
  });
}

export function filterNarration(parts: string[]): string | null {
  const text = parts.filter((p) => !isNarration(p)).join("\n");
  return text.length > 0 ? text : null;
}
