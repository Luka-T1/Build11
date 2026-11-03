// Guidance for beginners: checks the input data and the proposed design against recognised
// guidelines and explains what should be checked. Every tip cites its source.
import { compass } from './geometry.js';

// lvl: 'warn' – likely problem, 'tip' – recommendation, 'info' – note about the data
export function adviseDesign(sim, analyticCaps, scene) {
  const out = [];
  const { aps, moves, design } = sim;
  const type = design.type, p = design.params || {};
  const name = (a) => `${compass(a.bearing)}${a.name ? ` (${a.name})` : ''}`;

  // 1) data reliability
  const est = scene.approaches.filter((a) => a.lanesIn > 0 && /^estimate/.test(a.source));
  const tt = scene.approaches.filter((a) => a.lanesIn > 0 && /TomTom/.test(a.source));
  if (est.length) out.push({ lvl: 'info', t: 'Flows are estimated', d: `For ${est.map(name).join(', ')} the flow is estimated from the road class. Results are indicative – import a traffic count (Excel) for a real project.` });
  else if (tt.length) out.push({ lvl: 'info', t: 'Flows are estimated from speeds', d: 'TomTom measures speeds, not vehicle counts. Flow is derived from the ratio of current to free-flow speed. Import a count for a real project.' });

  // 2) capacity per approach (analytical, HCM)
  aps.forEach((a, i) => {
    const c = analyticCaps[i];
    if (!c || a.lanesIn === 0) return;
    const vc = a.volEff / c;
    if (vc > 1) out.push({ lvl: 'warn', t: `Approach ${name(a)} is over capacity`, d: `Volume-to-capacity ratio v/c = ${vc.toFixed(2)}. The queue will grow without limit. Add a lane, change the control or divert part of the traffic.` });
    else if (vc > 0.85) out.push({ lvl: 'tip', t: `Approach ${name(a)} is near capacity`, d: `v/c = ${vc.toFixed(2)}. Above 0.85 delay rises sharply and a small change in traffic causes long queues.` });
  });

  // 3) rules per design type
  const major2 = () => {
    // the two busiest approaches = the major road
    const sorted = aps.filter((a) => a.lanesIn > 0).slice().sort((x, y) => y.volume - x.volume);
    return sorted;
  };
  if (type === 'signal') {
    const s = major2();
    const maj = (s[0]?.volume || 0) + (s[1]?.volume || 0), minor = s[2]?.volume || 0;
    const multi = Math.max(...aps.map((a) => a.lanesIn)) >= 2;
    const [mReq, nReq] = multi ? [600, 200] : [500, 150];
    if (maj < mReq * 0.7 || minor < nReq * 0.7) out.push({ lvl: 'tip', t: 'A signal may not be warranted', d: `Under MUTCD 4C.02 (Condition 1A) a signal is warranted when the major road carries at least ${mReq} veh/h and the minor road at least ${nReq} veh/h for 8 hours a day. Here the major road has ${Math.round(maj)} and the minor ${Math.round(minor)} veh/h in the analysed hour. With light traffic a signal usually increases delay.` });
    if ((p.phasing || 'two') !== 'protLeft' && !p.leftBay) {
      // permitted left from a lane shared with through traffic: one waiting vehicle blocks the whole lane
      for (const a of aps) {
        if (!a.lanesIn || !a.laneTurns) continue;
        const shared = a.laneTurns.some((t) => t.includes('L') && t.includes('T'));
        const left = Object.values(moves).find((m) => m.from === a.idx && m.move === 'L');
        if (!shared || !left || left.volume < 30) continue;
        const opp = Object.values(moves).filter((o) => o.move !== 'L' && sim.conflicts[left.key]?.has(o.key) && Math.abs(((aps[o.from].bearing - a.bearing + 540) % 360) - 180) > 135);
        const oppVol = opp.reduce((x, o) => x + o.volume, 0);
        if (oppVol > 300) { out.push({ lvl: 'warn', t: `Left from ${name(a)} blocks the through lane`, d: `A vehicle waiting to turn left (${Math.round(left.volume)} veh/h) also stops the through vehicles behind it, because the opposing flow (${Math.round(oppVol)} veh/h) rarely leaves a gap. Add a left-turn lane or a protected left (HCM: "de facto" left lane).` }); break; }
      }
    }
    if ((p.phasing || 'two') === 'two') {
      for (const m of Object.values(moves)) {
        if (m.move !== 'L') continue;
        const opp = Object.values(moves).filter((o) => o.move === 'T' && o.to === m.from && o.from !== m.from);
        const oppVol = opp.reduce((x, o) => x + o.volume, 0);
        const oppLanes = Math.max(1, ...opp.map((o) => aps[o.from].allowed.T.length));
        const lim = oppLanes === 1 ? 50000 : oppLanes === 2 ? 90000 : 110000;
        if (m.volume * oppVol > lim || m.volume > 240) {
          out.push({ lvl: 'tip', t: `Left turn from ${name(aps[m.from])} should be protected`, d: `Left ${Math.round(m.volume)} veh/h × opposing flow ${Math.round(oppVol)} veh/h = ${Math.round(m.volume * oppVol).toLocaleString('en-US')} (limit ${lim.toLocaleString('en-US')}, ITE/FHWA guidance). Choose the "4 phases (protected left)" plan and a dedicated left-turn lane.` });
          break;
        }
      }
    }
  }
  if (type === 'roundabout') {
    const D = 2 * (p.radius || 16), lanes = p.ringLanes || 1;
    if (lanes === 1 && D < 27) out.push({ lvl: 'tip', t: 'This is a mini-roundabout', d: `Inscribed diameter ${D} m. Per FHWA (NCHRP 672) a mini-roundabout is 14–27 m and its central island must be traversable by trucks and buses.` });
    if (lanes === 1 && D > 55) out.push({ lvl: 'tip', t: 'Diameter is large for one lane', d: `Inscribed diameter ${D} m. A single-lane roundabout is usually 27–55 m (FHWA). A larger diameter raises circulating speed.` });
    if (lanes === 2 && D < 46) out.push({ lvl: 'warn', t: 'Diameter is small for two lanes', d: `Inscribed diameter ${D} m. A two-lane roundabout is usually 46–67 m (FHWA, NCHRP 672); otherwise trucks cannot stay in their lane.` });
    const tot = aps.reduce((x, a) => x + (a.lanesIn > 0 ? a.volEff : 0), 0);
    if (lanes === 1 && tot > 2500) out.push({ lvl: 'tip', t: 'Heavy traffic for a single-lane roundabout', d: `A total of ${Math.round(tot)} veh/h enters the intersection. A single-lane roundabout usually works well up to about 2,000–2,500 veh/h; consider two lanes.` });
  }
  if (type === 'allstop') {
    const tot = aps.reduce((x, a) => x + a.volume, 0);
    if (tot > 1800) out.push({ lvl: 'warn', t: 'Too much traffic for an all-way STOP', d: `A total of ${Math.round(tot)} veh/h. The capacity of this type of intersection is about 1,600–1,800 veh/h in total (HCM 7, ch. 21).` });
  }
  if (type === 'priority') {
    const minorAps = aps.filter((a) => a.lanesIn > 0 && !sim.controller.major.has(a.idx));
    const majorVol = aps.filter((a) => sim.controller.major.has(a.idx)).reduce((x, a) => x + a.volume, 0);
    if (majorVol > 1500 && minorAps.some((a) => a.split.L > 0 && a.volume > 100)) out.push({ lvl: 'tip', t: 'Minor-road left across a heavy major flow', d: `The major road carries ${Math.round(majorVol)} veh/h. A left turn from the minor road then rarely finds a big enough gap (critical headway 7.1 s, HCM 7). Consider a roundabout or a signal.` });
  }

  // 4) pedestrians
  for (const a of aps) {
    if (!a.cw) continue;
    const lanesCross = a.lanesIn + a.lanesOut;
    if (type !== 'signal' && lanesCross >= 4) out.push({ lvl: 'warn', t: `Unsignalised crossing over ${lanesCross} lanes (${name(a)})`, d: 'On a crossing over several lanes in the same direction, a vehicle in one lane hides the pedestrian from the driver in the next ("multiple threat"). Consider a signal, a refuge island or fewer lanes (FHWA STEP).' });
    if (type !== 'signal' && a.cw.peds > 400) out.push({ lvl: 'tip', t: `Many pedestrians on crossing ${name(a)}`, d: `${a.cw.peds} ped/h on a zebra crossing keep stopping traffic. Consider a pedestrian signal.` });
  }
  if (sim.banned.length) out.push({ lvl: 'info', t: 'Some movements are banned by arrows', d: sim.banned.map((b) => `${name(aps[b.from])}: ${b.move === 'L' ? 'left' : b.move === 'R' ? 'right' : 'through'} (${Math.round(b.volume)} veh/h)`).join('; ') + '. These vehicles are left out of the simulation – in reality they will look for another route.' });
  return out;
}

export const GLOSSARY = [
  ['Level of service (LOS)', 'A grade for how the intersection performs, from A (no waiting) to F (congestion), based on average vehicle delay. HCM 7 thresholds: signals 10/20/35/55/80 s, other intersections 10/15/25/35/50 s. If v/c exceeds 1, the grade is F regardless of delay.'],
  ['Control delay', 'How many seconds a vehicle loses because of the intersection: slowing down, queueing, stopping and accelerating again, compared with driving through without it.'],
  ['Flow (veh/h)', 'Number of vehicles arriving on an approach in one hour. A count is the most accurate source; otherwise the app estimates it.'],
  ['Capacity', 'The largest number of vehicles an approach can discharge in an hour under the given control.'],
  ['v/c', 'Volume-to-capacity ratio. Up to 0.85 the intersection is stable, 0.85–1.0 is near the limit, above 1.0 the queue grows without limit.'],
  ['Peak hour', 'The hour of the day with the most traffic (usually 7–9 or 15–18). The intersection is designed for it.'],
  ['Daily profile', 'How traffic changes through the day relative to the peak hour. Used when there is no count for every hour.'],
  ['Heavy vehicles', 'Trucks and buses. They accelerate more slowly and take more space, so they reduce capacity.'],
  ['Cycle', 'The time a signal takes to run through all phases and return to the start (usually 40–120 s).'],
  ['Phase', 'The part of the cycle in which certain movements have green at the same time.'],
  ['Webster', 'A method for the optimal cycle length: C = (1.5·L + 5) / (1 − Y), where L is lost time and Y is the sum of critical flow ratios.'],
  ['Saturation flow', 'How many vehicles pass through one lane in an hour of continuous green. Urban conditions: about 1,750–1,900 veh/h.'],
  ['Permitted left', 'A left turn on green, yielding to oncoming traffic.'],
  ['Protected left', 'A left turn in its own phase while opposing traffic has red. Safer, but lengthens the cycle.'],
  ['Supplementary green arrow', 'A green right-turn arrow shown with the red light: the driver may turn right but must yield to all vehicles and pedestrians.'],
  ['Exclusive pedestrian phase', 'A phase in which all vehicles stop and pedestrians cross on every crossing at once.'],
  ['Critical headway (tc)', 'The shortest gap in the major flow that a minor-road driver accepts to enter. HCM 7: major left 4.1 s, minor right 6.2 s, through 6.5 s, left 7.1 s.'],
  ['Follow-up headway (tf)', 'The time between two vehicles from the same queue that use the same gap.'],
  ['Inscribed diameter', 'Roundabout diameter measured to the outer edge of the carriageway. One lane 27–55 m, two lanes 46–67 m (FHWA).'],
  ['95th percentile queue', 'The queue length not exceeded 95% of the time. Used to size turn lanes.'],
  ['Microsimulation', 'Every vehicle is modelled individually: it accelerates, brakes and picks a gap like a real driver. The run is repeated several times with different random arrivals.'],
];
