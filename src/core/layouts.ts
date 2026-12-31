import type { Corner, Layout } from './track.ts';

const c = (x: number, y: number, r: number, bank = 0, dz = 0): Corner => ({ x, y, r, bank, dz });

// Three fingers folded between the plain and the hillside, so the hill looks down on most of the lap.
export const TERRACES: Layout = {
  name: 'Terraces', width: 14, dig: 30, grade: 13, stands: 8,
  corners: [
    c(-845, 620, 40, 3), c(-540, 660, 190),  c(-170, 760, 48, 3), c(-150, 500, 60, 2),
    c(-420, 395, 150), c(-690, 480, 24, 3), c(-625, 255, 60), c(-390, 300, 170), c(-130, 200, 42, 4),
    c(-215, -10, 90, 2), c(-430, 115, 70), c(-640, 40, 36, 3), c(-545, -185, 70), c(-270, -150, 170),
    c(-30, -330, 55, 3), c(-110, -500, 75, 2), c(-330, -440, 80), c(-520, -560, 95), c(-845, -560, 52, 3),
  ],
};

// Flat out up the western plain, over the hill through the saddle, down the ravine and home.
export const RAVINE: Layout = {
  name: 'Ravine Ring', width: 14, dig: 36, grade: 14, stands: 7,
  corners: [
    c(-640, -470, 62, 2), c(-610, 690, 34, 2), c(-400, 600, 70), c(-235, 745, 80),
    c(-40, 590, 120, 2), c(150, 650, 170), c(330, 640, 62, 4), c(455, 425, 75, 3),
    c(585, 260, 85, 3), c(490, 20, 105, 2), c(600, -190, 75, 2), c(535, -455, 26, 3),
    c(330, -345, 62), c(150, -490, 80), c(-60, -400, 170), c(-300, -520, 260),
  ],
};

export interface OldLayout { name: string; track_width_m?: number; control_points: { x: number; y: number }[] }
export function fromControlPoints(name: string, old: OldLayout): Layout {
  return { name, width: old.track_width_m ?? 14, dig: 26, grade: 14, stands: 7, corners: old.control_points.map((p) => c(p.x, p.y, 90)) };
}
