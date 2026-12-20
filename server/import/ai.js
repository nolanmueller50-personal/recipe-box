// Optional: use Claude to read recipe photos (including handwriting) and messy
// web pages. Enabled only when ANTHROPIC_API_KEY is set; otherwise the app
// falls back to the free built-in text recognition.
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';

const MODEL = process.env.CLAUDE_MODEL || 'claude-opus-5-5';

const RecipeSchema = z.object({
  found: z.boolean().describe('false if there is no recipe in the input'),
  title: z.string(),
  description: z.string().describe('One or two sentences, or empty'),
  servings: z.string().describe('e.g. "4" or "24 cookies", or empty'),
  prep_minutes: z.number().int().nullable(),
  cook_minutes: z.number().int().nullable(),
  total_minutes: z.number().int().nullable(),
  ingredients: z.array(z.string()).describe('One ingredient per item, exactly as written (quantity, unit, item). Section headings end with a colon, e.g. "For the frosting:"'),
  instructions: z.array(z.string()).describe('One step per item, without step numbers. Section headings end with a colon.'),
  notes: z.string().describe('Tips or notes written on the recipe, or empty'),
  suggested_categories: z.array(z.string()).describe('1-3 short categories such as Dessert, Main Dishes, Breakfast'),
});

const INSTRUCTIONS = `You extract recipes for a home cook's personal recipe box.
Copy ingredient amounts and wording faithfully; do not invent or "improve" anything.
If text is handwritten or hard to read, give your best reading.
Leave out ads, life stories, and anything that is not part of the recipe itself.
Use plain text with no markdown. Use ascii fractions like 1/2.`;

let client = null;

export function aiEnabled() {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

function getClient() {
  if (!client) client = new Anthropic();
  return client;
}

async function extract(content) {
  const response = await getClient().beta.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low', format: betaZodOutputFormat(RecipeSchema) },
    system: INSTRUCTIONS,
    messages: [{ role: 'user', content }],
  });
  if (response.stop_reason === 'refusal' || !response.parsed_output) {
    throw new Error('The AI reader could not read this recipe.');
  }
  return response.parsed_output;
}

/** images: [{ buffer, mimeType }] */
export async function aiReadImages(images) {
  const content = images.map((img) => ({
    type: 'image',
    source: { type: 'base64', media_type: img.mimeType, data: img.buffer.toString('base64') },
  }));
  content.push({
    type: 'text',
    text: images.length > 1
      ? 'These photos are pages of one recipe, in order. Extract the recipe.'
      : 'Extract the recipe in this photo.',
  });
  return extract(content);
}

export async function aiReadPageText(text, url) {
  return extract([{ type: 'text', text: `Web page ${url}:\n\n${text}\n\nExtract the recipe from this page.` }]);
}

export async function aiReadText(text) {
  return extract([{ type: 'text', text: `Recipe text:\n\n${text}\n\nExtract the recipe.` }]);
}
