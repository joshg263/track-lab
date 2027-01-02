import type { Layout, Track } from './track.ts';
import { runoffFigures } from './runoff.ts';

// Kart track checks. Each one says whether the limit comes from a regulation or is our own assumption.
// This is a design aid, not a homologation check.
export type RuleSet = 'fia1' | 'fia2' | 'fia3' | 'jaf-national' | 'jaf-semi' | 'jaf-restricted';
interface Source { name: string; url?: string }
export interface Check { label: string; value: string; need: string; ok: boolean; source: Source | null; note?: string } // no source: our assumption

const A13: Source = { name: 'FIA Karting Appendix 13', url: 'https://www.fiakarting.com/sites/default/files/2026-09/Appendix%2013%20-%20Licence%20Criteria.pdf' };
const CIK: Source = { name: 'CIK-FIA circuit regulations 2026, 7.1–7.6', url: 'https://www.fiakarting.com/sites/default/files/2026-02/7.1%20%2B%207.2_Pr%C3%A9pa%20RCIRC%20PI%20%2B%20PII%202026.pdf' };
const JAF: Source = { name: 'JAF kart course rules 2025, article 11', url: 'https://motorsports.jaf.or.jp/-/media/1/3375/3379/3400/3462/3465/3488/2025_jaf_kart_kitei_course_kounin_20250401.pdf' };

// What the editor allows. Wider than the rules, so that breaking one shows up as a failed check.
export const KART_LIMITS = { width: [5, 13] as [number, number], radius: [6, 80] as [number, number], grade: [2, 12] as [number, number], dig: [0, 12] as [number, number], bank: 8, stands: 4 };

interface Limits {
  id: RuleSet; name: string; fia: boolean;
  length: [number, number]; width: number; startWidth: number; widest?: number;
  start?: [number, number]; longest: number; toFirst: number; fromLast?: number; gap: number; verge: number; curves?: boolean;
}
export const RULE_SETS: Limits[] = [
  { id: 'fia1', name: 'FIA Karting Grade 1', fia: true, length: [1100, 1699], width: 8, startWidth: 8, start: [120, 200], longest: 200, toFirst: 50, fromLast: 70, gap: 6, verge: 1.8 },
  { id: 'fia2', name: 'FIA Karting Grade 2', fia: true, length: [1000, 1699], width: 7, startWidth: 8, start: [120, 200], longest: 200, toFirst: 50, fromLast: 70, gap: 6, verge: 1.8 },
  { id: 'fia3', name: 'FIA Karting Grade 3', fia: true, length: [800, 1699], width: 6, startWidth: 7, start: [100, 170], longest: 150, toFirst: 50, gap: 6, verge: 1.8 },
  { id: 'jaf-national', name: 'JAF national', fia: false, length: [800, 1500], width: 7, startWidth: 7, widest: 12, longest: 170, toFirst: 50, gap: 4, verge: 2 },
  { id: 'jaf-semi', name: 'JAF semi-national', fia: false, length: [600, 1500], width: 7, startWidth: 7, widest: 12, longest: 170, toFirst: 50, gap: 4, verge: 2, curves: true },
  { id: 'jaf-restricted', name: 'JAF restricted', fia: false, length: [400, 1500], width: 7, startWidth: 7, widest: 12, longest: 170, toFirst: 50, gap: 4, verge: 2, curves: true },
];
export const ruleSet = (l: Pick<Layout, 'rules'>) => RULE_SETS.find((r) => r.id === l.rules) ?? RULE_SETS[2];

// The regulations don't say how gentle a bend may be and still count as straight, so this is our reading.
const STRAIGHT = 1 / 150;
const mod = (i: number, n: number) => ((i % n) + n) % n;

// Lengths of the start straight (before and after the line) and of the longest straight anywhere.
export function straights(t: Track) {
  const on = (i: number) => Math.abs(t.k[mod(i, t.n)]) < STRAIGHT;
  let before = 0, after = 0;
  while (after < t.n && on(after)) after++;
  while (before < t.n && on(-1 - before)) before++;
  let longest = 0, run = 0;
  for (let i = 0; i < t.n * 2; i++) { run = on(i) ? run + 1 : 0; longest = Math.max(longest, Math.min(run, t.n)); }
  return { before: before * t.ds, after: after * t.ds, longest: longest * t.ds };
}
// Narrowest strip of ground between two stretches of road, edge to edge. Neighbours along the lap don't count:
// a stretch is separate once the lap between them is clearly longer than the gap, as round a hairpin.
export function narrowestGap(t: Track) {
  let least = Infinity;
  for (let i = 0; i < t.n; i += 2) for (let j = i + 2; j < t.n; j += 2) {
    const arc = Math.min(j - i, t.n - j + i) * t.ds, d = Math.hypot(t.x[i] - t.x[j], t.y[i] - t.y[j]);
    // Only side by side: straight across from at least one of them.
    if (d < least + 2 * t.half && arc > Math.max(20, d * 1.9) && Math.abs((t.x[j] - t.x[i]) * t.tx[i] + (t.y[j] - t.y[i]) * t.ty[i]) < 2.5) least = Math.min(least, d - 2 * t.half);
  }
  return least;
}
// How far each corner turns, in degrees.
export function turns(l: Pick<Layout, 'corners'>) {
  const c = l.corners, n = c.length;
  return c.map((p, i) => { const a = c[mod(i - 1, n)], b = c[(i + 1) % n], q = Math.atan2(b.y - p.y, b.x - p.x) - Math.atan2(p.y - a.y, p.x - a.x); return Math.abs(Math.atan2(Math.sin(q), Math.cos(q))) * 180 / Math.PI; });
}

export function checkKart(t: Track, l: Layout): Check[] {
  const r = ruleSet(l), out: Check[] = [], m = (v: number) => `${Math.round(v).toLocaleString('en-GB')} m`, main = r.fia ? A13 : JAF, layoutRules = r.fia ? CIK : JAF;
  const add = (label: string, value: string, need: string, ok: boolean, source: Source | null, note?: string) => out.push({ label, value, need, ok, source, ...(note ? { note } : {}) });
  const s = straights(t), start = s.before + s.after;
  add('Length', m(t.length), `${m(r.length[0])} to ${m(r.length[1])}`, t.length >= r.length[0] && t.length <= r.length[1], main);
  const least = Math.max(r.width, r.startWidth);
  add('Width', `${l.width} m`, r.widest ? `${least} to ${r.widest} m` : `${least} m or more`, l.width >= least && l.width <= (r.widest ?? Infinity), main,
    r.startWidth > r.width ? `${r.width} m is enough away from the start straight, but the whole lap has one width here.` : undefined);
  if (r.start) add('Start straight', m(start), `${m(r.start[0])} to ${m(r.start[1])}`, start >= r.start[0] && start <= r.start[1], main);
  add('Longest straight', m(s.longest), `${m(r.longest)} or less`, s.longest <= r.longest, main);
  add('Start line to first corner', m(s.after), `${m(r.toFirst)} or more`, s.after >= r.toFirst, layoutRules, r.id === 'fia3' ? 'Appendix 13 allows 30 m at Grade 3. This uses the stricter figure.' : undefined);
  if (r.fromLast) add('Last corner to start line', m(s.before), `${m(r.fromLast)} or more`, s.before >= r.fromLast, main);
  const gap = narrowestGap(t);
  add('Between stretches of track', Number.isFinite(gap) ? `${Math.max(0, gap).toFixed(1)} m` : 'No neighbours', `${r.gap} m or more`, !t.crossing && gap >= r.gap, layoutRules);
  let slope = 0, bank = 0, verge = Infinity;
  const from = Math.round(s.before / t.ds), to = Math.round(s.after / t.ds);
  if (r.fia) for (let i = -from; i < to; i++) slope = Math.max(slope, Math.abs(t.grade[mod(i, t.n)]) * 100);
  for (let i = 0; i < t.n; i++) { bank = Math.max(bank, Math.abs(t.camber[i]) * 100); verge = Math.min(verge, t.barL[i] - t.half, t.barR[i] - t.half); }
  if (r.fia) add('Slope on the start straight', `${slope.toFixed(1)}%`, '2% or less', slope <= 2.05, CIK);
  else add('Steepest slope', `${t.maxGrade.toFixed(1)}%`, '5% or less', t.maxGrade <= 5.05, JAF);
  add('Banking', `${bank.toFixed(1)}%`, '10% or less', bank <= 10.05, layoutRules);
  if (r.curves) { const q = turns(l), bends = q.filter((v) => v >= 20).length, tight = q.filter((v) => v >= 89).length; add('Curves', `${bends}, ${tight} of 90° or more`, '5 or more, 2 of 90° or more', bends >= 5 && tight >= 2, JAF); }
  add('Verge beside the road', `${verge.toFixed(1)} m`, `${r.verge} m or more`, verge >= r.verge - 0.05, layoutRules);
  if (!r.fia) { const room = Math.min(...t.runoff!.corners.map((c) => c.have)); add('Outside the corners', `${room.toFixed(1)} m at the tightest`, '5 m or more', room >= 4.95, JAF, 'JAF asks this of fast corners and those ending a descent. It is checked at every corner here.'); }
  const bad = t.runoff!.corners.filter((c) => !c.ok).length, kmh = Math.round(runoffFigures(t).absorb * 1.1 * 3.6);
  add('Run-off', bad ? `${bad} ${bad > 1 ? 'corners' : 'corner'} too short` : 'All clear', `${kmh} km/h or less into a barrier`, !bad, null, r.fia ? 'CIK-FIA asks for a simulation but publishes no target.' : undefined);
  return out;
}
