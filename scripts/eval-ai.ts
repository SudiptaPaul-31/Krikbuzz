// `pnpm eval:ai`: the AI eval suites (AGENTS §9). The runner lives in the server package, next to
// the agents it measures; see apps/server/src/eval/cli.ts for the flags. A live run (`--live`)
// spends API credit and needs `--yes`.
import { main } from '../apps/server/src/eval/cli.js';

// pnpm passes its `--` separator through.
process.exitCode = await main(process.argv.slice(2).filter((a) => a !== '--'));
