// Saveti za početnike: proverava ulazne podatke i predloženo rešenje po priznatim
// smernicama i objašnjava šta bi trebalo proveriti. Svaki savet navodi izvor.
import { compass } from './geometry.js';

// lvl: 'warn' – verovatan problem, 'tip' – preporuka, 'info' – napomena o podacima
export function adviseDesign(sim, analyticCaps, scene) {
  const out = [];
  const { aps, moves, design } = sim;
  const type = design.type, p = design.params || {};
  const name = (a) => `${compass(a.bearing)}${a.name ? ` (${a.name})` : ''}`;

  // 1) pouzdanost podataka
  const est = scene.approaches.filter((a) => a.lanesIn > 0 && /^procena/.test(a.source));
  const tt = scene.approaches.filter((a) => a.lanesIn > 0 && /TomTom/.test(a.source));
  if (est.length) out.push({ lvl: 'info', t: 'Protoci su procenjeni', d: `Za ${est.map(name).join(', ')} protok je procenjen iz klase puta. Rezultati su orijentacioni – za projekat uvezite brojanje saobraćaja (Excel).` });
  else if (tt.length) out.push({ lvl: 'info', t: 'Protoci su procenjeni iz brzina', d: 'TomTom meri brzine, ne broj vozila. Protok je izveden iz odnosa trenutne i slobodne brzine. Za projekat uvezite brojanje.' });

  // 2) kapacitet po prilazu (analitički, HCM)
  aps.forEach((a, i) => {
    const c = analyticCaps[i];
    if (!c || a.lanesIn === 0) return;
    const vc = a.volEff / c;
    if (vc > 1) out.push({ lvl: 'warn', t: `Prilaz ${name(a)} je preopterećen`, d: `Odnos protoka i kapaciteta v/c = ${vc.toFixed(2)}. Red će rasti bez kraja. Dodajte traku, promenite upravljanje ili preusmerite deo saobraćaja.` });
    else if (vc > 0.85) out.push({ lvl: 'tip', t: `Prilaz ${name(a)} je blizu kapaciteta`, d: `v/c = ${vc.toFixed(2)}. Iznad 0,85 kašnjenje naglo raste i mala promena saobraćaja pravi velike redove.` });
  });

  // 3) pravila po tipu rešenja
  const major2 = () => {
    // dva najopterećenija suprotna prilaza = glavni put
    const sorted = aps.filter((a) => a.lanesIn > 0).slice().sort((x, y) => y.volume - x.volume);
    return sorted;
  };
  if (type === 'signal') {
    const s = major2();
    const maj = (s[0]?.volume || 0) + (s[1]?.volume || 0), minor = s[2]?.volume || 0;
    const multi = Math.max(...aps.map((a) => a.lanesIn)) >= 2;
    const [mReq, nReq] = multi ? [600, 200] : [500, 150];
    if (maj < mReq * 0.7 || minor < nReq * 0.7) out.push({ lvl: 'tip', t: 'Semafor možda nije opravdan', d: `Po kriterijumu MUTCD 4C.02 (uslov 1A) semafor je opravdan kada glavni put ima bar ${mReq} voz/h i sporedni bar ${nReq} voz/h, tokom 8 sati dnevno. Ovde je glavni ${Math.round(maj)}, sporedni ${Math.round(minor)} voz/h u analiziranom satu. Pri malom saobraćaju semafor obično povećava kašnjenje.` });
    if ((p.phasing || 'two') !== 'protLeft' && !p.leftBay) {
      // levo uz propuštanje iz trake koju dele i vozila pravo: jedno vozilo koje čeka blokira celu traku
      for (const a of aps) {
        if (!a.lanesIn || !a.laneTurns) continue;
        const shared = a.laneTurns.some((t) => t.includes('L') && t.includes('T'));
        const left = Object.values(moves).find((m) => m.from === a.idx && m.move === 'L');
        if (!shared || !left || left.volume < 30) continue;
        const opp = Object.values(moves).filter((o) => o.move !== 'L' && sim.conflicts[left.key]?.has(o.key) && Math.abs(((aps[o.from].bearing - a.bearing + 540) % 360) - 180) > 135);
        const oppVol = opp.reduce((x, o) => x + o.volume, 0);
        if (oppVol > 300) { out.push({ lvl: 'warn', t: `Levo sa ${name(a)} blokira traku za pravo`, d: `Vozilo koje čeka da skrene levo (${Math.round(left.volume)} voz/h) zaustavlja i vozila pravo iza sebe, jer suprotni tok (${Math.round(oppVol)} voz/h) retko daje prazninu. Uključite „Posebna traka za levo skretanje“ ili zaštićeno levo (HCM: „de facto“ leva traka).` }); break; }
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
          out.push({ lvl: 'tip', t: `Levo skretanje sa ${name(aps[m.from])} treba zaštititi`, d: `Levo ${Math.round(m.volume)} voz/h × suprotni tok ${Math.round(oppVol)} voz/h = ${Math.round(m.volume * oppVol).toLocaleString('sr-RS')} (granica ${lim.toLocaleString('sr-RS')}, ITE/FHWA smernice). Izaberite fazni plan „4 faze (zaštićeno levo)“ i posebnu traku za levo.` });
          break;
        }
      }
    }
  }
  if (type === 'roundabout') {
    const D = 2 * (p.radius || 16), lanes = p.ringLanes || 1;
    if (lanes === 1 && D < 27) out.push({ lvl: 'tip', t: 'Ovo je mini kružni tok', d: `Upisani prečnik ${D} m. Po FHWA (NCHRP 672) mini kružni tok ima 14–27 m i centralno ostrvo mora biti prelazno za kamione i autobuse.` });
    if (lanes === 1 && D > 55) out.push({ lvl: 'tip', t: 'Prečnik je veliki za jednu traku', d: `Upisani prečnik ${D} m. Za jednotračni kružni tok uobičajeno je 27–55 m (FHWA). Veći prečnik podiže brzinu u kružnom toku.` });
    if (lanes === 2 && D < 46) out.push({ lvl: 'warn', t: 'Prečnik je mali za dve trake', d: `Upisani prečnik ${D} m. Dvotračni kružni tok obično ima 46–67 m (FHWA, NCHRP 672), inače kamioni ne mogu da prođu u svojoj traci.` });
    const tot = aps.reduce((x, a) => x + (a.lanesIn > 0 ? a.volEff : 0), 0);
    if (lanes === 1 && tot > 2500) out.push({ lvl: 'tip', t: 'Mnogo saobraćaja za jednotračni kružni tok', d: `Ukupno ${Math.round(tot)} voz/h ulazi u raskrsnicu. Jednotračni kružni tok obično dobro radi do oko 2.000–2.500 voz/h; razmotrite dve trake.` });
  }
  if (type === 'allstop') {
    const tot = aps.reduce((x, a) => x + a.volume, 0);
    if (tot > 1800) out.push({ lvl: 'warn', t: 'Previše saobraćaja za STOP na svim prilazima', d: `Ukupno ${Math.round(tot)} voz/h. Kapacitet ovakve raskrsnice je oko 1.600–1.800 voz/h ukupno (HCM 7, pogl. 21).` });
  }
  if (type === 'priority') {
    const minorAps = aps.filter((a) => a.lanesIn > 0 && !sim.controller.major.has(a.idx));
    const majorVol = aps.filter((a) => sim.controller.major.has(a.idx)).reduce((x, a) => x + a.volume, 0);
    if (majorVol > 1500 && minorAps.some((a) => a.split.L > 0 && a.volume > 100)) out.push({ lvl: 'tip', t: 'Levo sa sporednog preko jakog glavnog toka', d: `Glavni put nosi ${Math.round(majorVol)} voz/h. Levo skretanje sa sporednog puta tada retko nalazi dovoljnu prazninu (kritični interval 7,1 s, HCM 7). Razmotrite kružni tok ili semafor.` });
  }

  // 4) pešaci
  for (const a of aps) {
    if (!a.cw) continue;
    const lanesCross = a.lanesIn + a.lanesOut;
    if (type !== 'signal' && lanesCross >= 4) out.push({ lvl: 'warn', t: `Prelaz preko ${lanesCross} trake bez semafora (${name(a)})`, d: 'Na prelazu preko više traka u istom smeru vozilo u jednoj traci zaklanja pešaka vozaču u susednoj („višestruka pretnja“). Razmotrite semafor, pešačko ostrvo ili smanjenje broja traka (FHWA STEP).' });
    if (type !== 'signal' && a.cw.peds > 400) out.push({ lvl: 'tip', t: `Mnogo pešaka na prelazu ${name(a)}`, d: `${a.cw.peds} pešaka/h na zebri stalno zaustavlja vozila. Razmotrite pešački semafor.` });
  }
  if (sim.banned.length) out.push({ lvl: 'info', t: 'Neki pokreti su zabranjeni strelicama', d: sim.banned.map((b) => `${name(aps[b.from])}: ${b.move === 'L' ? 'levo' : b.move === 'R' ? 'desno' : 'pravo'} (${Math.round(b.volume)} voz/h)`).join('; ') + '. Ova vozila u simulaciji nisu uključena – u stvarnosti će tražiti drugi put.' });
  return out;
}

export const GLOSSARY = [
  ['Nivo usluge (LOS)', 'Ocena rada raskrsnice od A (bez čekanja) do F (zagušenje), prema prosečnom kašnjenju vozila. Granice po HCM 7: semafor 10/20/35/55/80 s, ostale raskrsnice 10/15/25/35/50 s. Ako je v/c veće od 1, ocena je F bez obzira na kašnjenje.'],
  ['Kontrolno kašnjenje', 'Koliko sekundi vozilo izgubi zbog raskrsnice: usporavanje, čekanje u redu, zaustavljanje i ponovno ubrzanje, u poređenju sa vožnjom bez raskrsnice.'],
  ['Protok (voz/h)', 'Broj vozila koja dođu na prilaz za jedan sat. Najtačnije se dobija brojanjem; aplikacija ga inače procenjuje.'],
  ['Kapacitet', 'Najveći broj vozila koja prilaz može da propusti za sat vremena pri datom upravljanju.'],
  ['v/c', 'Odnos protoka i kapaciteta. Do 0,85 raskrsnica radi stabilno, 0,85–1,0 blizu je granice, preko 1,0 red raste bez kraja.'],
  ['Vršni sat', 'Sat u danu sa najviše saobraćaja (obično 7–9 h ili 15–18 h). Raskrsnica se projektuje za njega.'],
  ['Dnevni profil', 'Kako se saobraćaj menja tokom dana, u odnosu na vršni sat. Koristi se kada nema brojanja za svaki sat.'],
  ['Teška vozila', 'Kamioni i autobusi. Sporije ubrzavaju i zauzimaju više prostora, pa smanjuju kapacitet.'],
  ['Ciklus', 'Vreme za koje semafor prođe kroz sve faze i vrati se na početak (obično 40–120 s).'],
  ['Faza', 'Deo ciklusa u kome određeni pokreti imaju zeleno u isto vreme.'],
  ['Webster', 'Metoda za proračun optimalnog ciklusa: C = (1,5·L + 5) / (1 − Y), gde je L izgubljeno vreme, a Y zbir kritičnih odnosa protoka i zasićenog toka.'],
  ['Zasićeni tok', 'Koliko vozila prođe kroz jednu traku za sat neprekidnog zelenog. Gradski uslovi: oko 1.750–1.900 voz/h.'],
  ['Dozvoljeno levo', 'Levo skretanje na zeleno, uz propuštanje vozila iz suprotnog smera.'],
  ['Zaštićeno levo', 'Levo skretanje u posebnoj fazi kada suprotni smer ima crveno. Sigurnije, ali produžava ciklus.'],
  ['Dopunska zelena strelica', 'Zelena strelica za desno uz crveno svetlo: vozač sme da skrene desno, ali mora da propusti sva vozila i pešake.'],
  ['Isključiva pešačka faza', 'Faza u kojoj sva vozila stoje, a pešaci prelaze na svim prelazima istovremeno.'],
  ['Kritični interval (tc)', 'Najkraća praznina u glavnom toku koju vozač sa sporednog puta prihvata da bi ušao. HCM 7: levo sa glavnog 4,1 s, desno sa sporednog 6,2 s, pravo 6,5 s, levo 7,1 s.'],
  ['Interval sleđenja (tf)', 'Vreme između dva vozila iz istog reda koja koriste istu prazninu.'],
  ['Upisani prečnik', 'Prečnik kružnog toka meren do spoljne ivice kolovoza. Jedna traka 27–55 m, dve trake 46–67 m (FHWA).'],
  ['Red 95%', 'Dužina reda koja nije premašena u 95% vremena. Koristi se za dužinu trake za skretanje.'],
  ['Mikrosimulacija', 'Svako vozilo se modeluje posebno: ubrzava, koči i bira prazninu kao pravi vozač. Rezultat se ponavlja više puta sa različitim slučajnim dolascima.'],
];
