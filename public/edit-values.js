// Keep original ordering when a selection is toggled back to its saved values.
// New entries use a stable order so edit history cannot create false changes.
export function preserveOrder(values, original, key = value => value) {
  if (!Array.isArray(values) || !Array.isArray(original)) return values;
  const positions = new Map(original.map((value, index) => [key(value), index]));
  return [...values].sort((a, b) => {
    const left = positions.get(key(a)), right = positions.get(key(b));
    if (left !== undefined || right !== undefined) return (left ?? Infinity) - (right ?? Infinity);
    const leftKey = String(key(a)), rightKey = String(key(b));
    return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
  });
}
