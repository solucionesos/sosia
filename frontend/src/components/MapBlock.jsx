import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { BRAND } from '../config/brand.js';

// Built-in fast coordinate lookup for Colombian & major international cities/countries
// so maps render immediately even when res.partner.partner_latitude is 0 in Odoo.
const KNOWN_PLACES = {
  bogota: [4.711, -74.0721],
  medellin: [6.2442, -75.5812],
  cali: [3.4516, -76.532],
  barranquilla: [10.9685, -74.7813],
  cartagena: [10.391, -75.4794],
  bucaramanga: [7.1193, -73.1227],
  pereira: [4.8087, -75.6906],
  manizales: [5.0689, -75.5174],
  'santa marta': [11.2408, -74.199],
  cucuta: [7.8891, -72.4967],
  ibague: [4.4389, -75.2322],
  villavicencio: [4.142, -73.6266],
  pasto: [1.2136, -77.2811],
  monteria: [8.7479, -75.8814],
  neiva: [2.9273, -75.2819],
  armenia: [4.5339, -75.6811],
  popayan: [2.4448, -76.6147],
  tunja: [5.5353, -73.3678],
  valledupar: [10.4631, -73.2532],
  sincelejo: [9.3047, -75.3978],
  envigado: [6.1759, -75.5917],
  itagui: [6.1846, -75.5991],
  sabaneta: [6.1515, -75.6166],
  chia: [4.8588, -74.0587],
  soacha: [4.5794, -74.2168],
  floridablanca: [7.0622, -73.0864],
  palmira: [3.5394, -76.3036],
  colombia: [4.5709, -74.2973],
  mexico: [19.4326, -99.1332],
  'ciudad de mexico': [19.4326, -99.1332],
  guadalajara: [20.6597, -103.3496],
  monterrey: [25.6866, -100.3161],
  madrid: [40.4168, -3.7038],
  barcelona: [41.3874, 2.1686],
  espana: [40.4637, -3.7492],
  miami: [25.7617, -80.1918],
  'new york': [40.7128, -74.006],
  'estados unidos': [37.0902, -95.7129],
  usa: [37.0902, -95.7129],
  lima: [-12.0464, -77.0428],
  peru: [-9.19, -75.0152],
  quito: [-0.1807, -78.4678],
  guayaquil: [-2.1894, -79.8891],
  ecuador: [-1.8312, -78.1834],
  panama: [8.9824, -79.5199],
  santiago: [-33.4489, -70.6693],
  chile: [-35.6751, -71.543],
  'buenos aires': [-34.6037, -58.3816],
  argentina: [-38.4161, -63.6167],
};

function normalizePlace(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(d\.?\s*c\.?)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function lookupKnownCoords(marker) {
  const candidates = [marker.city, marker.state, marker.country];
  for (const c of candidates) {
    const norm = normalizePlace(c);
    if (norm && KNOWN_PLACES[norm]) {
      return KNOWN_PLACES[norm];
    }
  }
  return null;
}

async function geocodeNominatim(query) {
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(query)}`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    const data = await res.json();
    if (Array.isArray(data) && data[0]) {
      return [parseFloat(data[0].lat), parseFloat(data[0].lon)];
    }
  } catch {
    // ignore network/rate errors
  }
  return null;
}

export function MapBlock({ spec }) {
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const [resolvedMarkers, setResolvedMarkers] = useState([]);
  const [geocoding, setGeocoding] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function resolveAll() {
      setGeocoding(true);
      const raw = Array.isArray(spec.markers) ? spec.markers : [];
      const out = [];

      for (const m of raw) {
        const lat = Number(m.lat);
        const lng = Number(m.lng);
        if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) {
          out.push({ ...m, lat, lng });
          continue;
        }

        const known = lookupKnownCoords(m);
        if (known) {
          // Small deterministic jitter when multiple markers share the same city center
          const jitterLat = ((out.length % 5) - 2) * 0.008;
          const jitterLng = (((out.length * 3) % 5) - 2) * 0.008;
          out.push({ ...m, lat: known[0] + jitterLat, lng: known[1] + jitterLng });
          continue;
        }

        const query = [m.city, m.state, m.country].filter(Boolean).join(', ');
        if (query) {
          const geo = await geocodeNominatim(query);
          if (geo) {
            out.push({ ...m, lat: geo[0], lng: geo[1] });
          }
        }
      }

      if (!cancelled) {
        setResolvedMarkers(out);
        setGeocoding(false);
      }
    }

    resolveAll();
    return () => {
      cancelled = true;
    };
  }, [spec]);

  useEffect(() => {
    if (!mapContainerRef.current) return;

    if (mapInstanceRef.current) {
      mapInstanceRef.current.remove();
      mapInstanceRef.current = null;
    }

    const defaultCenter = [4.711, -74.0721];
    const map = L.map(mapContainerRef.current, {
      center: defaultCenter,
      zoom: 5,
      scrollWheelZoom: true,
    });
    mapInstanceRef.current = map;

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    if (resolvedMarkers.length > 0) {
      const maxVal = Math.max(1, ...resolvedMarkers.map((m) => Number(m.value || 0)));
      const bounds = [];

      for (const m of resolvedMarkers) {
        const val = Number(m.value || 0);
        const radius = val > 0 ? Math.max(7, Math.min(24, 7 + Math.sqrt(val / maxVal) * 16)) : 9;

        const marker = L.circleMarker([m.lat, m.lng], {
          radius,
          color: '#FFFFFF',
          weight: 2,
          fillColor: BRAND.mapPinHex,
          fillOpacity: 0.88,
        }).addTo(map);

        const locationStr = [m.city, m.country].filter(Boolean).join(', ');
        const popupHtml = `
          <div style="font-family:${BRAND.isLight ? 'Montserrat,Aptos,sans-serif' : 'Poppins,sans-serif'};min-width:160px;color:#242424">
            <div style="font-weight:700;color:${BRAND.pdf.titleHex};font-size:13px">${escapeText(m.name || 'Ubicación')}</div>
            ${locationStr ? `<div style="font-size:11px;color:#666;margin-top:2px">📍 ${escapeText(locationStr)}</div>` : ''}
            ${m.label ? `<div style="font-weight:700;color:${BRAND.primaryHex};font-size:12px;margin-top:4px">${escapeText(m.label)}</div>` : ''}
            ${m.detail ? `<div style="font-size:11px;color:#444;margin-top:2px">${escapeText(m.detail)}</div>` : ''}
          </div>
        `;
        marker.bindPopup(popupHtml);
        bounds.push([m.lat, m.lng]);
      }

      if (bounds.length === 1) {
        map.setView(bounds[0], 11);
      } else {
        map.fitBounds(bounds, { padding: [36, 36], maxZoom: 12 });
      }
    }

    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, [resolvedMarkers]);

  return (
    <div className="sos-viz-card">
      <div className="sos-viz-header">
        <div>
          <div className="sos-viz-title">🗺️ {spec.title || 'Mapa Geográfico'}</div>
          <div className="sos-viz-sub">
            {geocoding
              ? 'Ubicando marcadores en el mapa...'
              : `${resolvedMarkers.length} ubicación(es) mapeada(s)`}
          </div>
        </div>
      </div>

      <div ref={mapContainerRef} className="sos-map-canvas" />
    </div>
  );
}

function escapeText(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
