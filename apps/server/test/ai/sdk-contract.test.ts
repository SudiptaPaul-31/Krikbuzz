// The slice of @anthropic-ai/sdk the gateway relies on (TESTING §6.6 "Contract with the SDK"). A
// major SDK bump that renames any of it fails here first, before an agent silently degrades.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createClaudeClient, SdkErrors } from '../../src/ai/llm.js';

describe('Claude SDK contract', () => {
  it('the server depends on the 1.x SDK', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    expect(pkg.dependencies['@anthropic-ai/sdk']).toMatch(/^\^1\./);
  });

  it('the client has beta.messages.create; no request is sent', () => {
    const before = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test-not-a-real-key';
    try {
      const client = createClaudeClient();
      expect(typeof client.beta.messages.create).toBe('function');
    } finally {
      if (before === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = before;
    }
  });

  it('the error classes the gateway maps keep their hierarchy', () => {
    const rate = new SdkErrors.RateLimitError(429, {}, 'x', new Headers());
    expect(rate).toBeInstanceOf(SdkErrors.APIError);
    expect(rate.status).toBe(429);
    const timeout = new SdkErrors.APIConnectionTimeoutError();
    expect(timeout).toBeInstanceOf(SdkErrors.APIConnectionError);
    expect(timeout).toBeInstanceOf(SdkErrors.APIError);
    expect(new SdkErrors.APIUserAbortError()).toBeInstanceOf(SdkErrors.APIError);
  });
});
