// ESLint flat config for the whole monorepo.
// Encodes the dependency rules in ARCHITECTURE.md §5.3 and the AI rule in AGENTS.md §4.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import boundaries from 'eslint-plugin-boundaries';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

const SERVER = 'apps/server/src';

// Lower server layers may not import higher ones. Each entry lists what a layer may import.
const base = ['shared', 'server-config', 'server-observability'];
const layerPolicies = [
  { from: 'shared', allow: ['shared'] },
  { from: 'web', allow: ['web', 'shared'] },
  { from: 'server-config', allow: base },
  { from: 'server-observability', allow: base },
  { from: 'server-db', allow: [...base, 'server-db'] },
  { from: 'server-redis', allow: [...base, 'server-redis'] },
  { from: 'server-ai', allow: [...base, 'server-ai', 'server-db', 'server-redis'] },
  {
    from: 'server-realtime',
    allow: [...base, 'server-realtime', 'server-db', 'server-redis', 'server-module'],
  },
  { from: 'server-http', allow: [...base, 'server-http', 'server-module'] },
  {
    from: 'server-module',
    allow: [
      ...base,
      'server-module',
      'server-db',
      'server-redis',
      'server-realtime',
      'server-ai',
      'server-http',
    ],
  },
  {
    from: 'server-sim',
    allow: [...base, 'server-sim', 'server-db', 'server-redis', 'server-realtime', 'server-module'],
  },
  {
    from: 'server-jobs',
    allow: [
      ...base,
      'server-jobs',
      'server-db',
      'server-redis',
      'server-realtime',
      'server-module',
      'server-ai',
      'server-sim',
    ],
  },
  // main.ts (composition root) and server tests may wire everything together.
  {
    from: 'server-root',
    allow: [
      ...base,
      'server-root',
      'server-db',
      'server-redis',
      'server-realtime',
      'server-module',
      'server-ai',
      'server-sim',
      'server-jobs',
      'server-http',
    ],
  },
  { from: 'scripts', allow: ['scripts', 'shared', 'server-root', 'server-ai', 'server-db'] },
];

// Packages only specific files may import. Subpaths (`drizzle-orm/pg-core`, `@anthropic-ai/sdk/…`)
// are covered too: `paths` alone matches the bare package name only.
const restrictedPackages = [
  {
    name: '@anthropic-ai/sdk',
    message: 'Only apps/server/src/ai/llm.ts may import the Claude SDK (AGENTS.md §4).',
  },
  {
    name: 'drizzle-orm',
    message: 'Only db/, repo.ts files and the ball writer may use Drizzle (ARCHITECTURE.md §5.3).',
  },
];
const restrictedPaths = (except = []) =>
  restrictedPackages.filter((pkg) => !except.includes(pkg.name));
const restrictedPatterns = (except = []) =>
  restrictedPaths(except).map((pkg) => ({ group: [`${pkg.name}/*`], message: pkg.message }));
/** The no-restricted-imports rule with the package bans, minus `except`, plus extra patterns. */
const restrictImports = ({ except = [], patterns = [] } = {}) => [
  'error',
  { paths: restrictedPaths(except), patterns: [...restrictedPatterns(except), ...patterns] },
];

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.next/**',
      '**/coverage/**',
      'reports/**',
      '**/*.md',
      '**/next-env.d.ts',
      // Built by @serwist/next from apps/web/app/sw.ts.
      'apps/web/public/sw.js',
      'apps/web/public/swe-worker-*.js',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    plugins: { boundaries },
    settings: {
      'import/resolver': {
        typescript: {
          alwaysTryTypes: true,
          noWarnOnMultipleProjects: true,
          project: ['apps/*/tsconfig.json', 'packages/*/tsconfig.json'],
        },
      },
      'boundaries/elements': [
        { type: 'shared', pattern: 'packages/shared' },
        { type: 'web', pattern: 'apps/web' },
        { type: 'server-config', pattern: `${SERVER}/config` },
        { type: 'server-observability', pattern: `${SERVER}/observability` },
        { type: 'server-db', pattern: `${SERVER}/db` },
        { type: 'server-redis', pattern: `${SERVER}/redis` },
        { type: 'server-ai', pattern: `${SERVER}/ai` },
        { type: 'server-realtime', pattern: `${SERVER}/realtime` },
        { type: 'server-http', pattern: `${SERVER}/http` },
        { type: 'server-module', pattern: `${SERVER}/modules/*`, capture: ['module'] },
        { type: 'server-sim', pattern: `${SERVER}/sim` },
        { type: 'server-jobs', pattern: `${SERVER}/jobs` },
        { type: 'server-root', pattern: 'apps/server' },
        { type: 'scripts', pattern: 'scripts' },
      ],
    },
    rules: {
      'boundaries/dependencies': [
        'error',
        {
          default: 'disallow',
          policies: layerPolicies.map(({ from, allow }) => ({
            from: { element: { type: from } },
            allow: { to: { element: { types: allow } } },
          })),
        },
      ],
      'no-restricted-imports': restrictImports(),
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },

  // The Claude gateway is the one file allowed to import the SDK.
  {
    files: [`${SERVER}/ai/llm.ts`],
    rules: {
      'no-restricted-imports': restrictImports({ except: ['@anthropic-ai/sdk'] }),
    },
  },

  // Drizzle is allowed in db/, repositories and the ball writer.
  {
    files: [
      `${SERVER}/db/**`,
      '**/repo.ts',
      `${SERVER}/sim/ball-writer.ts`,
      `${SERVER}/ai/**/repo.ts`,
      'apps/server/test/**',
    ],
    rules: {
      'no-restricted-imports': restrictImports({ except: ['drizzle-orm'] }),
    },
  },

  // Routes go through services, never straight to a repository.
  {
    files: ['**/routes.ts', '**/*-routes.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: restrictedPaths(),
          patterns: [
            ...restrictedPatterns(),
            {
              group: ['**/repo', '**/repo.js'],
              message: 'Routes call services, not repositories.',
            },
          ],
        },
      ],
    },
  },

  // A module's service uses only its own repository.
  {
    files: [`${SERVER}/modules/*/service.ts`],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: restrictedPaths(),
          patterns: [
            ...restrictedPatterns(),
            {
              group: ['../*/repo', '../*/repo.js'],
              message: "Use the other module's service, not its repository.",
            },
          ],
        },
      ],
    },
  },

  // packages/shared must stay pure: same results in the browser and on the server.
  {
    files: ['packages/shared/src/**'],
    languageOptions: { globals: { ...globals['shared-node-browser'] } },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: restrictedPaths(),
          patterns: [
            ...restrictedPatterns(),
            {
              group: ['node:*', 'fs', 'net', 'http', 'path', 'crypto'],
              message: 'packages/shared must not use Node APIs.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['packages/shared/src/scoring/**'],
    rules: {
      'no-restricted-properties': [
        'error',
        {
          object: 'Date',
          property: 'now',
          message: 'Scoring is pure: pass time in, never read the clock.',
        },
        {
          object: 'Math',
          property: 'random',
          message: 'Scoring is pure: use the seeded PRNG passed in.',
        },
      ],
    },
  },

  // The web app runs in the browser. Icons come only from components/ui/Icon.tsx (DESIGN.md Icons).
  {
    files: ['apps/web/**'],
    languageOptions: { globals: { ...globals.browser } },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: restrictedPaths(),
          patterns: [
            ...restrictedPatterns(),
            {
              group: [
                '@phosphor-icons/*',
                '@phosphor-icons/**',
                'lucide-react',
                'react-icons',
                'react-icons/*',
                '@heroicons/*',
              ],
              message:
                'Use <Icon name="…" /> from components/ui/Icon.tsx: the 8 DESIGN.md icons only.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/web/components/ui/Icon.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: restrictedPaths(),
          patterns: [
            ...restrictedPatterns(),
            {
              regex: '^@phosphor-icons/(?!react/dist/ssr/[A-Za-z]+$)',
              message:
                'Import each icon from @phosphor-icons/react/dist/ssr/<Name> (no full-pack import).',
            },
          ],
        },
      ],
    },
  },

  prettier,
);
