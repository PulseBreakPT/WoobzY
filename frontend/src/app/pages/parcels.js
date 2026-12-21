// Ilustração do painel. A fita e as faces das caixas seguem a marca da empresa.
function parcel(x, y, scale, color, tape, side) {
  return `<g transform="translate(${x} ${y}) scale(${scale})">
    <path d="M0 49 55 21l61 31-61 30Z" transform="translate(1 5)" fill="#100e0f" opacity=".58"/>
    <path d="m0 27 54-27 54 27v45L54 99 0 72Z" fill="${color}"/>
    <path d="m0 27 54 27v45L0 72Z" fill="#171313" opacity=".24"/>
    <path d="m54 54 54-27v45L54 99Z" fill="#171313" opacity=".07"/>
    <path d="m54 54 54-27v45L54 99Z" fill="url(#parcel-light)"/>
    <path d="M0 27 54 0l54 27-54 27Z" fill="white" opacity=".13"/>
    <path d="M21 37.5 75 10.5l13 6.5-54 27v16l-13-6.5Z" fill="${tape}"/>
    <path d="M21 37.5 34 44v16l-13-6.5Z" fill="#261b00" opacity=".22"/>
    <path d="M27.5 41 81.5 14" stroke="#262222" stroke-opacity=".23"/>
    <g transform="translate(64 56) skewY(-26.565)">
      <rect width="34" height="23" fill="white" rx="1.5"/>
      <path d="M3 5h13" stroke="var(--red)" stroke-width="2.5"/>
      <path d="M19 5h11" stroke="#a8a2a3" stroke-width="1.5"/>
      <path d="M4 10v10m3-10v10m3-10v10m5-10v10m2-10v10m5-10v10m5-10v10m3-10v10" stroke="#252122" stroke-width="1.4"/>
      <path d="M12 10v10m8-10v10m5-10v10" stroke="#252122" stroke-width="2.3"/>
    </g>
    <path d="M9 69h14m-11-3v-9l-3 3m3-3 3 3m5 6v-9l-3 3m3-3 3 3" fill="none" stroke="${side}" stroke-width="1.8" transform="skewY(26.565)"/>
    <path d="m0 27 54 27 54-27" fill="none" stroke="#fff" stroke-opacity=".38"/>
  </g>`;
}

function wheel(x,y) {
  return `<g transform="translate(${x} ${y}) skewY(-22)">
    <ellipse cx="-5" cy="-4" rx="12" ry="15" fill="#171416"/>
    <ellipse rx="12" ry="15" fill="#2d292b" stroke="#151315" stroke-width="1.8"/>
    <ellipse rx="7.5" ry="10" fill="#f3efeb"/>
    <ellipse cx="-1" rx="5.8" ry="8" fill="#a9a4a4"/>
    <ellipse rx="3.1" ry="4.3" fill="#454143"/>
  </g>`;
}

export const parcels = `<svg class="parcel-art" viewBox="0 0 292 184" aria-hidden="true" focusable="false">
  <defs>
    <pattern id="parcel-lines" width="56" height="28" patternUnits="userSpaceOnUse">
      <path d="m0 0 56 28m0-28L0 28" stroke="white" stroke-width=".8" opacity=".11"/>
    </pattern>
    <linearGradient id="parcel-light" x2="0" y2="100%"><stop stop-color="white" stop-opacity=".18"/><stop offset="1" stop-opacity=".16"/></linearGradient>
    <linearGradient id="parcel-fade"><stop stop-color="white" stop-opacity="0"/><stop offset=".65" stop-color="white"/></linearGradient>
    <linearGradient id="glass" x2=".22" y2="1"><stop stop-color="#655e61"/><stop offset="1" stop-color="#171619"/></linearGradient>
    <linearGradient id="van-wall" x2=".4" y2="1"><stop stop-color="#fff"/><stop offset="1" stop-color="#ddd9d2"/></linearGradient>
    <mask id="parcel-grid"><rect width="292" height="184" fill="url(#parcel-fade)"/></mask>
  </defs>
  <rect width="292" height="184" mask="url(#parcel-grid)" fill="url(#parcel-lines)"/>
  <path d="m0 150 56-23-32-14 40-17m163-40 56-25-37-17 34-15" stroke="var(--yellow)" opacity=".8" stroke-width="1.7" fill="none" stroke-dasharray="5 4"/>
  <g fill="var(--yellow)"><ellipse cx="57" cy="85" rx="13" ry="5" opacity=".33"/>
    <path fill-rule="evenodd" d="M57 85Q41 66 41 57a16 16 0 1 1 32 0q0 9-16 28Zm0-34a6 6 0 1 0 0 12 6 6 0 1 0 0-12Z"/></g>
  <g transform="translate(9 -1)">
    <path d="m29 135 145-60 83 36-146 61Z" fill="#0b090b" opacity=".6"/>
    <path d="m44 115 131-56 70 30v17l-133 55-68-30Z" fill="#19171a"/>
    <path d="m112 144 133-55v7l-133 55Z" fill="#494346"/>
    <path d="m174 126 22-9v9l-22 9Z" fill="#a09a97"/>
    ${wheel(215,112)}${wheel(53,121)}
    <path d="m79 47 98-40 72 31-98 41Z" fill="#fffdfb"/>
    <path d="m79 47 72 32v56l-72-32Z" fill="#b9b3b0"/>
    <g transform="matrix(1 -.418 0 1 151 79)">
      <path d="M0 0h98v56H0Z" fill="url(#van-wall)"/>
      <path d="M1 48h96v6H1Z" fill="var(--red)"/>
      <path d="M1 45h96v3H1Z" fill="var(--yellow)"/>
      <path d="M3 3h92v50H3Z" stroke="#858181" stroke-width=".8" opacity=".42" fill="none"/>
      <path d="M13 18h14m-18 6h16m-10 6h11" stroke="var(--red)" stroke-width="2.7" stroke-linecap="round"/>
      <rect x="34" y="7" width="32" height="32" rx="8" fill="var(--red)"/>
      <path d="m40 18 10-5 10 5v11l-10 5-10-5Z" fill="#fff"/>
      <path d="m40 18 10 5v11l-10-5Z" fill="#292528"/>
      <path d="m44 16 2-1 10 5-2 1Z" fill="var(--yellow)"/>
      <path d="M92 5v39M89 12h6m-6 26h6" fill="none" stroke="#aaa4a2" stroke-width="1.5"/>
    </g>
    <g fill="var(--red)">
      <path d="m40 105 13-27q1-3 5-4l22-9 68 30v42l-40 17-68-30Z"/>
      <path d="m39 101 68 30v21l-68-30Z"/>
    </g>
    <path d="m107 130 14-29 27-11v42q-15-9-24 15l-17 7Z" fill="#131115" opacity=".26"/>
    <path d="m54 75 28-12 66 29-27 12Z" fill="var(--red)"/>
    <path d="m54 75 28-12 66 29-27 12Z" fill="#fff" opacity=".23"/>
    <path d="m56 79 61 27-11 20-61-27Z" fill="url(#glass)" stroke="#272023" stroke-width="1.8" stroke-linejoin="round"/>
    <path d="m69 86 13 6-25 11-10-5Zm17 7 4 2-24 12-4-2Z" fill="#fff" opacity=".18"/>
    <path d="m124 106 19-8v21l-29 12Z" fill="url(#glass)" stroke="#251f21" stroke-width="1.5" stroke-linejoin="round"/>
    <path d="m135 102 7-3v5l-20 21-7 3Z" fill="#fff" opacity=".14"/>
    <path d="m137 126 6-2" stroke="#2b2325" stroke-width="2.3" stroke-linecap="round"/>
    <path d="m111 130 7 4v-10" fill="none" stroke="#211d20" stroke-width="2.8"/>
    <rect x="115" y="118" width="7" height="11" rx="2" fill="#332c30"/>
    <g transform="matrix(1 .443 0 1 39 103)">
      <path d="M17 3h34l-4 11H21Z" fill="#281f22"/>
      <path d="M21 6h26M22 9h24" stroke="#92888a" stroke-width="1.5"/>
      <path d="M3 5h10l4 7H3Zm62 0H55l-4 7h14Z" fill="#fff9ef"/>
      <path d="M3 11h13m36 0h13" stroke="var(--yellow)" stroke-width="2"/>
      <rect y="16" width="69" height="7" rx="2" fill="#383436"/>
      <rect x="27" y="16" width="14" height="5" rx="1" fill="#fffae7"/>
    </g>
    ${wheel(138,144)}
  </g>
  ${parcel(225,107,.49,'var(--yellow)','#fffdf9','#252122')}
  ${parcel(187,133,.4,'#fffdf9','var(--yellow)','#252122')}
</svg>`;
