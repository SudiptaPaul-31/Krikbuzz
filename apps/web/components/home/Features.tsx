// The three ways to play along. Predictions lead with the one product preview; chat and Ask are
// text rows beside it (unslop: one main item, varied widths, one visual where it helps). Each title
// carries its match tab's icon, inline and in the accent colour, never in a tinted box.
import { Icon, type IconName } from '../ui/Icon';

function Title({ icon, children }: { icon: IconName; children: string }) {
  return (
    <h3 className="type-title flex items-center gap-2">
      <Icon name={icon} className="text-accent" />
      {children}
    </h3>
  );
}
const ROWS = [
  { range: '0–5', label: 'Quiet' },
  { range: '6–10', label: 'Steady', picked: true },
  { range: '11+', label: 'Big over' },
] as const;

export function Features() {
  return (
    <section aria-labelledby="play-heading" className="flex flex-col gap-4">
      <h2 id="play-heading" className="type-display">
        Three ways to play along
      </h2>
      <div className="grid gap-3 md:grid-cols-[1.4fr_1fr]">
        <article className="flex flex-col gap-5 rounded-sheet border border-hairline bg-surface p-5 sm:p-6">
          <div aria-hidden className="flex flex-col gap-2">
            {ROWS.map((r) => (
              <span
                key={r.range}
                className={`flex h-12 items-center justify-between rounded-control px-4 ${
                  'picked' in r ? 'bg-accent text-on-accent' : 'bg-surface-2'
                }`}
              >
                <span className="type-title">{r.range}</span>
                <span className={`type-small ${'picked' in r ? '' : 'text-muted'}`}>
                  {'picked' in r ? 'Your call' : r.label}
                </span>
              </span>
            ))}
          </div>
          <div className="flex flex-col gap-1">
            <Title icon="predict">Call the next over</Title>
            <p className="max-w-[52ch] text-muted">
              Pick how many runs the next over brings. An exact call scores 10, a near one 3, and
              the leaderboard updates the moment the over ends.
            </p>
          </div>
        </article>

        <div className="flex flex-col rounded-sheet border border-hairline bg-surface px-5 sm:px-6">
          <article className="flex flex-col gap-1 border-b border-hairline py-5 sm:py-6">
            <Title icon="chat">Talk it through</Title>
            <p className="text-muted">
              Match chat with every other fan watching, kept friendly by moderation that knows
              &ldquo;filthy cover drive&rdquo; is a compliment.
            </p>
          </article>
          <article className="flex flex-col gap-1 py-5 sm:py-6">
            <Title icon="ask">Ask the scorebook</Title>
            <p className="text-muted">
              Ask about the score, a batter or the last over, by typing or by voice. Answers come
              from this match&apos;s ball-by-ball record, never from guesswork.
            </p>
          </article>
        </div>
      </div>
    </section>
  );
}
