// Katalog saobraćajnih znakova (oblici i boje po Pravilniku o saobraćajnoj signalizaciji).
// Svaki znak se crta kao SVG. Polje fx opisuje uticaj na simulaciju; znakovi bez fx su samo prikaz.
const RED = '#c8102e', BLUE = '#1f5fbf', YEL = '#f6c500', BLK = '#161616', WHT = '#ffffff', GRN = '#1b7a3e';

const S = (d, c, w = 9) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const F = (d, c) => `<path d="${d}" fill="${c}"/>`;
const C = (x, y, r, c) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`;
const T = (t, c, size = 40, y = 64) => `<text x="50" y="${y}" font-size="${size}" font-weight="700" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" fill="${c}">${t}</text>`;
const mir = (g) => `<g transform="translate(100 0) scale(-1 1)">${g}</g>`;

// piktogrami u polju 100×100
const G = {
  up: (c) => S('M50 88V32', c, 11) + F('M28 40L50 10L72 40Z', c),
  left: (c) => S('M60 90V54q0-16-16-16H36', c, 11) + F('M38 18L12 38L38 58Z', c),
  right: (c) => mir(G.left(c)),
  upRight: (c) => S('M40 90V30', c, 10) + F('M22 36L40 10L58 36Z', c) + S('M40 70q0-16 16-16h12', c, 10) + F('M66 38L90 54L66 70Z', c),
  upLeft: (c) => mir(G.upRight(c)),
  leftRight: (c) => S('M50 90V58q0-14-14-14H30M50 58q0-14 14-14h6', c, 10) + F('M32 28L10 44L32 60Z', c) + F('M68 28L90 44L68 60Z', c),
  uturn: (c) => S('M66 90V44a16 16 0 0 0-32 0v18', c, 11) + F('M18 58L34 84L50 58Z', c),
  keepRight: (c) => S('M30 26L64 60', c, 12) + F('M76 42L78 78L42 76Z', c),
  keepLeft: (c) => mir(G.keepRight(c)),
  round: (c) => [0, 120, 240].map((r) => `<g transform="rotate(${r} 50 50)">${S('M27 38a26 26 0 0 1 34-14', c, 8)}${F('M58 12L76 30L52 34Z', c)}</g>`).join(''),
  twoWay: (c) => S('M34 86V30', c, 9) + F('M18 36L34 10L50 36Z', c) + S('M66 14V70', c, 9) + F('M50 64L66 90L82 64Z', c),
  ped: (c) => C(55, 13, 9, c) + S('M52 28L46 56L58 74L56 92M46 56L36 92M50 34L36 48L32 62M52 34L64 48L76 52', c, 8),
  kids: (c) => `<g transform="translate(-6 8) scale(.85)">${G.ped(c)}</g><g transform="translate(40 26) scale(.62)">${G.ped(c)}</g>`,
  bike: (c) => S('M24 70a15 15 0 1 0 .1 0M76 70a15 15 0 1 0 .1 0', c, 6) + S('M24 70L42 42H66L76 70M42 42L54 70L66 42M36 34H48M62 30l4 12', c, 6),
  car: (c) => F('M12 64V50l12-18h52l12 18v14Z', c) + C(28, 66, 9, c) + C(72, 66, 9, c) + F('M28 36h44l8 12H20Z', '#fff'),
  truck: (c) => F('M6 26h54v38H6zM60 38h20l14 14v12H60z', c) + C(22, 68, 9, c) + C(76, 68, 9, c),
  bus: (c) => F('M8 24h84v42H8z', c) + F('M14 30h14v14H14zM32 30h14v14H32zM50 30h14v14H50zM68 30h18v14H68z', '#fff') + C(26, 70, 8, c) + C(74, 70, 8, c),
  moto: (c) => S('M22 68a13 13 0 1 0 .1 0M78 68a13 13 0 1 0 .1 0', c, 6) + F('M30 56h34l10-14h8l-6 18H30z', c) + S('M64 42l8-12h8', c, 5),
  tractor: (c) => S('M28 66a18 18 0 1 0 .1 0', c, 8) + C(78, 72, 9, c) + F('M40 30h22v26H40zM62 44h24v20H62z', c),
  horse: (c) => F('M20 46h40l14-18 10 4-6 16-6 4v28h-8V62H34v18h-8V56l-8 4z', c),
  cow: (c) => F('M14 40h52l8-10h12l-2 16-10 4v30h-8V64H32v16h-8V50l-10-4z', c),
  deer: (c) => F('M18 48h44l10-12h10l-4 14-6 4v26h-8V64H34v16h-8V56l-10-2z', c) + S('M74 34l-6-16M74 34l6-18M68 22l-8-4M80 22l8-6', c, 4),
  plane: (c) => F('M46 10h8l4 30 32 14v8l-32-6-2 22 10 8v6l-16-4-16 4v-6l10-8-2-22-32 6v-8l32-14z', c),
  signal: () => F('M34 8h32v84H34z', BLK) + C(50, 24, 9, RED) + C(50, 50, 9, YEL) + C(50, 76, 9, '#1aa64a'),
  works: (c) => C(38, 18, 8, c) + S('M38 30L44 58L34 90M44 58L58 88M40 38L60 50L76 40', c, 8) + S('M76 40L84 72', c, 6) + F('M58 94q18-24 38 0z', c),
  excl: (c) => F('M43 10h14l-3 56h-8z', c) + C(50, 82, 8, c),
  cross: (c) => F('M41 6h18v88H41zM6 41h88v18H6z', c),
  tRight: (c) => F('M40 6h20v88H40zM60 44h32v12H60z', c),
  tLeft: (c) => mir(G.tRight(c)),
  tSide: (c) => F('M6 30h88v18H6zM42 48h16v46H42z', c),
  yJunc: (c) => F('M42 94V54L18 18l12-8 20 30 20-30 12 8-24 36v40z', c),
  curveR: (c) => S('M36 92V62q0-16 16-28l10-10', c, 12) + F('M50 18L78 8L72 38Z', c),
  curveL: (c) => mir(G.curveR(c)),
  dCurve: (c) => S('M40 94V80c0-14 22-14 22-28S40 38 40 26V22', c, 11) + F('M24 26L40 4L56 26Z', c),
  narrow: (c) => S('M24 94V66L38 42V6M76 94V66L62 42V6', c, 9),
  narrowR: (c) => S('M30 94V6M74 94V66L58 42V6', c, 9),
  narrowL: (c) => mir(G.narrowR(c)),
  bumpy: (c) => F('M6 84q14-30 28 0q16-30 30 0q14-30 30 0v8H6z', c),
  hump: (c) => F('M6 84q44-50 88 0v8H6z', c),
  slippery: (c) => `<g transform="translate(10 -6) scale(.8)">${G.car(c)}</g>` + S('M28 66q10 12 0 26M50 66q10 12 0 26M72 66q10 12 0 26', c, 5),
  upHill: (c) => F('M6 86h88V22z', c) + T('10%', '#fff', 22, 78),
  downHill: (c) => mir(F('M6 86h88V22z', c)) + T('10%', '#fff', 22, 78),
  rocks: (c) => F('M54 6h40v88H54z', c) + C(38, 30, 7, c) + C(28, 52, 6, c) + C(40, 70, 8, c),
  wind: (c) => S('M16 92V12', c, 7) + F('M20 14L86 26v22L20 54z', c),
  queue: (c) => `<g transform="translate(14 -16) scale(.72)">${G.car(c)}</g><g transform="translate(14 32) scale(.72)">${G.car(c)}</g>`,
  tunnel: (c) => F('M8 92V50a42 42 0 0 1 84 0v42H74V54a24 24 0 0 0-48 0v38z', c),
  tram: (c) => F('M14 30h72v40H14z', c) + S('M50 30V14M38 8h24', c, 5) + F('M20 36h18v14H20zM62 36h18v14H62z', '#fff'),
  rail: (c) => F('M6 36h88v10H6zM6 58h88v10H6zM14 30h8v46h-8zM46 30h8v46h-8zM78 30h8v46h-8z', c),
  train: (c) => F('M10 40h44v30H10zM54 52h32v18H54zM20 24h12v16H20z', c) + C(24, 74, 8, c) + C(48, 74, 8, c) + C(74, 74, 8, c),
  horn: (c) => F('M14 38h14l30-20v64L28 62H14z', c) + S('M70 34q10 16 0 32M80 24q16 26 0 52', c, 5),
  fuel: (c) => F('M22 18h36v66H22z', c) + F('M30 26h20v18H30z', '#fff') + S('M58 40h10v34q0 8 8 8t8-8V40l-10-14', c, 6),
  bed: (c) => F('M10 40h10v14h70v26h-8v-8H20v8h-10z M24 40h22v12H24z', c),
  phone: (c) => F('M22 30q28-22 56 0v10H62v-6q-12-6-24 0v6H22zM28 46h44l8 34H20z', c),
  wrench: (c) => S('M26 76L62 40', c, 12) + S('M58 26a16 16 0 1 0 18 18', c, 10),
  stairs: (c) => F('M8 86h22V70h20V54h20V38h22v48z', c) + `<g transform="translate(-4 -8) scale(.55)">${G.ped(c)}</g>`,
  house: (c) => F('M10 50L34 28l24 22v34H10z', c) + `<g transform="translate(44 18) scale(.6)">${G.ped(c)}</g>`,
};

// oblici znakova
const tri = (g) => `<path d="M50 6L95 88H5Z" fill="${WHT}" stroke="${RED}" stroke-width="9" stroke-linejoin="round"/><g transform="translate(50 62) scale(.43) translate(-50 -50)">${g}</g>`;
const ring = (g, slash) => `<circle cx="50" cy="50" r="43" fill="${WHT}" stroke="${RED}" stroke-width="11"/><g transform="translate(50 50) scale(.6) translate(-50 -50)">${g}</g>${slash ? `<path d="M23 23L77 77" stroke="${RED}" stroke-width="9"/>` : ''}`;
const ringT = (t, size = 38) => `<circle cx="50" cy="50" r="43" fill="${WHT}" stroke="${RED}" stroke-width="11"/>${T(t, BLK, size, 50 + size * 0.36)}`;
const endT = (t, size = 36) => `<circle cx="50" cy="50" r="45" fill="${WHT}" stroke="#555" stroke-width="2"/>${T(t, '#888', size, 50 + size * 0.36)}<path d="M20 80L80 20M26 86L86 26M14 74L74 14" stroke="#555" stroke-width="3"/>`;
const blue = (g, s = 0.62) => `<circle cx="50" cy="50" r="46" fill="${BLUE}"/><g transform="translate(50 50) scale(${s}) translate(-50 -50)">${g}</g>`;
const sq = (g, bg = BLUE, s = 0.7) => `<rect x="5" y="5" width="90" height="90" rx="8" fill="${bg}"/><g transform="translate(50 50) scale(${s}) translate(-50 -50)">${g}</g>`;
const sqPanel = (g) => `<rect x="5" y="5" width="90" height="90" rx="8" fill="${BLUE}"/><rect x="16" y="16" width="68" height="68" rx="3" fill="${WHT}"/><g transform="translate(50 50) scale(.56) translate(-50 -50)">${g}</g>`;
const dims = (t, vertical) => ringT(t, 26) + (vertical ? F('M42 12h16l-8 10zM42 88h16l-8-10z', BLK) : F('M12 42v16l10-8zM88 42v16l-10-8z', BLK));

const W = [ // opasnost
  ['curveR', 'Opasna krivina udesno', G.curveR], ['curveL', 'Opasna krivina ulevo', G.curveL], ['dCurve', 'Dvostruka krivina', G.dCurve],
  ['upHill', 'Opasan uspon', G.upHill], ['downHill', 'Opasna nizbrdica', G.downHill],
  ['narrow', 'Suženje puta', G.narrow], ['narrowR', 'Suženje sa desne strane', G.narrowR], ['narrowL', 'Suženje sa leve strane', G.narrowL],
  ['bumpy', 'Neravan kolovoz', G.bumpy], ['hump', 'Izbočina na putu', G.hump], ['slippery', 'Klizav kolovoz', G.slippery],
  ['rocks', 'Odron', G.rocks], ['wind', 'Bočni vetar', G.wind], ['works', 'Radovi na putu', G.works],
  ['wCross', 'Raskrsnica', G.cross], ['wTRight', 'Ukrštanje sa sporednim putem desno', G.tRight], ['wTLeft', 'Ukrštanje sa sporednim putem levo', G.tLeft],
  ['wTSide', 'Kraj puta – T raskrsnica', G.tSide], ['wY', 'Račvanje', G.yJunc], ['wRound', 'Kružni tok', G.round], ['wSignal', 'Semafor', G.signal],
  ['wPed', 'Pešaci na putu', G.ped, { crosswalk: true }], ['wKids', 'Deca na putu', G.kids], ['wBike', 'Biciklisti', G.bike],
  ['wCow', 'Domaće životinje', G.cow], ['wDeer', 'Divljač', G.deer], ['wTwoWay', 'Dvosmerni saobraćaj', G.twoWay],
  ['wTram', 'Tramvaj', G.tram], ['wRailGate', 'Prelaz preko pruge sa branicima', G.rail], ['wTrain', 'Prelaz preko pruge bez branika', G.train],
  ['wPlane', 'Nisko leteći avioni', G.plane], ['wTunnel', 'Tunel', G.tunnel], ['wQueue', 'Kolona vozila', G.queue], ['wDanger', 'Opasnost na putu', G.excl],
].map(([key, name, g, fx]) => ({ key, name, cat: 'opasnost', svg: tri(g(BLK)), fx }));

const SPEED = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130];
const P = [ // izričite naredbe – zabrane
  ['noBoth', 'Zabrana saobraćaja u oba smera', ring('', false)],
  ['noEntry', 'Zabrana saobraćaja u jednom smeru', `<circle cx="50" cy="50" r="46" fill="${RED}"/><rect x="18" y="41" width="64" height="18" fill="${WHT}"/>`, { noEntry: true }],
  ['noCar', 'Zabrana za putnička vozila', ring(G.car(BLK))], ['noTruck', 'Zabrana za teretna vozila', ring(G.truck(BLK))],
  ['noBus', 'Zabrana za autobuse', ring(G.bus(BLK))], ['noMoto', 'Zabrana za motocikle', ring(G.moto(BLK))],
  ['noTractor', 'Zabrana za traktore', ring(G.tractor(BLK))], ['noBike', 'Zabrana za bicikle', ring(G.bike(BLK))],
  ['noPed', 'Zabrana za pešake', ring(G.ped(BLK))], ['noHorse', 'Zabrana za zaprežna vozila', ring(G.horse(BLK))],
  ['noLeft', 'Zabrana skretanja ulevo', ring(G.left(BLK), true), { ban: 'L' }],
  ['noRight', 'Zabrana skretanja udesno', ring(G.right(BLK), true), { ban: 'R' }],
  ['noUturn', 'Zabrana polukružnog okretanja', ring(G.uturn(BLK), true)],
  ['noOvertake', 'Zabrana preticanja', ring(`<g transform="translate(0 26) scale(.5)">${G.car(RED)}</g><g transform="translate(50 26) scale(.5)">${G.car(BLK)}</g>`)],
  ['noOvertakeT', 'Zabrana preticanja teretnim vozilima', ring(`<g transform="translate(0 26) scale(.5)">${G.truck(RED)}</g><g transform="translate(50 26) scale(.5)">${G.car(BLK)}</g>`)],
  ...SPEED.map((v) => [`speed${v}`, `Ograničenje brzine ${v} km/h`, ringT(v, v >= 100 ? 32 : 40), { speed: v }]),
  ['endSpeed', 'Prestanak ograničenja brzine', endT(60)],
  ['endAll', 'Prestanak svih zabrana', endT('')],
  ['noHorn', 'Zabrana zvučnih signala', ring(G.horn(BLK), true)],
  ['maxWeight', 'Ograničenje mase', ringT('5t', 34)], ['maxAxle', 'Ograničenje osovinskog opterećenja', ringT('8t', 30)],
  ['maxHeight', 'Ograničenje visine', dims('3.5m', true)], ['maxWidth', 'Ograničenje širine', dims('2.5m', false)], ['maxLength', 'Ograničenje dužine', dims('12m', false)],
  ['noStopping', 'Zabrana zaustavljanja i parkiranja', `<circle cx="50" cy="50" r="43" fill="${BLUE}" stroke="${RED}" stroke-width="11"/><path d="M23 23L77 77M77 23L23 77" stroke="${RED}" stroke-width="9"/>`],
  ['noParking', 'Zabrana parkiranja', `<circle cx="50" cy="50" r="43" fill="${BLUE}" stroke="${RED}" stroke-width="11"/><path d="M23 23L77 77" stroke="${RED}" stroke-width="9"/>`],
  ['oncoming', 'Prvenstvo za vozila iz suprotnog smera', ring(S('M34 88V30', RED, 9) + F('M18 36L34 10L50 36Z', RED) + S('M66 12V70', BLK, 9) + F('M50 64L66 90L82 64Z', BLK))],
].map(([key, name, svg, fx]) => ({ key, name, cat: 'zabrana', svg, fx }));

const M = [ // obaveze
  ['onlyUp', 'Obavezan smer pravo', G.up, { only: ['T'] }], ['onlyRight', 'Obavezan smer udesno', G.right, { only: ['R'] }],
  ['onlyLeft', 'Obavezan smer ulevo', G.left, { only: ['L'] }], ['onlyUpRight', 'Dozvoljeni smerovi pravo i udesno', G.upRight, { only: ['T', 'R'] }],
  ['onlyUpLeft', 'Dozvoljeni smerovi pravo i ulevo', G.upLeft, { only: ['T', 'L'] }], ['onlyLR', 'Dozvoljeni smerovi ulevo i udesno', G.leftRight, { only: ['L', 'R'] }],
  ['keepRight', 'Obavezno obilaženje sa desne strane', G.keepRight], ['keepLeft', 'Obavezno obilaženje sa leve strane', G.keepLeft],
  ['mRound', 'Kružni tok saobraćaja', G.round], ['mBike', 'Biciklistička staza', G.bike], ['mPed', 'Pešačka staza', G.ped],
  ['mPedBike', 'Staza za pešake i bicikliste', (c) => `<g transform="translate(-22 0) scale(.62) translate(30 30)">${G.ped(c)}</g><g transform="translate(22 0) scale(.62) translate(30 30)">${G.bike(c)}</g>` + S('M50 14V86', c, 4)],
  ['mHorse', 'Staza za jahače', G.horse],
].map(([key, name, g, fx]) => ({ key, name, cat: 'obaveza', svg: blue(g(WHT)), fx }));
M.push({ key: 'minSpeed', name: 'Najmanja dozvoljena brzina', cat: 'obaveza', svg: `<circle cx="50" cy="50" r="46" fill="${BLUE}"/>${T(30, WHT, 40, 64)}` });

const PRI = [ // prvenstvo
  { key: 'stop', name: 'STOP', svg: `<path d="M30 4h40l26 26v40L70 96H30L4 70V30z" fill="${RED}" stroke="${WHT}" stroke-width="3"/>${T('STOP', WHT, 26, 59)}`, fx: { sign: 'stop' } },
  { key: 'yield', name: 'Ukrštanje sa putem sa prvenstvom prolaza', svg: `<path d="M5 10H95L50 92Z" fill="${WHT}" stroke="${RED}" stroke-width="10" stroke-linejoin="round"/>`, fx: { sign: 'yield' } },
  { key: 'priority', name: 'Put sa prvenstvom prolaza', svg: `<path d="M50 4L96 50L50 96L4 50Z" fill="${WHT}" stroke="${BLK}" stroke-width="2"/><path d="M50 18L82 50L50 82L18 50Z" fill="${YEL}"/>`, fx: { sign: null } },
  { key: 'endPriority', name: 'Kraj puta sa prvenstvom prolaza', svg: `<path d="M50 4L96 50L50 96L4 50Z" fill="${WHT}" stroke="${BLK}" stroke-width="2"/><path d="M50 18L82 50L50 82L18 50Z" fill="${YEL}"/><path d="M24 76L76 24M30 82L82 30M18 70L70 18" stroke="${BLK}" stroke-width="3"/>` },
  { key: 'prioOncoming', name: 'Prvenstvo u odnosu na vozila iz suprotnog smera', svg: sq(S('M34 88V30', WHT, 9) + F('M18 36L34 10L50 36Z', WHT) + S('M66 12V70', RED, 9) + F('M50 64L66 90L82 64Z', RED), BLUE, 0.78) },
].map((s) => ({ ...s, cat: 'prvenstvo' }));

const I = [ // obaveštenja
  ['iPed', 'Obeleženi pešački prelaz', sqPanel(`<path d="M50 4L96 92H4Z" fill="${WHT}" stroke="${BLK}" stroke-width="5"/><g transform="translate(22 32) scale(.56)">${G.ped(BLK)}</g>` + F('M14 84h10v8H14zM30 84h10v8H30zM46 84h10v8H46zM62 84h10v8H62zM78 84h10v8H78z', BLK)), { crosswalk: true }],
  ['iBikeX', 'Biciklistički prelaz', sqPanel(G.bike(BLK))],
  ['oneWay', 'Jednosmerni put', sq(G.up(WHT))],
  ['deadEnd', 'Put bez prolaza', sq(F('M38 92V40h24v52z', WHT) + F('M16 10h68v22H16z', RED), BLUE, 0.78)],
  ['parking', 'Parkiralište', sq(T('P', WHT, 76, 78), BLUE, 0.9)],
  ['busStop', 'Autobusko stajalište', sqPanel(G.bus(BLK))],
  ['tramStop', 'Tramvajsko stajalište', sqPanel(G.tram(BLK))],
  ['taxi', 'Taksi stajalište', sq(T('TAXI', WHT, 30, 60), BLUE, 0.9)],
  ['lanes', 'Saobraćajne trake', sq(`<g transform="translate(0 8) scale(.34 .84)">${G.left(WHT)}</g><g transform="translate(33 8) scale(.34 .84)">${G.up(WHT)}</g><g transform="translate(66 8) scale(.34 .84)">${G.upRight(WHT)}</g>`, BLUE, 0.86)],
  ['laneEnd', 'Završetak saobraćajne trake', sq(S('M28 92V10M50 92V54L72 30V10M72 92V70', WHT, 7), BLUE, 0.86)],
  ['recSpeed', 'Preporučena brzina', sq(T(50, WHT, 46, 66), BLUE, 0.9)],
  ['zone30', 'Zona usporenog saobraćaja 30', `<rect x="5" y="5" width="90" height="90" rx="8" fill="${WHT}" stroke="${BLK}" stroke-width="3"/>${T('ZONA', BLK, 16, 26)}<g transform="translate(50 60) scale(.62) translate(-50 -50)">${ringT(30, 40)}</g>`],
  ['living', 'Zona usporenog saobraćaja (woonerf)', sq(G.house(WHT))],
  ['pedZone', 'Pešačka zona', sq(G.ped(WHT))],
  ['underpass', 'Podzemni pešački prolaz', sq(G.stairs(WHT))],
  ['motorway', 'Autoput', sq(F('M38 92L46 40h8l8 52zM10 30h80v10H10z', WHT) + F('M14 92L40 40h4L26 92zM86 92L60 40h-4l18 52z', WHT), GRN, 0.86)],
  ['endMotorway', 'Kraj autoputa', sq(F('M38 92L46 40h8l8 52zM10 30h80v10H10z', WHT) + `<path d="M8 92L92 8" stroke="${RED}" stroke-width="9"/>`, GRN, 0.86)],
  ['expressway', 'Put rezervisan za motorna vozila', sq(G.car(WHT), BLUE, 0.86)],
  ['hospital', 'Bolnica', sq(T('H', WHT, 76, 78), BLUE, 0.9)],
  ['fuel', 'Benzinska stanica', sqPanel(G.fuel(BLK))],
  ['service', 'Auto-servis', sqPanel(G.wrench(BLK))],
  ['hotel', 'Hotel / motel', sqPanel(G.bed(BLK))],
  ['phone', 'Telefon', sqPanel(G.phone(BLK))],
  ['uturnPlace', 'Mesto za polukružno okretanje', sq(G.uturn(WHT))],
].map(([key, name, svg, fx]) => ({ key, name, cat: 'obaveštenje', svg, fx }));

export const SIGN_CATS = [
  { key: 'prvenstvo', ico: 'yield' }, { key: 'opasnost', ico: 'wDanger' }, { key: 'zabrana', ico: 'speed50' },
  { key: 'obaveza', ico: 'onlyUp' }, { key: 'obaveštenje', ico: 'iPed' },
];
export const SIGNS = [...PRI, ...W, ...P, ...M, ...I];
export const SIGN_BY_KEY = Object.fromEntries(SIGNS.map((s) => [s.key, s]));
export const signSVG = (key, cls = '') => `<svg class="${cls}" viewBox="0 0 100 100" aria-hidden="true">${SIGN_BY_KEY[key]?.svg || ''}</svg>`;

// zajednički uticaj znakova jednog kraka na trake: zabranjeni i dozvoljeni smerovi, zabrana ulaska
export function signEffects(keys = []) {
  const ban = new Set(); let only = null, noEntry = false, crosswalk = false, speed = null;
  for (const k of keys) {
    const fx = SIGN_BY_KEY[k]?.fx; if (!fx) continue;
    if (fx.ban) ban.add(fx.ban);
    if (fx.only) only = new Set(fx.only);
    if (fx.noEntry) noEntry = true;
    if (fx.crosswalk) crosswalk = true;
    if (fx.speed) speed = fx.speed;
  }
  return { ban, only, noEntry, crosswalk, speed };
}
export function restrictTurns(turns, eff) {
  const ok = (m) => !eff.ban.has(m) && (!eff.only || eff.only.has(m));
  if (!eff.ban.size && !eff.only) return turns;
  const fb = ['T', 'R', 'L'].find(ok);
  return turns.map((t) => { const r = [...t].filter(ok); return r.length ? r : fb ? [fb] : [...t]; });
}
