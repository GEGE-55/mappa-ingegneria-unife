const DEFAULT_CENTER = [44.83425, 11.5990];

const coloriCategoria = {
  aula: '#2563eb',
  laboratorio: '#7c3aed',
  biblioteca: '#059669',
  ingresso: '#d97706',
  servizio: '#dc2626'
};

// Mappa esterna (OpenStreetMap)
const campusMap = L.map('campus-map').setView(DEFAULT_CENTER, 17);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxNativeZoom: 19,
  maxZoom: 21,
  attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
}).addTo(campusMap);

const buildingsLayer = L.layerGroup().addTo(campusMap);
const externalPointsLayer = L.layerGroup().addTo(campusMap);
const campusPickerLayer = L.layerGroup().addTo(campusMap);
const externalMarkersById = new Map();

// Mappa interna dedicata (L.CRS.Simple: coordinate [y, x] dritte)
let indoorMap = null;
let indoorLayer = null;
let indoorPickerLayer = null;
const indoorRoomsById = new Map();

// Stato dell'app
let datiCampus = { puntiEsterni: [], edifici: [] };
let edificioAttivo = null;
let pianoAttivo = null;

// Stato dello strumento "Prendi coord."
let angoliPoligono = [];
let ultimoPuntoIndoor = null;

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

function copiaTesto(testo, conferma) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(testo)
      .then(() => aggiornaStato(conferma))
      .catch(() => aggiornaStato(testo));
  } else {
    aggiornaStato(testo);
  }
}

function disegnaVistaCampus() {
  buildingsLayer.clearLayers();
  externalPointsLayer.clearLayers();
  externalMarkersById.clear();

  // Edifici cliccabili
  (datiCampus.edifici || []).forEach((ed) => {
    if (!Array.isArray(ed.poligono) || ed.poligono.length < 3) return;
    const colore = ed.colore || '#2563eb';

    const poly = L.polygon(ed.poligono, {
      color: colore,
      weight: 2.5,
      fillColor: colore,
      fillOpacity: 0.25
    }).addTo(buildingsLayer);

    poly.bindTooltip(esc(ed.nomeBreve || ed.nome), {
      permanent: true,
      direction: 'center',
      className: 'building-label'
    });

    poly.on('mouseover', () => poly.setStyle({ fillOpacity: 0.45 }));
    poly.on('mouseout', () => poly.setStyle({ fillOpacity: 0.25 }));

    poly.on('click', (e) => {
      if (document.getElementById('picker-mode').checked) {
        registraAngoloCampus(e.latlng);
        L.DomEvent.stopPropagation(e);
        return;
      }
      apriEdificio(ed.id);
    });
  });

  // Punti esterni (es. Biblioteca, parcheggi bici, fermate bus)
  (datiCampus.puntiEsterni || []).forEach((p) => {
    const colore = coloriCategoria[p.categoria] || '#475569';
    const marker = L.circleMarker([p.lat, p.lng], {
      radius: 9,
      fillColor: colore,
      color: '#ffffff',
      weight: 2,
      fillOpacity: 0.95
    }).addTo(externalPointsLayer);

    marker.bindPopup(`
      <strong>${esc(p.nome)}</strong><br />
      <small>${esc(p.note)}</small>
    `);

    marker.on('click', (e) => {
      if (document.getElementById('picker-mode').checked) {
        registraAngoloCampus(e.latlng);
        L.DomEvent.stopPropagation(e);
      }
    });

    externalMarkersById.set(p.id, marker);
  });
}

function inizializzaIndoorMap() {
  if (indoorMap) return;

  indoorMap = L.map('indoor-map', {
    crs: L.CRS.Simple,
    minZoom: -2,
    maxZoom: 4,
    zoomSnap: 0.25,
    attributionControl: false
  });

  indoorLayer = L.layerGroup().addTo(indoorMap);
  indoorPickerLayer = L.layerGroup().addTo(indoorMap);

  indoorMap.on('click', (e) => {
    if (!document.getElementById('picker-mode').checked) return;
    registraPuntoIndoor(e.latlng);
  });
}

function aggiornaBottoniPiano() {
  document.querySelectorAll('#floor-buttons .btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.floor === pianoAttivo);
  });
}

function disegnaPianoAttivo(stanzaIdDaAprire = null) {
  if (!edificioAttivo || !indoorMap) return;
  const piano = edificioAttivo.piani.find((p) => p.codice === pianoAttivo) || edificioAttivo.piani[0];
  if (!piano) return;

  indoorLayer.clearLayers();
  indoorRoomsById.clear();

  const w = Number(piano.larghezza) || 100;
  const h = Number(piano.altezza) || 60;
  const bounds = [[0, 0], [h, w]];

  // Sfondo base del piano
  L.rectangle(bounds, {
    color: edificioAttivo.colore || '#2563eb',
    weight: 2.5,
    fillColor: '#f8fafc',
    fillOpacity: 1,
    interactive: false
  }).addTo(indoorLayer);

  // Griglia leggera (finché non imposti una tua immagine PNG/SVG in "immagine")
  if (piano.immagine) {
    L.imageOverlay(piano.immagine, bounds).addTo(indoorLayer);
  } else {
    for (let x = 10; x < w; x += 10) {
      L.polyline([[0, x], [h, x]], { color: '#e2e8f0', weight: 1, interactive: false }).addTo(indoorLayer);
    }
    for (let y = 10; y < h; y += 10) {
      L.polyline([[y, 0], [y, w]], { color: '#e2e8f0', weight: 1, interactive: false }).addTo(indoorLayer);
    }
  }

  // Disegno delle stanze: supporta sia "rettangolo" che "pos"
  (piano.stanze || []).forEach((s) => {
    const colore = coloriCategoria[s.categoria] || '#475569';
    const popupHtml = `
      <strong>${esc(s.nome)}</strong><br />
      <span>${esc(edificioAttivo.nomeBreve || edificioAttivo.nome)} — ${esc(piano.nome || piano.codice)}</span><br />
      <small>${esc(s.note)}</small>
    `;

    let layer = null;
    if (Array.isArray(s.rettangolo) && s.rettangolo.length === 2) {
      layer = L.rectangle(s.rettangolo, {
        color: colore,
        weight: 2,
        fillColor: colore,
        fillOpacity: 0.25
      }).addTo(indoorLayer);

      layer.bindTooltip(esc(s.nome), {
        permanent: true,
        direction: 'center',
        className: 'room-label'
      });
    } else if (Array.isArray(s.pos) && s.pos.length === 2) {
      layer = L.circleMarker(s.pos, {
        radius: 10,
        fillColor: colore,
        color: '#ffffff',
        weight: 2,
        fillOpacity: 0.95
      }).addTo(indoorLayer);

      layer.bindTooltip(esc(s.nome), {
        permanent: true,
        direction: 'top',
        offset: [0, -10],
        className: 'room-label'
      });
    }

    if (layer) {
      layer.bindPopup(popupHtml);
      layer.on('click', (e) => {
        if (document.getElementById('picker-mode').checked) {
          registraPuntoIndoor(e.latlng);
          L.DomEvent.stopPropagation(e);
        }
      });
      indoorRoomsById.set(s.id, layer);
    }
  });

  indoorMap.setMaxBounds([[-h * 0.3, -w * 0.3], [h * 1.3, w * 1.3]]);
  indoorMap.fitBounds(bounds, { padding: [24, 24] });

  const notaPiano = piano.immagine
    ? ''
    : ' · griglia base (sostituibile con tua immagine PNG/SVG)';
  aggiornaStato(`${edificioAttivo.nome} — ${piano.nome || piano.codice}${notaPiano}`);

  if (stanzaIdDaAprire && indoorRoomsById.has(stanzaIdDaAprire)) {
    const target = indoorRoomsById.get(stanzaIdDaAprire);
    if (typeof target.getBounds === 'function') {
      indoorMap.fitBounds(target.getBounds(), { padding: [60, 60] });
    } else if (typeof target.getLatLng === 'function') {
      indoorMap.setView(target.getLatLng(), 1);
    }
    target.openPopup();
  }
}

function apriEdificio(edificioId, codicePiano = null, stanzaIdDaAprire = null) {
  const ed = (datiCampus.edifici || []).find((e) => e.id === edificioId);
  if (!ed || !Array.isArray(ed.piani) || ed.piani.length === 0) return;

  edificioAttivo = ed;
  pianoAttivo = codicePiano || ed.piani[0].codice;

  document.getElementById('campus-map').classList.add('hidden');
  document.getElementById('indoor-map').classList.remove('hidden');
  document.getElementById('btn-back').classList.remove('hidden');

  const titleEl = document.getElementById('building-title');
  titleEl.textContent = ed.nomeBreve || ed.nome;
  titleEl.classList.remove('hidden');

  const floorBox = document.getElementById('floor-buttons');
  floorBox.innerHTML = '';
  floorBox.classList.remove('hidden');

  ed.piani.forEach((p) => {
    const btn = document.createElement('button');
    btn.className = 'btn';
    btn.dataset.floor = p.codice;
    btn.textContent = p.codice;
    btn.title = p.nome || p.codice;
    btn.addEventListener('click', () => {
      pianoAttivo = p.codice;
      aggiornaBottoniPiano();
      disegnaPianoAttivo();
    });
    floorBox.appendChild(btn);
  });

  aggiornaBottoniPiano();
  inizializzaIndoorMap();
  azzeraPicker();

  requestAnimationFrame(() => {
    indoorMap.invalidateSize();
    disegnaPianoAttivo(stanzaIdDaAprire);
  });
}

function tornaAlCampus() {
  edificioAttivo = null;
  pianoAttivo = null;

  document.getElementById('indoor-map').classList.add('hidden');
  document.getElementById('campus-map').classList.remove('hidden');
  document.getElementById('btn-back').classList.add('hidden');
  document.getElementById('building-title').classList.add('hidden');
  document.getElementById('floor-buttons').classList.add('hidden');

  azzeraPicker();
  requestAnimationFrame(() => {
    campusMap.invalidateSize();
  });
  aggiornaStato('Clicca un edificio colorato sulla mappa per aprire i suoi piani.');
}

// Ricerca globale tra edifici, stanze di tutti i piani e punti esterni
function eseguiRicerca() {
  const input = document.getElementById('search');
  const query = input.value.trim().toLowerCase();
  const resultsEl = document.getElementById('results');

  if (!query) {
    resultsEl.style.display = 'none';
    return;
  }

  const risultati = [];

  (datiCampus.edifici || []).forEach((ed) => {
    if (`${ed.nome} ${ed.nomeBreve}`.toLowerCase().includes(query)) {
      risultati.push({
        titolo: ed.nome,
        meta: `Edificio · ${ed.piani.length} piani`,
        azione: () => apriEdificio(ed.id)
      });
    }

    (ed.piani || []).forEach((p) => {
      (p.stanze || []).forEach((s) => {
        if (`${s.nome} ${s.categoria} ${s.note ?? ''} ${ed.nome}`.toLowerCase().includes(query)) {
          risultati.push({
            titolo: s.nome,
            meta: `${ed.nomeBreve || ed.nome} · ${p.codice} (${p.nome || ''}) · ${s.categoria}`,
            azione: () => apriEdificio(ed.id, p.codice, s.id)
          });
        }
      });
    });
  });

  (datiCampus.puntiEsterni || []).forEach((pt) => {
    if (`${pt.nome} ${pt.categoria} ${pt.note ?? ''}`.toLowerCase().includes(query)) {
      risultati.push({
        titolo: pt.nome,
        meta: `Esterno · ${pt.categoria}`,
        azione: () => {
          tornaAlCampus();
          requestAnimationFrame(() => {
            campusMap.flyTo([pt.lat, pt.lng], 19);
            externalMarkersById.get(pt.id)?.openPopup();
          });
        }
      });
    }
  });

  resultsEl.innerHTML = '';
  if (risultati.length === 0) {
    resultsEl.innerHTML = '<div class="result-item result-meta">Nessun risultato trovato.</div>';
  } else {
    risultati.forEach((r) => {
      const item = document.createElement('div');
      item.className = 'result-item';
      item.innerHTML = `
        <div><strong>${esc(r.titolo)}</strong></div>
        <div class="result-meta">${esc(r.meta)}</div>
      `;
      item.addEventListener('click', () => {
        input.value = '';
        resultsEl.style.display = 'none';
        r.azione();
      });
      resultsEl.appendChild(item);
    });
  }
  resultsEl.style.display = 'block';
}

// Strumento "Prendi coord." (doppio uso: poligoni fuori, [y, x] dentro)
function registraAngoloCampus(latlng) {
  const lat = Number(latlng.lat.toFixed(6));
  const lng = Number(latlng.lng.toFixed(6));
  angoliPoligono.push([lat, lng]);

  campusPickerLayer.clearLayers();
  angoliPoligono.forEach((pt) => {
    L.circleMarker(pt, {
      radius: 5,
      color: '#f59e0b',
      fillColor: '#f59e0b',
      fillOpacity: 1
    }).addTo(campusPickerLayer);
  });
  if (angoliPoligono.length >= 2) {
    L.polygon(angoliPoligono, {
      color: '#f59e0b',
      weight: 2,
      dashArray: '5, 5',
      fillOpacity: 0.15
    }).addTo(campusPickerLayer);
  }

  document.getElementById('picker-info').textContent =
    `${angoliPoligono.length} punti · ultimo: [${lat}, ${lng}]`;
}

function registraPuntoIndoor(latlng) {
  const y = Math.round(latlng.lat * 10) / 10;
  const x = Math.round(latlng.lng * 10) / 10;
  ultimoPuntoIndoor = [y, x];

  if (indoorPickerLayer) {
    indoorPickerLayer.clearLayers();
    L.circleMarker([y, x], {
      radius: 6,
      color: '#e11d48',
      fillColor: '#e11d48',
      fillOpacity: 1
    }).addTo(indoorPickerLayer);
  }

  const snippet = `"pos": [${y}, ${x}]`;
  document.getElementById('picker-info').textContent = `Copiato: ${snippet}`;
  copiaTesto(snippet, `Copiato negli appunti: ${snippet}`);
}

function azzeraPicker() {
  angoliPoligono = [];
  ultimoPuntoIndoor = null;
  campusPickerLayer.clearLayers();
  indoorPickerLayer?.clearLayers();
  document.getElementById('picker-info').textContent = edificioAttivo
    ? 'Clicca sulla piantina per ottenere [y, x].'
    : 'Clicca gli angoli di un edificio per copiare il poligono.';
}

// Eventi interfaccia
document.getElementById('btn-back').addEventListener('click', tornaAlCampus);
document.getElementById('search').addEventListener('input', eseguiRicerca);

document.getElementById('picker-mode').addEventListener('change', (e) => {
  const attivo = e.target.checked;
  document.getElementById('picker-panel').classList.toggle('hidden', !attivo);
  if (!attivo) {
    azzeraPicker();
  } else {
    azzeraPicker();
    aggiornaStato(edificioAttivo
      ? 'Modalità coord. interna: clicca sulla piantina per copiare [y, x].'
      : 'Modalità poligono: clicca gli angoli dell’edificio sulla mappa poi premi Copia.');
  }
});

document.getElementById('btn-copy-picker').addEventListener('click', () => {
  if (edificioAttivo) {
    if (!ultimoPuntoIndoor) return;
    const snippet = `"pos": [${ultimoPuntoIndoor[0]}, ${ultimoPuntoIndoor[1]}]`;
    copiaTesto(snippet, `Copiato: ${snippet}`);
  } else {
    if (angoliPoligono.length === 0) return;
    if (angoliPoligono.length === 1) {
      const [lat, lng] = angoliPoligono[0];
      const snippet = `"lat": ${lat}, "lng": ${lng}`;
      copiaTesto(snippet, `Copiato punto singolo: ${snippet}`);
    } else {
      const snippet = `"poligono": ${JSON.stringify(angoliPoligono)}`;
      copiaTesto(snippet, `Copiati ${angoliPoligono.length} angoli in "poligono"!`);
    }
  }
});

document.getElementById('btn-clear-picker').addEventListener('click', azzeraPicker);

campusMap.on('click', (e) => {
  if (!document.getElementById('picker-mode').checked) return;
  registraAngoloCampus(e.latlng);
});

// GPS live (solo vista esterna)
let userMarker = null;
let userCircle = null;
let watchId = null;

document.getElementById('btn-gps').addEventListener('click', () => {
  if (edificioAttivo) {
    tornaAlCampus();
  }
  if (!navigator.geolocation) {
    aggiornaStato('Il browser non supporta la geolocalizzazione.');
    return;
  }
  if (userMarker) {
    campusMap.flyTo(userMarker.getLatLng(), 19);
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
        }).addTo(campusMap);

        userCircle = L.circle(latlng, {
          radius: accuracy,
          color: '#0ea5e9',
          weight: 1,
          fillOpacity: 0.15
        }).addTo(campusMap);
      } else {
        userMarker.setLatLng(latlng);
        userCircle.setLatLng(latlng).setRadius(accuracy);
      }

      aggiornaStato(`GPS attivo (precisione ±${Math.round(accuracy)} m)`);
      if (centraSubito) {
        campusMap.flyTo(latlng, 18);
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

async function caricaDati() {
  try {
    const res = await fetch('./campus.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    datiCampus = await res.json();

    if (Array.isArray(datiCampus.centroCampus) && datiCampus.centroCampus.length === 2) {
      campusMap.setView(datiCampus.centroCampus, datiCampus.zoomIniziale || 17);
    }
    disegnaVistaCampus();
  } catch (err) {
    aggiornaStato('Impossibile leggere campus.json: controlla virgole e parentesi.');
    console.error(err);
  }
}

caricaDati();
