// Coordinate reali della Biblioteca Scientifico-Tecnologica (Via Saragat 1, Ferrara)
const CAMPUS_CENTER = [44.83395, 11.59791];

const map = L.map('map').setView(CAMPUS_CENTER, 17);

// maxNativeZoom: 19 evita quadratini grigi quando zoomi molto vicino agli edifici
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxNativeZoom: 19,
  maxZoom: 21,
  attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
}).addTo(map);

const coloriCategoria = {
  aula: '#2563eb',
  laboratorio: '#7c3aed',
  biblioteca: '#059669',
  ingresso: '#d97706',
  servizio: '#dc2626'
};

const markersLayer = L.layerGroup().addTo(map);
const markerById = new Map();
let tuttiIPunti = [];
let pianoAttivo = 0;

// Protezione contro caratteri speciali nei popup HTML
function esc(val) {
  return String(val ?? '')
    .replace(/&/g, '&')
    .replace(/</g, '<')
    .replace(/>/g, '>')
    .replace(/"/g, '"');
}

function aggiornaStato(msg) {
  document.getElementById('status').textContent = msg;
}

function aggiornaBottoniPiano() {
  document.querySelectorAll('#floor-buttons .btn').forEach((btn) => {
    const val = btn.dataset.floor;
    btn.classList.toggle('active', String(pianoAttivo) === val);
  });
}

function aggiornaMappa() {
  markersLayer.clearLayers();
  markerById.clear();

  const searchInput = document.getElementById('search');
  const query = searchInput.value.trim().toLowerCase();
  const resultsEl = document.getElementById('results');

  const filtrati = tuttiIPunti.filter((p) => {
    const matchTesto =
      !query ||
      `${p.nome} ${p.edificio} ${p.categoria} ${p.note ?? ''}`
        .toLowerCase()
        .includes(query);

    // Se cerchi del testo, include i risultati di tutti i piani
    const matchPiano =
      query || pianoAttivo === 'tutti' || p.piano === pianoAttivo;

    return matchTesto && matchPiano;
  });

  filtrati.forEach((p) => {
    const colore = coloriCategoria[p.categoria] || '#475569';
    const marker = L.circleMarker([p.lat, p.lng], {
      radius: 9,
      fillColor: colore,
      color: '#ffffff',
      weight: 2,
      fillOpacity: 0.9
    }).addTo(markersLayer);

    marker.bindPopup(`
      <strong>${esc(p.nome)}</strong><br />
      <span>${esc(p.edificio)} — Piano ${esc(p.piano)}</span><br />
      <small>${esc(p.note)}</small>
    `);

    markerById.set(p.id, marker);
  });

  // Lista cliccabile dei risultati di ricerca
  if (query && filtrati.length > 0) {
    resultsEl.innerHTML = '';
    filtrati.forEach((p) => {
      const item = document.createElement('div');
      item.className = 'result-item';
      item.innerHTML = `
        <div><strong>${esc(p.nome)}</strong></div>
        <div class="result-meta">${esc(p.edificio)} · Piano ${esc(p.piano)} · ${esc(p.categoria)}</div>
      `;
      item.addEventListener('click', () => {
        searchInput.value = '';
        pianoAttivo = p.piano;
        aggiornaBottoniPiano();
        aggiornaMappa();
        map.flyTo([p.lat, p.lng], 19);
        markerById.get(p.id)?.openPopup();
        resultsEl.style.display = 'none';
      });
      resultsEl.appendChild(item);
    });
    resultsEl.style.display = 'block';
  } else if (query) {
    resultsEl.innerHTML = '<div class="result-item result-meta">Nessun risultato trovato.</div>';
    resultsEl.style.display = 'block';
  } else {
    resultsEl.style.display = 'none';
  }
}

async function caricaDati() {
  try {
    const res = await fetch('./campus.json');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    tuttiIPunti = Array.isArray(data.punti) ? data.punti : [];
    aggiornaMappa();
  } catch (err) {
    aggiornaStato('Impossibile leggere campus.json: verifica nome e sintassi del file (o apri via server/GitHub Pages).');
    console.error(err);
  }
}

// Eventi pulsanti piano
document.querySelectorAll('#floor-buttons .btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const val = btn.dataset.floor;
    pianoAttivo = val === 'tutti' ? 'tutti' : Number(val);
    aggiornaBottoniPiano();
    aggiornaMappa();
  });
});

// Evento ricerca live
document.getElementById('search').addEventListener('input', aggiornaMappa);

// GPS live (funziona su HTTPS / GitHub Pages o localhost)
let userMarker = null;
let userCircle = null;
let watchId = null;

document.getElementById('btn-gps').addEventListener('click', () => {
  if (!navigator.geolocation) {
    aggiornaStato('Il browser non supporta la geolocalizzazione.');
    return;
  }

  if (userMarker) {
    map.flyTo(userMarker.getLatLng(), 19);
    return;
  }

  if (watchId !== null) {
    aggiornaStato('Ricerca segnale GPS già in corso...');
    return;
  }

  aggiornaStato('Ricerca segnale GPS in corso...');
  let centraSubito = true;

  watchId = navigator.geolocation.watchPosition(
    (pos) => {
      const { latitude, longitude, accuracy } = pos.coords;
      const latlng = [latitude, longitude];

      if (!userMarker) {
        userMarker = L.circleMarker(latlng, {
          radius: 7,
          fillColor: '#0ea5e9',
          color: '#ffffff',
          weight: 2,
          fillOpacity: 1
        }).addTo(map);

        userCircle = L.circle(latlng, {
          radius: accuracy,
          color: '#0ea5e9',
          weight: 1,
          fillOpacity: 0.15
        }).addTo(map);
      } else {
        userMarker.setLatLng(latlng);
        userCircle.setLatLng(latlng).setRadius(accuracy);
      }

      aggiornaStato(`GPS attivo (precisione ±${Math.round(accuracy)} m)`);
      if (centraSubito) {
        map.flyTo(latlng, 18);
        centraSubito = false;
      }
    },
    (err) => {
      watchId = null;
      aggiornaStato(`Errore GPS: ${err.message}`);
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
  );
});

// Strumento per costruire i tuoi input cliccando sulla mappa
map.on('click', (e) => {
  if (!document.getElementById('picker-mode').checked) return;

  const lat = Number(e.latlng.lat.toFixed(6));
  const lng = Number(e.latlng.lng.toFixed(6));
  const snippet = `"lat": ${lat}, "lng": ${lng}`;

  aggiornaStato(`Copiato negli appunti: ${snippet}`);
  navigator.clipboard?.writeText(snippet).catch(() => {});
});

caricaDati();
