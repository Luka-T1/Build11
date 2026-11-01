# 🛣️ Raskrsnica Lab

Web aplikacija (radi i kao Android aplikacija – PWA) za projektante puteva, pravljena tako da je može koristiti i početnik u saobraćajnom projektovanju. Rad ide kroz 4 koraka:

1. **Lokacija** – zaokružite prstom (ili mišem) raskrsnicu. Iz **OpenStreetMap-a** se preuzimaju prilazi, broj traka, strelice na kolovozu (`turn:lanes`), ograničenja brzine, postojeće upravljanje i **pešački prelazi**.
2. **Podaci** – saobraćaj po satima:
   - **uvoz brojanja iz Excel/CSV** (satni ili 15-minutni intervali, sa teškim vozilima i pešacima); dugme **Šablon za Excel** pravi gotovu tabelu za vašu raskrsnicu;
   - **dnevni profil** (24 h) – stubić = sat; prevlačenjem birate analizirani sat; tamni stubići su izbrojani;
   - **TomTom brzine** kao procena kada brojanja nema;
   - ručna izmena svakog kraka (protok, % levo/pravo/desno, teška vozila, pešaci).
3. **Rešenje – crtate ga sami.** Predlog počinje kao kopija postojećeg stanja (sivo u pozadini). Na mapi je paleta komponenti:

   | Komponenta | Kako se koristi |
   |---|---|
   | **Izaberi** | dodir na ulicu ili centar otvara njena podešavanja (trake, strelice po traci, dužina trake za skretanje, brzina, protok, znak, prelaz) |
   | **Gumica** | dodir briše ulicu, semafor, kružni tok ili znakove; **Obriši sve** briše celu raskrsnicu |
   | **Ulica** | povucite prstom od raskrsnice ka spolja; ulica nacrtana preko obrisane postojeće preuzima njen saobraćaj |
   | **Traka +** / **Traka −** | dodir na dolaznu ili odlaznu stranu ulice dodaje ili uklanja traku |
   | **Levo skretanje** / **Desno skretanje** | dodaje traku za skretanje (proširenje) dužine 60 / 50 m; ponovni dodir menja dužinu 30–60–90–120 m; dužina se upisuje i u podešavanjima ulice |
   | **Strelice** | dodir na traku menja strelice (←, ↑, →, ←↑, ↑→, ←↑→…) |
   | **Brzina** | dodir na ulicu menja ograničenje 30–80 km/h |
   | **Kružni tok** | nacrtajte krug prstom; veličina kruga = prečnik; 1 ili 2 trake u krugu |
   | **Semafor** | dodir na centar; faze, ciklus, posebna leva faza, pešačka faza, ručno zeleno |
   | **Zelena strelica** | dodir na ulicu sa semaforom dodaje dopunsku strelicu za desno |
   | **Znakovi** | meni sa 116 znakova po grupama (prvenstvo, opasnost, zabrane, obaveze, obaveštenja); izaberete znak, pa dodirnete ulicu; ponovni dodir istim znakom ga skida |
   | **Rešenja** | meni gotovih rešenja (kružni tok 1/2 trake, semafor fiksni/adaptivni, STOP, ustupi, sve-STOP) |
   | **Prelaz** | dodir na ulicu dodaje ili uklanja pešački prelaz |

   Znakovi sa narandžastom tačkom u meniju menjaju simulaciju: STOP i ustupi prvenstvo, put sa prvenstvom, ograničenja brzine (menjaju brzinu ulice), zabrana skretanja levo/desno i obavezni smerovi (menjaju dozvoljene pokrete; ta vozila se vode kao zabranjeni pokreti), zabrana saobraćaja u jednom smeru (zatvara ulaz u ulicu), znakovi pešačkog prelaza (dodaju prelaz). Ostali znakovi se crtaju na mapi i čuvaju u projektu, ali ne utiču na proračun.
   Desni panel u ovom koraku prikazuje samo ono što je izabrano alatom **Izaberi**; inače je sažet na dugme Simuliraj.

   Kratka traka za skretanje se u simulaciji ponaša realno: kad se napuni, vozila koja skreću čekaju u susednoj traci i blokiraju je.

   Upravljanje raskrsnicom se izvodi iz onoga što nacrtate (semafor → semaforisana, krug → kružni tok, znakovi → prvenstvo, STOP svuda → sve-STOP). **Gotova rešenja** i **stručne napomene** (MUTCD, HCM 7, FHWA) postoje samo kao sporedna, sklopiva pomoć.
   Ograničenje: model simulira jednu raskrsnicu, pa se svaka nova ulica spaja sa njenim centrom.
4. **Rezultati** – vizuelno: nivo usluge pre/posle na skali A–F, % promene kašnjenja, ušteda €/god, pločice sa trakama za svaki pokazatelj, interaktivni dijagram raskrsnice (krak = ulica, debljina = protok, boja = nivo usluge; izbor pokazatelja i Postojeće/Predlog), grafikoni sa opisima na prelaz mišem (po kraku, red tokom vremena, po smeru, pešaci, tokom dana). Tabele su u sklopivom delu. Takođe: kašnjenje i nivo usluge (LOS A–F), vreme prolaska, propusna moć, redovi, zaustavljanja, CO₂, gorivo, godišnja ušteda u €, **tabela po satima**, **LOS za pešake**, v/c po kraku, plan semafora, animacija, izvoz CSV/projekat/PDF.

Pri prvom otvaranju pušta se **video uputstvo** (oko 70 s); kasnije ga otvara dugme **Video uputstvo** u koraku Lokacija. U aplikaciji nema drugih objašnjenja, samo nazivi komponenti. Dugme **?** otvara rečnik pojmova.

**Primer:** `primeri/brojanje-primer.csv` – 15-minutno brojanje 06–20 h za demo raskrsnicu. Otvorite „Probaj na primeru“, pa „Uvezi brojanje“.

**Slike interfejsa:** folder `slike/v5/` pored foldera aplikacije (računar) i `slike/v5/telefon/`; **animacija rada aplikacije**: `animacija/primer-rada.mp4` i `.gif`.

**Izgled:** cela aplikacija je zelena (paneli, trake, meniji), narandžasta označava izabrano, dugmad i novo nacrtano; samo mapa je bela.

---

## ▶️ Pokretanje

Aplikacija nema „build“ korak – to su obični HTML/JS fajlovi. Potrebno je samo da se otvore preko lokalnog servera (ne duplim klikom na `index.html`, jer pregledač tada blokira module).

**Opcija A – Python (najjednostavnije):**
```bash
cd raskrsnica-app
python -m http.server 8080
```
Zatim otvorite **http://localhost:8080**

**Opcija B – Node.js:**
```bash
cd raskrsnica-app
npm start
```

Bez interneta radi dugme **Probaj na primeru** (simulacija, animacija, izveštaj). Za pravu mapu, OSM podatke i TomTom potreban je internet.

## 📱 Android

**PWA (preporučeno, bez instalacije alata):**
1. Postavite folder na bilo koji HTTPS hosting (npr. GitHub Pages, Netlify, Cloudflare Pages – samo prevucite folder).
2. Otvorite adresu u Chrome-u na telefonu → meni ⋮ → **„Dodaj na početni ekran“ / „Instaliraj aplikaciju“**.
3. Aplikacija se otvara preko celog ekrana kao obična aplikacija; panel je donji „list“ koji se povlači.

**Prava .apk aplikacija (opciono):** isti kod se pakuje alatom [Capacitor](https://capacitorjs.com):
```bash
npm i @capacitor/core @capacitor/cli @capacitor/android
npx cap init "Raskrsnica Lab" rs.raskrsnica.lab --web-dir .
npx cap add android
npx cap open android   # u Android Studiju: Build → Build APK
```

## 🔑 API ključevi – gde se upisuju

| Servis | Za šta | Ključ | Gde |
|---|---|---|---|
| **TomTom Traffic** | stvarne brzine / zagušenje po prilazu | potreban (besplatno 2.500 zahteva/dan) | `js/config.js` → `TOMTOM_API_KEY` **ili** u aplikaciji ⚙️ Podešavanja |
| OpenStreetMap Overpass | geometrija ulica, trake, semafori | nije potreban | `js/config.js` → `overpassUrls` |
| Nominatim | pretraga adresa | nije potreban | `js/config.js` → `geocodeUrl` |
| OSM / Esri pločice | mapa i satelitski snimak | nije potreban | `js/app.js` |

TomTom ključ: registracija na https://developer.tomtom.com/user/register → Dashboard → **Keys** → kopirajte ključ.

> **Zašto ne Google Maps?** Google-ovi uslovi korišćenja zabranjuju „scraping“ mapa i ne postoji javni API koji vraća saobraćaj po deonici. TomTom (i HERE) to legalno nude. Ako vam je potrebna Google podloga, može se dodati preko zvaničnog Maps JavaScript API-ja sa ključem.

## 🧠 Kako radi simulacija (ukratko, za projektante)

- **Mikroskopski model**, korak 0,5 s. Svako vozilo je poseban agent.
- **Dolasci**: Poissonov proces iz protoka po prilazu, sa udelom teških vozila; raspodela na levo/pravo/desno po unetim procentima.
- **Vožnja na prilazu**: *Intelligent Driver Model* (IDM) – realno ubrzanje, kočenje, rastojanje sleđenja; zasićeni tok se dobija sam od sebe (~1.800 voz/h/traci).
- **Ulazak u raskrsnicu** odlučuje **kontroler raskrsnice** (`js/controllers.js`) – zajednički šablon `IntersectionController` sa implementacijama:
  - `SignalController` – fiksni plan (Webster: C₀ = (1,5L+5)/(1−Y)) ili adaptivni (detektori 30 m ispred linije, min/max zeleno, preskakanje faza), dozvoljeno levo sa prihvatanjem praznina, „sneakers“ na kraju faze;
  - `PriorityController` – STOP/ustupi prvenstvo, hijerarhija pokreta i kritični intervali po HCM 7 (levo s glavnog 4,1 s; sporedni desno 6,2 s, pravo 6,5 s, levo 7,1 s);
  - `AllWayStopController` – ko prvi stane, prvi prolazi;
  - `RoundaboutController` – prihvatanje praznina u kružnom toku (1 traka: tc 5,0 s / tf 2,6 s; 2 trake: 4,4 / 2,55 s – kalibrisano na HCM 7 formule kapaciteta).
  
  Novi tip upravljanja dodaje se novom klasom i registracijom u `CONTROLLER_TYPES`.
- **Konflikti** između pokreta se računaju geometrijski (presek putanja kroz raskrsnicu i ulivanje u isti izlaz) – radi za 3, 4, 5+ krakova i kose uglove.
- **Pokazatelji**: kontrolno kašnjenje = stvarno vreme − vreme slobodne vožnje (sa realnim usporenjem za skretanje); vozila koja na kraju još čekaju ulaze u prosek (nema „ulepšavanja“ zagušenih rešenja). LOS po HCM (semafor: 10/20/35/55/80 s; ostalo: 10/15/25/35/50 s). Gorivo/CO₂ iz modela zavisnog od brzine i ubrzanja (prazan hod, otpor kretanja, ubrzanje).
- **Zagrevanje** 10 min, pa merenje 15/30/60 min; više **ponavljanja** sa različitim slučajnim brojevima i interval poverenja.
- **v/c (HCM)** u tabeli je nezavisna analitička provera (Webster/Siegloch/HCM formule kapaciteta).

- **Pešaci**: brzina 1,2 m/s; vozilo staje samo ako je pešak u njegovoj traci (ili ulazi u nju). Na semaforu pešak ima zeleno u fazi u kojoj vozila ne seku prelaz; najkraće zeleno = 5 s + dužina prelaza / 1,2 m/s. LOS pešaka po HCM 7.
- **Levo uz propuštanje** na semaforu: pri proračunu ciklusa levi skretači se preračunavaju u ekvivalentna vozila (E_L po HCM, iz protoka suprotnog toka); desno E_R = 1,18.

### Izvori podataka i tačnost – važno

| Podatak | Izvor | Tačnost |
|---|---|---|
| Geometrija, trake, strelice, prelazi | OpenStreetMap | dobra u gradovima; **proverite broj traka i strelice** – OSM ponekad nema oznake |
| Protok vozila | **vaše brojanje** (Excel/CSV) | najtačnije; aplikacija ga uvek koristi pre svega ostalog |
| Sati bez brojanja | najbliži izbrojani sat × dnevni profil | dobra procena; oznaka „brojanje × profil“ |
| Protok bez ikakvog brojanja | TomTom brzine (inverzna BPR) ili tip puta | **samo gruba procena** – TomTom meri brzine, ne broj vozila |

Svaki krak u izveštaju ima oznaku izvora, a izveštaj ocenjuje **pouzdanost ulaznih podataka** (visoka / srednja / niska). Za projekat koji se predaje uvek uvezite brojanje.

**Provera modela prema HCM 7** (`npm test`, rezultat u `tests/validation-results.json`):

| Slučaj | Simulacija | HCM 7 | Razlika |
|---|---|---|---|
| Kružni tok 1 traka, kružni tok 0 / 600 / 1.200 voz/h | 1.440 / 692 / 374 | 1.380 / 748 / 406 | +4 / −8 / −8 % |
| Kružni tok 2 trake, 300 / 800 voz/h | 1.046 / 677 | 1.100 / 719 | −5 / −6 % |
| Demo kružni tok, ulazi S / I / J / Z | 1.020 / 734 / 1.010 / 674 | 933 / 651 / 944 / 618 | +9 / **+13** / +7 / +9 % |
| Zasićeni tok semafora (voz/h/traci) | 1.757 | 1.850 | −5 % |
| STOP sporedni pravac, glavni tok 0 / 400 / 800 / 1.200 | 900 / 537 / 329 / 217 | 900 / 546 / 331 / 201 | 0 / −2 / −1 / +8 % |

Odstupanje do ±10 % je uobičajeno između mikrosimulacije i analitičkih formula. Najveće odstupanje (ulaz I demo kružnog toka, +13 %) znači da je kapacitet tog ulaza verovatno malo precenjen.

**Ograničenja (iskreno):** TomTom ključ nije mogao da se proveri uživo u ovom okruženju; javni prevoz i biciklisti nisu modelovani; rezultat nije zamena za zvanični proračun po važećim propisima, već alat za brzo poređenje varijanti.

## 🧪 Testovi
```bash
npm test
```
Proveravaju sve tipove raskrsnica, poređenje sa HCM 7, prepoznavanje iz OSM-a (trake, strelice, prelazi) i nove funkcije: znakove STOP/ustupi po ulici, pešake na semaforu i zebri, isključivu pešačku fazu, strelice i zabranjene pokrete, dopunsku strelicu, novu ulicu, ručno zeleno, dnevni profil i uvoz brojanja.

## 📁 Struktura
```
index.html              interfejs (4 koraka)
css/style.css           izgled, mobilni donji panel, štampa
js/app.js               mapa, zaokruživanje prstom, koraci, animacija, izvoz
js/config.js            ⚙️ API KLJUČEVI i podešavanja
js/osm.js               Overpass upit + prepoznavanje raskrsnice i prilaza
js/traffic.js           TomTom Traffic Flow + procena protoka
js/simulation.js        mikrosimulacija (IDM, putanje, metrike)
js/controllers.js       Intersection controller šablon + semafor/prvenstvo/kružni tok
js/visual.js            crtanje raskrsnice, signala, redova i vozila na mapi
js/report.js            LOS, uporedni pokazatelji, grafikoni, CSV
js/counts.js            uvoz brojanja (Excel/CSV), šablon
js/advice.js            saveti za projektovanje, rečnik pojmova
js/worker.js            simulacija u pozadini (UI ne zastaje)
sw.js, manifest.webmanifest, icons/   PWA (Android instalacija, rad bez mreže)
lib/                    Leaflet 1.9.4, Chart.js 4.4.6, SheetJS, IBM Plex Sans (lokalno, bez CDN-a)
primeri/                primer brojanja
tests/                  automatski testovi
```

## 🗺️ Sledeći koraci (predlog)
- Javni prevoz (stajališta, prioritet na semaforu) i biciklisti.
- HERE Traffic kao drugi izvor i istorijski TomTom podaci (Traffic Stats) za tipičan vršni sat.
- Koordinacija više susednih semafora (zeleni talas).
