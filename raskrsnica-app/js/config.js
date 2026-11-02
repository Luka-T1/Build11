// ============================================================================
//  SETTINGS – put your API keys here
// ============================================================================
//  TomTom Traffic API (free up to 2,500 requests per day):
//    1. Sign up: https://developer.tomtom.com/user/register
//    2. Dashboard -> "Keys" -> copy the key
//    3. Paste it below OR enter it in the app (Settings) – it is then
//       stored only in your browser.
// ============================================================================

export const CONFIG = {
  TOMTOM_API_KEY: '',

  // Overpass (OpenStreetMap) servers – free, no key. The first one that responds is used.
  overpassUrls: [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  ],

  // Address search (Nominatim / OpenStreetMap)
  geocodeUrl: 'https://nominatim.openstreetmap.org/search',

  // Initial map view (Belgrade)
  startView: { lat: 44.8125, lng: 20.4612, zoom: 14 },

  // Value of travel time for the annual savings estimate [EUR per vehicle-hour]
  valueOfTime: 8,
  // Peak hours per day and working days per year (for the annual estimate)
  peakHoursPerDay: 3,
  daysPerYear: 250,
};

export function getTomTomKey() {
  try { return localStorage.getItem('tomtomKey') || CONFIG.TOMTOM_API_KEY; } catch { return CONFIG.TOMTOM_API_KEY; }
}
