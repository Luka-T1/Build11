// ============================================================================
//  PODEŠAVANJA – ovde upišite svoje API ključeve
// ============================================================================
//  TomTom Traffic API (besplatno do 2.500 zahteva dnevno):
//    1. Registracija: https://developer.tomtom.com/user/register
//    2. Dashboard -> "Keys" -> kopirajte ključ
//    3. Nalepite ga ispod ILI unesite u aplikaciji (⚙️ Podešavanja) – tada se
//       čuva samo u vašem pregledaču.
// ============================================================================

export const CONFIG = {
  TOMTOM_API_KEY: '',

  // Overpass (OpenStreetMap) serveri – besplatni, bez ključa. Koristi se prvi koji radi.
  overpassUrls: [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  ],

  // Pretraga adresa (Nominatim / OpenStreetMap)
  geocodeUrl: 'https://nominatim.openstreetmap.org/search',

  // Početni prikaz mape (Beograd)
  startView: { lat: 44.8125, lng: 20.4612, zoom: 14 },

  // Vrednost vremena putnika za procenu godišnje uštede [EUR po vozilo-satu]
  valueOfTime: 8,
  // Broj vršnih sati dnevno i radnih dana godišnje (za godišnju procenu)
  peakHoursPerDay: 3,
  daysPerYear: 250,
};

export function getTomTomKey() {
  try { return localStorage.getItem('tomtomKey') || CONFIG.TOMTOM_API_KEY; } catch { return CONFIG.TOMTOM_API_KEY; }
}
