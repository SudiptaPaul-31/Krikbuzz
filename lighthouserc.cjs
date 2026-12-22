// Lighthouse CI (TESTING.md §7): mobile, 3 runs per page, median judged. LIGHTHOUSE_BASE_URL picks the server
// (default: `pnpm start` on port 3000); the live site is checked by passing its URL. Reports go to
// reports/lighthouse/.
const base = (process.env.LIGHTHOUSE_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');

module.exports = {
  ci: {
    collect: {
      url: [`${base}/match/demo`, `${base}/`, `${base}/login`],
      numberOfRuns: 3,
      settings: {
        // Mobile is Lighthouse's default form factor (slow 4G, 4x CPU slowdown).
        chromeFlags: '--headless=new --no-sandbox',
        onlyCategories: ['performance', 'accessibility', 'best-practices'],
      },
    },
    assert: {
      assertions: {
        'categories:performance': ['error', { minScore: 0.9, aggregationMethod: 'median-run' }],
        'categories:accessibility': ['error', { minScore: 1, aggregationMethod: 'median-run' }],
        'largest-contentful-paint': [
          'error',
          { maxNumericValue: 2500, aggregationMethod: 'median-run' },
        ],
      },
    },
    upload: { target: 'filesystem', outputDir: 'reports/lighthouse' },
  },
};
