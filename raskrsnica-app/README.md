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
