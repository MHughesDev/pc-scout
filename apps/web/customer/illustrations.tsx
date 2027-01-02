import type { Scenario } from './samples';

const paths = {
  saved: 'M6 3h12v18l-6-4-6 4z',
  compare: 'M4 7h16m-4-4 4 4-4 4M20 17H4m4-4-4 4 4 4',
  install: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  down: 'M6 9l6 6 6-6',
  check: 'm5 12 4 4 10-10',
  close: 'M6 6l12 12M6 18 18 6',
};
export function Icon({ name, solid = false }: { name: keyof typeof paths; solid?: boolean }) {
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" strokeLinejoin="round" fill={solid ? 'currentColor' : 'none'}>
    <path d={paths[name]} />
  </svg>;
}

export function Logo() {
  return <svg width="34" height="34" viewBox="0 0 34 34" fill="none" aria-hidden="true">
    <rect width="34" height="34" rx="9" fill="#344bde" />
    <path d="M8 13V8h5m8 0h5v5m0 8v5h-5m-8 0H8v-5m4-4 3 3 7-7" stroke="white" strokeWidth="2.3"
      strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

// Keep both illustrations local so the preview works on an airplane or in a store.
export function Hardware({ scenario }: { scenario: Scenario }) {
  return <svg className="hardware" viewBox="0 0 400 146" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="board" x1="0" y1="0" x2="1" y2=".7">
        <stop stopColor="#8197ff" /><stop offset="1" stopColor="#354cc4" />
      </linearGradient>
      <pattern id="pins" width="5" height="10" patternUnits="userSpaceOnUse">
        <rect width="3.5" height="10" fill="#ffd487" />
      </pattern>
      <pattern id="chips" width="35" height="31" patternUnits="userSpaceOnUse">
        <rect width="29" height="26" x="1" y="1" rx="2" stroke="#9eacff" fill="#142352" />
        <path d="M6 8h15M6 12h9" stroke="#485f98" strokeWidth="1.3" />
        <circle cx="24" cy="21" r="1.3" fill="#839af1" />
      </pattern>
      <g id="stick">
        <path d="M0 0H326V14h-5v8h5v26H169v-5h-5v5H0V22h5v-8H0Z" fill="url(#board)" stroke="#a9baff" />
        <path d="M3 40h159v8H3Zm168 0h152v8H171Z" fill="url(#pins)" />
        <path d="M12 36h300M12 4h300" stroke="#93a6ff" />
        <rect width="139" height="28" fill="url(#chips)" transform="translate(15 6)" />
        <rect width="139" height="28" fill="url(#chips)" transform="translate(177 6)" />
        <rect x="156" y="9" width="16" height="21" rx="2" fill="#172960" />
        <path d="M161 14h6m-6 4h6m-6 4h6" stroke="#9daded" strokeWidth="2" />
      </g>
      <g id="fan">
        <circle r="43" fill="#142352" stroke="#b7bcff" strokeWidth="2" />
        {Array.from({ length: 9 }, (_, i) =>
          <path key={i} transform={'rotate(' + i * 40 + ')'} d="M0 0Q-3-24 14-37Q28-31 29-26Z" fill="#667be0" />)}
        <circle r="12" fill="#263775" stroke="#b7bcff" />
      </g>
    </defs>
    {scenario === 'memory' ? <g transform="rotate(-6 200 73)">
      <use href="#stick" x="12" y="20" opacity=".72" />
      <use href="#stick" x="62" y="77" />
    </g> : <g transform="rotate(-6 200 73)">
      <path d="M57 15h12v108h-3V19h-9Z" fill="#acbff4" />
      <rect x="69" y="19" width="260" height="98" rx="9" fill="url(#board)" stroke="#b4c2ff" />
      <path d="M95 117h25v9H95Zm29 0h142v9H124Z" fill="url(#pins)" />
      <use href="#fan" x="137" y="68" /><use href="#fan" x="259" y="68" />
    </g>}
  </svg>;
}
