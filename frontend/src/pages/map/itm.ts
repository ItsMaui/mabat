import proj4 from "proj4";

/** Israeli Transverse Mercator (רשת ישראל החדשה, EPSG:2039) <-> WGS84. Bundled, no network. */
const ITM =
  "+proj=tmerc +lat_0=31.7343936111111 +lon_0=35.2045169444444 +k=1.0000067 +x_0=219529.584 +y_0=626907.39 " +
  "+ellps=GRS80 +towgs84=-24.0024,-17.1032,-17.8444,-0.33077,-1.85269,1.66969,5.4248 +units=m +no_defs";
const conv = proj4("WGS84", ITM);

/** [easting, northing] → [lat, lng] */
export function itmToLatLng(e: number, n: number): [number, number] {
  const [lng, lat] = conv.inverse([e, n]);
  return [lat, lng];
}

/** [lat, lng] → [easting, northing] */
export function latLngToItm(lat: number, lng: number): [number, number] {
  const [e, n] = conv.forward([lng, lat]);
  return [e, n];
}

export const fmtItm = (e: number, n: number) =>
  `${String(Math.round(e)).padStart(6, "0")}/${String(Math.round(n)).padStart(6, "0")}`;
