import { describe, expect, it } from 'vitest';
import { DROP_COUNT, DURATION, droplet, leadEdge, place, shapes, trailEdge, type Stage } from './liquidMotion';

const stage = (o: Partial<Stage> = {}): Stage => ({ width: 780, height: 662, stacked: false, panel: 208, mirrored: false, ...o });

describe('liquid sign-in motion', () => {
  it('ends exactly where the way back starts, so the switch between them cannot jump', () => {
    const rest = leadEdge(0);
    trailEdge(DURATION).forEach((x, i) => expect(x).toBeCloseTo(1 - rest[i], 5));
    expect(Math.min(...leadEdge(DURATION))).toBeGreaterThan(1);
    expect(Math.max(...trailEdge(0))).toBeLessThan(0);
    const there = place(stage(), 'trail', trailEdge(DURATION)[3], 0.5);
    const back = place(stage({ mirrored: true }), 'lead', rest[3], 0.5);
    expect(there[0]).toBeCloseTo(back[0], 3);
  });

  it('rests at the edge of the green panel on phones, above and below the form', () => {
    const s = stage({ width: 358, height: 700, stacked: true });
    expect(place(s, 'lead', 0.5, 0)[1]).toBeCloseTo(208);
    expect(place({ ...s, mirrored: true }, 'lead', 0.5, 0)[1]).toBeCloseTo(700 - 208);
    expect(place(s, 'trail', 0.5, 0)[1]).toBeCloseTo(700 - 208);
  });

  it('the front edge never falls behind the back edge, and every path is drawable', () => {
    for (let t = 0; t <= DURATION; t += 1 / 60) {
      leadEdge(t).forEach((x, i) => expect(x).toBeGreaterThan(trailEdge(t)[i]));
      for (const s of [stage(), stage({ mirrored: true }), stage({ stacked: true, width: 358 })]) {
        expect(Object.values(shapes(s, t)).join()).not.toMatch(/NaN|Infinity|undefined/);
        for (let i = 0; i < DROP_COUNT; i += 1) {
          const drop = droplet(s, i, t);
          if (drop) expect(drop.rx).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });
});
