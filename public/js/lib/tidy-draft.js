// Small clean-ups for recipes read from websites.
const line = (t) => String(t ?? '')
  .replace(/\(\(([^()]*)\)\)/g, '($1)') // "((Note 1))"
  .replace(/\(\s*[,;]\s*/g, '(') // "(, full fat)"
  .replace(/\(\s*\)/g, '')
  .replace(/\s+([,;)])/g, '$1')
  .replace(/\s{2,}/g, ' ')
  .trim();

export function tidyDraft(d) {
  return { ...d, ingredients: (d.ingredients || []).map(line).filter(Boolean), instructions: (d.instructions || []).map(line).filter(Boolean) };
}
