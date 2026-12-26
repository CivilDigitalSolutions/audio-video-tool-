const MIN_LINE_CONFIDENCE = 60;

/** Drops the specks and stray symbols that text recognition reports on ordinary pictures. */
export function keepLine(text: string, confidence: number): boolean {
  const letters = text.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
  const solid = text.replace(/\s/g, '').length;
  return confidence >= MIN_LINE_CONFIDENCE && letters >= 3 && letters / solid > 0.6;
}
