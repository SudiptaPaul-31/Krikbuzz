// Next.js on the same http.Server (ARCHITECTURE.md §3.1, ADR 2): page requests and Next's own
// WebSocket upgrades (dev hot reload) go to Next's handlers; /api/* never reaches this module.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import nextModule from 'next';
import type { RequestListener, UpgradeListener } from './server.js';

// next is CommonJS: under Node's ESM loader the default import is the factory itself, while
// TypeScript (NodeNext) types it as the module object. Accept either shape.
type CreateNext = typeof nextModule.default;
const createNext: CreateNext =
  (nextModule as unknown as { default?: CreateNext }).default ??
  (nextModule as unknown as CreateNext);

export interface WebHandlers {
  request: RequestListener;
  upgrade: UpgradeListener;
}

/** apps/web, found from both src/ (tsx) and dist/ (built), which sit at the same depth. */
export const WEB_DIR = fileURLToPath(new URL('../../web', import.meta.url));

export interface WebOptions {
  dev: boolean;
  port: number;
  dir?: string;
}

export async function createWebHandlers({
  dev,
  port,
  dir = WEB_DIR,
}: WebOptions): Promise<WebHandlers> {
  if (!dev && !existsSync(`${dir}/.next/BUILD_ID`)) {
    throw new Error(
      `No production build of the web app in ${dir}/.next. Run \`pnpm build\` first.`,
    );
  }
  const app = createNext({ dev, dir, hostname: 'localhost', port });
  await app.prepare();
  const request = app.getRequestHandler();
  const upgrade = app.getUpgradeHandler();
  return {
    request: (req, res) => {
      void request(req, res);
    },
    upgrade: (req, socket, head) => {
      void upgrade(req, socket, head);
    },
  };
}
