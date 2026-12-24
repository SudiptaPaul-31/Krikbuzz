// The link preview card (Open Graph / Twitter), drawn once at build time. An image can't read CSS
// variables, so the colours below are copied from styles/tokens.css: --team-mum for the card,
// --four, --six and --wicket for the chips, white text as on the score card. Flat fills only.
import { ImageResponse } from 'next/og';

export const alt = 'Krikbuzz Live: every ball of a live T20 match, predictions, chat and answers';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

const TEAM = '#1652b8';
const CHIP = 'rgba(255,255,255,0.16)';
const BALLS: { label: string; bg: string }[] = [
  { label: '1', bg: CHIP },
  { label: '4', bg: '#0b7a4b' },
  { label: '•', bg: CHIP },
  { label: 'W', bg: '#c8102e' },
  { label: '6', bg: '#8a5a00' },
  { label: '2', bg: CHIP },
];

export default function OpengraphImage() {
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: '72px 80px',
        background: TEAM,
        color: '#fff',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 18, fontSize: 34 }}>
        <div style={{ width: 18, height: 18, borderRadius: 9, background: '#ff5a4f' }} />
        Krikbuzz Live
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
        <div style={{ fontSize: 86, fontWeight: 700, lineHeight: 1.02, letterSpacing: -2 }}>
          Every ball, live. Call the next over.
        </div>
        <div style={{ fontSize: 32, opacity: 0.85 }}>
          Ball-by-ball T20 · over predictions · fan chat · ask the scorebook
        </div>
      </div>
      <div style={{ display: 'flex', gap: 16 }}>
        {BALLS.map((b, i) => (
          <div
            key={i}
            style={{
              width: 76,
              height: 76,
              borderRadius: 18,
              background: b.bg,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 38,
              fontWeight: 700,
            }}
          >
            {b.label}
          </div>
        ))}
      </div>
    </div>,
    size,
  );
}
