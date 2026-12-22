// Versioned prompts (AGENTS §5, Part B4): v1 is exactly the text in AGENTS §5, every header is
// valid, and the newest version of each agent wins.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadPrompts, parsePrompt, PROMPT_NAMES, PROMPTS_DIR } from '../../src/ai/prompts.js';

const agentsDoc = readFileSync(new URL('../../../../AGENTS.md', import.meta.url), 'utf8');
const section = agentsDoc.slice(
  agentsDoc.indexOf('## 5. Agents in detail'),
  agentsDoc.indexOf('## 6. The verifier'),
);
const documented = [...section.matchAll(/```text\n([\s\S]*?)\n```/g)].map((m) => m[1]!);

describe('prompt files', () => {
  const prompts = loadPrompts();

  it('every agent has a prompt', () => {
    expect(Object.keys(prompts).sort()).toEqual([...PROMPT_NAMES].sort());
  });

  it.each(PROMPT_NAMES.map((name, i) => [name, i] as const))(
    '%s v1 is the text in AGENTS §5, word for word',
    (name, i) => {
      const v1 = parsePrompt(
        `${name}.v1.md`,
        readFileSync(join(PROMPTS_DIR, `${name}.v1.md`), 'utf8'),
      );
      expect(documented).toHaveLength(5);
      expect(v1.text).toBe(documented[i]);
    },
  );

  it('prompts are frozen text: no dates, ids or template slots (AGENTS §5)', () => {
    for (const p of Object.values(prompts)) {
      expect(p.text).not.toMatch(/\d{4}-\d{2}-\d{2}|\{\{|\$\{|[0-9a-f]{8}-[0-9a-f]{4}-/);
      expect(Object.isFrozen(p)).toBe(true);
    }
  });

  it('each names its eval suite', () => {
    expect(prompts.commentator.eval).toBe('eval-commentary');
    expect(prompts.moderator.eval).toBe('eval-moderation');
    expect(prompts['ask-planner'].eval).toBe('eval-ask');
    expect(prompts['ask-answerer'].eval).toBe('eval-ask');
    expect(prompts.summarizer.eval).toBe('eval-summary');
  });
});

describe('prompt loader', () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const file = (agent: string, version: string, body = 'Prompt text.') =>
    `---\nagent: ${agent}\nversion: ${version}\nowner: server/ai\neval: eval-ask\n---\n\n${body}\n`;

  function withAll(extra: Record<string, string> = {}) {
    dir = mkdtempSync(join(tmpdir(), 'prompts-'));
    for (const name of PROMPT_NAMES)
      writeFileSync(join(dir, `${name}.v1.md`), file(name, 'v1', `${name} one`));
    for (const [name, body] of Object.entries(extra)) writeFileSync(join(dir, name), body);
    return dir;
  }

  it('the newest version wins (v10 over v2 over v1)', () => {
    const p = loadPrompts(
      withAll({
        'moderator.v2.md': file('moderator', 'v2', 'two'),
        'moderator.v10.md': file('moderator', 'v10', 'ten'),
      }),
    );
    expect(p.moderator).toMatchObject({ version: 'v10', text: 'ten' });
    expect(p.commentator).toMatchObject({ version: 'v1', text: 'commentator one' });
  });

  it.each([
    [
      'a header that disagrees with the file name',
      'moderator.v2.md',
      file('moderator', 'v3'),
      /header says/,
    ],
    ['an unknown agent', 'poet.v1.md', file('poet', 'v1'), /agent/],
    ['no header', 'moderator.v2.md', 'Just text.', /expected a --- header/],
    ['a bad file name', 'moderator.md', file('moderator', 'v1'), /file name/],
  ])('refuses %s', (_name, fileName, body, error) => {
    expect(() => loadPrompts(withAll({ [fileName]: body }))).toThrow(error);
  });

  it('refuses to start without every agent', () => {
    dir = mkdtempSync(join(tmpdir(), 'prompts-'));
    writeFileSync(join(dir, 'commentator.v1.md'), file('commentator', 'v1'));
    expect(() => loadPrompts(dir)).toThrow(/missing prompts.*moderator/);
  });
});
