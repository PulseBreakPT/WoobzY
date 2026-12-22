// Cais isométrico: volumes prontos a expedir. Desenhado em código, sem pedidos a terceiros.
const U = 46, C = Math.cos(Math.PI / 6) * U, S = U / 2;
const at = (x, y, z) => [430 + (x - y) * C, 330 + (x + y) * S - z * U];
const path = points => "M" + points.map(p => p.map(n => n.toFixed(1)).join(" ")).join("L") + "Z";
const tones = {
  yellow: ["#ffe04a", "#f3bd00", "#cf9500"], red: ["#e8304a", "#b50d29", "#8d0a20"],
  paper: ["#fffaf0", "#ddd5cc", "#b9afa7"], carbon: ["#5b5154", "#3d3537", "#2e2829"],
};

// x, y, z: origem. w, d, h: dimensões. A fita marca o topo e a face esquerda.
function Crate({ x, y, z = 0, w, d, h, tone, tape, label }) {
  const [top, left, right] = tones[tone], t = z + h, m = x + w / 2, s = 0.14;
  return <g strokeLinejoin="round">
    <path fill={top} d={path([at(x, y, t), at(x + w, y, t), at(x + w, y + d, t), at(x, y + d, t)])} />
    <path fill={left} d={path([at(x, y + d, t), at(x + w, y + d, t), at(x + w, y + d, z), at(x, y + d, z)])} />
    <path fill={right} d={path([at(x + w, y, t), at(x + w, y + d, t), at(x + w, y + d, z), at(x + w, y, z)])} />
    {tape && <path fill={tape} d={path([at(m - s, y, t), at(m + s, y, t), at(m + s, y + d, t), at(m + s, y + d, t - h * .38), at(m - s, y + d, t - h * .38), at(m - s, y + d, t)])} />}
    {label && <>
      <path fill="#fffdf8" d={path([at(x + w, y + d - .2, z + .62), at(x + w, y + d - .95, z + .62), at(x + w, y + d - .95, z + .16), at(x + w, y + d - .2, z + .16)])} />
      {[.3, .4, .46, .58, .66, .8].map(o => <path key={o} stroke="#1f1b1c" strokeWidth={o === .4 || o === .66 ? 4 : 2} d={`M${at(x + w, y + d - o, z + .54).join(" ")}L${at(x + w, y + d - o, z + .27).join(" ")}`} />)}
    </>}
  </g>;
}
const lines = Array.from({ length: 13 }, (_, i) => i - 3);

export default function DockScene() {
  return <svg className="auth-scene" viewBox="0 0 860 720" aria-hidden="true" focusable="false">
    <g stroke="#fff" strokeOpacity=".08" strokeWidth="1.2">
      {lines.map(i => <path key={"a" + i} d={`M${at(i, -3, 0).join(" ")}L${at(i, 9, 0).join(" ")}`} />)}
      {lines.map(i => <path key={"b" + i} d={`M${at(-3, i, 0).join(" ")}L${at(9, i, 0).join(" ")}`} />)}
    </g>
    <path fill="none" stroke="#ffda08" strokeWidth="3" strokeDasharray="16 12" d={path([at(-.6, -.6, 0), at(6.6, -.6, 0), at(6.6, 6.6, 0), at(-.6, 6.6, 0)])} />
    <Crate x={0} y={0} w={2} d={2} h={2.1} tone="carbon" />
    <Crate x={2.2} y={0} w={1.8} d={1.8} h={1.3} tone="paper" tape="#c7102e" />
    <Crate x={0} y={2.2} w={1.8} d={1.8} h={1.5} tone="red" tape="#fff6df" />
    <Crate x={.2} y={.2} z={2.1} w={1.5} d={1.5} h={1} tone="yellow" tape="#1f1b1c" />
    <Crate x={4.4} y={.3} w={1.5} d={1.5} h={.95} tone="yellow" tape="#1f1b1c" label />
    <Crate x={2.2} y={2.2} w={2.3} d={2.3} h={1.7} tone="yellow" tape="#1f1b1c" label />
    <Crate x={0} y={4.5} w={1.4} d={1.4} h={.9} tone="paper" label />
    <Crate x={2.5} y={2.5} z={1.7} w={1.35} d={1.35} h={.85} tone="paper" tape="#c7102e" label />
    <Crate x={5} y={2.8} w={1.3} d={1.3} h={.8} tone="red" tape="#fff6df" label />
    <Crate x={2.7} y={5} w={1.2} d={1.2} h={.75} tone="carbon" tape="#ffda08" label />
  </svg>;
}
