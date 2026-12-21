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

export const parcels = `<svg class="parcel-art" viewBox="0 0 272 164" aria-hidden="true" focusable="false">
  <defs>
    <pattern id="parcel-lines" width="56" height="28" patternUnits="userSpaceOnUse">
      <path d="m0 0 56 28m0-28L0 28" stroke="white" stroke-width=".8" opacity=".105"/>
    </pattern>
    <linearGradient id="parcel-light" x2="0" y2="100%"><stop stop-color="white" stop-opacity=".18"/><stop offset="1" stop-opacity=".16"/></linearGradient>
    <linearGradient id="parcel-fade"><stop stop-color="white" stop-opacity="0"/><stop offset=".65" stop-color="white"/></linearGradient>
    <mask id="parcel-grid"><rect width="272" height="164" fill="url(#parcel-fade)"/></mask>
  </defs>
  <rect width="272" height="164" mask="url(#parcel-grid)" fill="url(#parcel-lines)"/>
  <path d="m6 148 72-36-40-20 24-12m132 5 54-27-25-13 48-24" stroke="var(--yellow)" opacity=".7" stroke-width="1.4" fill="none" stroke-dasharray="4 4"/>
  <g fill="var(--yellow)"><ellipse cx="62" cy="80" rx="10" ry="4.3" opacity=".32"/>
    <path fill-rule="evenodd" d="M62 79q-14-17-14-25a14 14 0 1 1 28 0q0 8-14 25Zm0-31a6 6 0 1 0 0 12 6 6 0 1 0 0-12Z"/></g>
  ${parcel(86,18,1.08,'#fffdf9','var(--yellow)','#252122')}
  ${parcel(54,73,.76,'var(--red)','var(--yellow)','white')}
  ${parcel(171,85,.61,'var(--yellow)','#fffdf9','#252122')}
</svg>`;
