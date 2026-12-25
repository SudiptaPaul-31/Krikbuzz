'use client';
// Graphs (DESIGN.md Graphs): a Manhattan (runs in each over of the shown innings, wickets as red
// dots on the bar) and a worm (both innings' running totals, so the chase reads at a glance).
// Plain SVG on theme tokens; hovering, tapping or focusing an over reads its figures out above
// the chart, and each chart has a table view. Series colours are the --chart-* team tokens.
import { CRICKET, type OverSummary } from '@krikbuzz/shared';
import { useState } from 'react';
import { niceMax, teamColour, type InningsOvers } from '@/lib/over-charts';

const W = 340;
const H = 150;
const PAD = { l: 28, r: 10, t: 12, b: 20 };
const PW = W - PAD.l - PAD.r;
const PH = H - PAD.t - PAD.b;
const OVERS = CRICKET.DEFAULT_OVERS_PER_INNINGS;
const TICKS = [1, 5, 10, 15, 20];

const wkts = (n: number) => `${n} wkt${n === 1 ? '' : 's'}`;

/** A bar with 2px rounded top corners, sitting on the baseline. */
function bar(x: number, y: number, w: number, h: number): string {
  const r = Math.min(2, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

function Axis({ max, label }: { max: number; label: (v: number) => string }) {
  return (
    <g className="text-muted" fontSize="10">
      {[0, max / 2, max].map((v) => {
        const y = PAD.t + PH - (v / max) * PH;
        return (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y} y2={y} stroke="var(--hairline)" />
            <text x={PAD.l - 6} y={y + 3} textAnchor="end" fill="currentColor">
              {label(v)}
            </text>
          </g>
        );
      })}
    </g>
  );
}

function XTicks({ x }: { x: (over: number) => number }) {
  return (
    <g className="text-muted" fontSize="10">
      {TICKS.map((t) => (
        <text key={t} x={x(t)} y={H - 6} textAnchor="middle" fill="currentColor">
          {t}
        </text>
      ))}
    </g>
  );
}

function Readout({ title, text }: { title: string; text: string | null }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <h3 className="type-label text-muted">{title}</h3>
      <p className="type-small min-h-[1.4em] text-right" aria-hidden="true">
        {text ?? ''}
      </p>
    </div>
  );
}

function OversTable({ series }: { series: InningsOvers[] }) {
  return (
    <details className="type-small">
      <summary className="cursor-pointer text-muted">Show as table</summary>
      {series.map((s) => (
        <table key={s.innings} className="mt-2 w-full">
          <caption className="text-left font-semibold">
            {s.team?.shortName ?? `Innings ${s.innings}`} · {s.innings === 1 ? '1st' : '2nd'}{' '}
            innings
          </caption>
          <thead className="type-label text-muted">
            <tr className="border-b border-hairline">
              <th scope="col" className="py-1 text-left font-[inherit]">
                Over
              </th>
              <th scope="col" className="text-right font-[inherit]">
                Runs
              </th>
              <th scope="col" className="text-right font-[inherit]">
                Wkts
              </th>
              <th scope="col" className="text-right font-[inherit]">
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            {s.overs.map((o) => (
              <tr key={o.over} className="border-b border-hairline">
                <td className="py-1">{o.over}</td>
                <td className="text-right">{o.runs}</td>
                <td className="text-right">{o.wickets}</td>
                <td className="text-right">
                  {o.total}/{o.totalWickets}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </details>
  );
}

function Manhattan({ series }: { series: InningsOvers }) {
  const [active, setActive] = useState<OverSummary | null>(null);
  const slot = PW / OVERS;
  const max = niceMax(Math.max(0, ...series.overs.map((o) => o.runs)), 6, 12);
  const colour = teamColour(series.team);
  const label = `Runs in each over, ${series.team?.name ?? `innings ${series.innings}`}`;
  return (
    <figure className="flex flex-col gap-1">
      <Readout
        title="Runs per over"
        text={
          active
            ? `Over ${active.over}: ${active.runs} run${active.runs === 1 ? '' : 's'}, ${wkts(active.wickets)}${active.complete ? '' : ' (in progress)'}`
            : null
        }
      />
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        role="img"
        aria-label={label}
        onPointerLeave={() => setActive(null)}
      >
        <Axis max={max} label={(v) => String(v)} />
        {series.overs.map((o) => {
          const x = PAD.l + (o.over - 1) * slot + 1;
          const h = (o.runs / max) * PH;
          const y = PAD.t + PH - h;
          return (
            <g key={o.over}>
              {h > 0 ? (
                <path
                  d={bar(x, y, slot - 2, h)}
                  fill={colour}
                  opacity={o.complete ? (active && active.over !== o.over ? 0.55 : 1) : 0.45}
                />
              ) : null}
              {Array.from({ length: o.wickets }, (_, i) => (
                <circle
                  key={i}
                  cx={x + (slot - 2) / 2}
                  cy={Math.max(PAD.t, y - 6 - i * 8)}
                  r="3.5"
                  fill="var(--wicket)"
                  stroke="var(--surface)"
                  strokeWidth="2"
                />
              ))}
              <rect
                x={x - 1}
                y={PAD.t}
                width={slot}
                height={PH}
                fill="transparent"
                onPointerEnter={() => setActive(o)}
                onClick={() => setActive(o)}
              />
            </g>
          );
        })}
        <XTicks x={(t) => PAD.l + (t - 0.5) * slot} />
      </svg>
    </figure>
  );
}

function Worm({ series }: { series: InningsOvers[] }) {
  const [over, setOver] = useState<number | null>(null);
  const max = niceMax(Math.max(0, ...series.flatMap((s) => s.overs.map((o) => o.total))), 40, 40);
  const x = (o: number) => PAD.l + (o / OVERS) * PW;
  const y = (r: number) => PAD.t + PH - (r / max) * PH;
  const at = (s: InningsOvers, o: number) => s.overs.find((v) => v.over === o) ?? null;
  const readout =
    over === null
      ? null
      : `After ${over} ov: ${series
          .map((s) => {
            const v = at(s, over);
            return v ? `${s.team?.shortName ?? s.innings} ${v.total}/${v.totalWickets}` : null;
          })
          .filter(Boolean)
          .join(' · ')}`;
  return (
    <figure className="flex flex-col gap-1">
      <Readout title="Worm: running total" text={readout} />
      <div className="flex gap-3 type-small text-muted" aria-hidden="true">
        {series.map((s) => (
          <span key={s.innings} className="flex items-center gap-1.5">
            <span className="h-0.5 w-4 rounded-full" style={{ background: teamColour(s.team) }} />
            {s.team?.shortName ?? `Innings ${s.innings}`}
          </span>
        ))}
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full touch-pan-y"
        role="img"
        aria-label={`Running total by over: ${series
          .map((s) => {
            const last = s.overs.at(-1)!;
            return `${s.team?.shortName ?? `innings ${s.innings}`} ${last.total}/${last.totalWickets} after ${last.over} overs`;
          })
          .join(', ')}`}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const px = ((e.clientX - box.left) / box.width) * W;
          const o = Math.round(((px - PAD.l) / PW) * OVERS);
          setOver(o >= 1 && o <= OVERS ? o : null);
        }}
        onPointerLeave={() => setOver(null)}
      >
        <Axis max={max} label={(v) => String(v)} />
        {over !== null ? (
          <line x1={x(over)} x2={x(over)} y1={PAD.t} y2={PAD.t + PH} stroke="var(--faint)" />
        ) : null}
        {series.map((s) => {
          const colour = teamColour(s.team);
          const pts = [`${x(0)},${y(0)}`, ...s.overs.map((o) => `${x(o.over)},${y(o.total)}`)];
          return (
            <g key={s.innings}>
              <polyline
                points={pts.join(' ')}
                fill="none"
                stroke={colour}
                strokeWidth="2"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {s.overs
                .filter((o) => o.wickets > 0)
                .map((o) => (
                  <circle
                    key={o.over}
                    cx={x(o.over)}
                    cy={y(o.total)}
                    r="3.5"
                    fill="var(--wicket)"
                    stroke="var(--surface)"
                    strokeWidth="2"
                  />
                ))}
            </g>
          );
        })}
        <XTicks x={x} />
      </svg>
    </figure>
  );
}

export function OverCharts({ series, shown }: { series: InningsOvers[]; shown: 1 | 2 }) {
  const manhattan = series.find((s) => s.innings === shown) ?? series.at(-1);
  if (!manhattan) return null;
  return (
    <section aria-labelledby="graphs-heading" className="flex flex-col gap-4">
      <h2 id="graphs-heading" className="type-title">
        Graphs
      </h2>
      <Manhattan key={manhattan.innings} series={manhattan} />
      <Worm series={series} />
      <OversTable series={series} />
    </section>
  );
}
