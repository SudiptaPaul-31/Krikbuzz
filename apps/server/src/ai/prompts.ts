// Versioned system prompts (AGENTS §5): `prompts/<agent>.v<N>.md`, a front-matter header and the
// frozen prompt text. Read once at boot; the newest version of each agent is used, and its version
// goes into every `llm_call` log line. A released version is never edited: a change is a new file
// with an eval run (AGENTS Part B4).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

export const PROMPT_NAMES = [
  'commentator',
  'moderator',
  'ask-planner',
  'ask-answerer',
  'summarizer',
] as const;
export type PromptName = (typeof PROMPT_NAMES)[number];

export interface Prompt {
  agent: PromptName;
  /** "v1" */
  version: string;
  /** The eval suite that must pass before this version ships (AGENTS §9). */
  eval: string;
  /** The system prompt, exactly as written below the header. */
  text: string;
}

export type Prompts = Readonly<Record<PromptName, Prompt>>;

const Header = z.object({
  agent: z.enum(PROMPT_NAMES),
  version: z.string().regex(/^v\d+$/),
  owner: z.string().min(1),
  eval: z.enum(['eval-commentary', 'eval-moderation', 'eval-ask', 'eval-summary']),
  source: z.string().optional(),
});

const FILE = /^([a-z-]+)\.v(\d+)\.md$/;

/**
 * The folder next to this module: src/ai/prompts under tsx, dist/ai/prompts when built (the
 * bundle puts this code in dist/, one level up), so both places are tried.
 */
export const PROMPTS_DIR =
  ['./prompts', './ai/prompts']
    .map((relative) => fileURLToPath(new URL(relative, import.meta.url)))
    .find((dir) => existsSync(join(dir, 'commentator.v1.md'))) ??
  fileURLToPath(new URL('./prompts', import.meta.url));

/** Parses one prompt file; throws with the file name on anything malformed. */
export function parsePrompt(fileName: string, source: string): Prompt {
  const name = FILE.exec(fileName);
  if (!name) throw new Error(`prompt file name must be <agent>.v<N>.md: ${fileName}`);
  const match = /^---\n([\s\S]*?)\n---\n\n([\s\S]+)$/.exec(source.replace(/\r\n/g, '\n'));
  if (!match)
    throw new Error(`${fileName}: expected a --- header --- then a blank line and the prompt`);
  const fields = Object.fromEntries(
    match[1]!.split('\n').map((line) => {
      const at = line.indexOf(':');
      if (at < 1) throw new Error(`${fileName}: bad header line "${line}"`);
      return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
    }),
  );
  const header = Header.safeParse(fields);
  if (!header.success) {
    const issue = header.error.issues[0];
    throw new Error(
      `${fileName}: header ${issue?.path.join('.') ?? ''}: ${issue?.message ?? 'invalid'}`,
    );
  }
  if (header.data.agent !== name[1] || header.data.version !== `v${name[2]}`) {
    throw new Error(`${fileName}: header says ${header.data.agent}.${header.data.version}`);
  }
  const text = match[2]!.trimEnd();
  return { agent: header.data.agent, version: header.data.version, eval: header.data.eval, text };
}

/** Every agent's newest prompt. Throws at boot if one is missing or malformed. */
export function loadPrompts(dir: string = PROMPTS_DIR): Prompts {
  const newest = new Map<PromptName, { n: number; prompt: Prompt }>();
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.md')) continue;
    const prompt = parsePrompt(file, readFileSync(join(dir, file), 'utf8'));
    const n = Number(prompt.version.slice(1));
    if ((newest.get(prompt.agent)?.n ?? -1) < n) newest.set(prompt.agent, { n, prompt });
  }
  const missing = PROMPT_NAMES.filter((name) => !newest.has(name));
  if (missing.length) throw new Error(`missing prompts in ${dir}: ${missing.join(', ')}`);
  return Object.freeze(
    Object.fromEntries(PROMPT_NAMES.map((name) => [name, Object.freeze(newest.get(name)!.prompt)])),
  ) as Prompts;
}
