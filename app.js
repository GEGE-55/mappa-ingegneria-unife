const coloriCategoria = {
  edificio: '#0f766e',
  servizio: '#ea580c',
  parcheggio: '#0284c7',
  trasporti: '#7c3aed',
  aula: '#2563eb',
  laboratorio: '#7c3aed',
  biblioteca: '#059669'
};

const titoliFiltro = {
  tutti: 'Tutti i luoghi',
  edificio: 'Edifici e Corpi',
  servizio: 'Servizi',
  parcheggio: 'Parcheggi'
};

// Mappa principale del campus (basata su ferrara-map.svg con coordinate [y, x])
const campusMap = L.map('campus-map', {
  crs: L.CRS.Simple,
  minZoom: 0,
  maxZoom: 3,
  zoomSnap: 0.25,
  maxBoundsViscosity: 1.0,
  attributionControl: false
});

const campusBgLayer = L.layerGroup().addTo(campusMap);
// Contiene sempre e solo la freccia dell'ultimo luogo selezionato
const activeMarkerLayer = L.layerGroup().addTo(campusMap);
const campusPickerLayer = L.layerGroup().addTo(campusMap);

// Mappa interna multi-piano (es. Cattedrale P0)
let indoorMap = null;
let indoorLayer = null;
let indoorPickerLayer = null;
const indoorRoomsById = new Map();

// Stato dell'app
let datiCampus = { mappa: null, edifici: [], punti: [] };
let filtroAttivo = 'tutti';
let luogoSelezionatoId = null;
let edificioAttivo = null;
let pianoAttivo = null;
let ultimoCoord = null;
let avvisoVisto = false;

function isMobile() {
  return window.matchMedia('(max-width: 640px)').matches;
}

function apriPannelloLuoghi() {
  const panel = document.getElementById('places-panel');
  const fabWrap = document.getElementById('places-fab-wrap');
  const hint = document.getElementById('places-hint');
  panel.classList.add('panel-open');
  fabWrap.classList.add('hidden-by-panel');
  if (!avvisoVisto && hint) {
    avvisoVisto = true;
    hint.classList.add('hidden');
  }
}

function chiudiPannelloLuoghi() {
  const panel = document.getElementById('places-panel');
  const fabWrap = document.getElementById('places-fab-wrap');
  panel.classList.remove('panel-open');
  if (!edificioAttivo) {
    fabWrap.classList.remove('hidden-by-panel');
  }
}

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

function disegnaSfondoCampus() {
  campusBgLayer.clearLayers();
  const m = datiCampus.mappa || { immagine: './ferrara-map.svg', larghezza: 1200, altezza: 960 };
  const w = Number(m.larghezza) || 1200;
  const h = Number(m.altezza) || 960;
  const bounds = [[0, 0], [h, w]];

  const overlay = L.imageOverlay(m.immagine, bounds, {
    opacity: 1,
    interactive: false
  }).addTo(campusBgLayer);

  overlay.on('error', () => {
    aggiornaStato(`Errore: impossibile caricare "${m.immagine}". Verifica che sia nella home di GitHub.`);
  });

  campusMap.setMaxBounds(bounds);
  campusMap.options.maxBoundsViscosity = 1.0;
  campusMap.setView([h * 0.5, w * 0.5], isMobile() ? 0.25 : 0.5);
  campusMap.setMinZoom(0);

  disegnaPerimetroCampus();
}

// Perimetro estetico del polo (non interattivo, non interferisce con clic o frecce)
function disegnaPerimetroCampus() {
  const puntiPerimetro = [
    [562, 490], // Punto 1
    [526, 543], // Punto 2
    [506, 556], // Punto 3
    [486, 559], // Punto 4
    [431, 521], // Punto 5
    [395, 469], // Punto 6
    [406, 459], // Punto 7
    [474, 462], // Punto 8
    [514, 468], // Punto 9
    [563, 489]  // Punto 10 (si richiude sul Punto 1)
  ];

  // Alone morbido esterno
  L.polygon(puntiPerimetro, {
    color: '#0f766e',
    weight: 7,
    opacity: 0.16,
    fill: false,
    lineJoin: 'round',
    lineCap: 'round',
    interactive: false
  }).addTo(campusBgLayer);

  // Linea tratteggiata principale + riempimento leggerissimo
  L.polygon(puntiPerimetro, {
    color: '#0f5132',
    weight: 3,
    opacity: 0.85,
    dashArray: '8, 6',
    lineJoin: 'round',
    lineCap: 'round',
    fillColor: '#0f766e',
    fillOpacity: 0.08,
    interactive: false
  }).addTo(campusBgLayer);
}

// Rimuove la freccia precedente e mostra solo la nuova.
// Solo per Cattedrale mostra il riquadro "GUARDA piano: piano terra, primo piano, intermezzo, secondo piano".
function mostraFrecciaSu(item) {
  activeMarkerLayer.clearLayers();
  luogoSelezionatoId = item.id;
  aggiornaEvidenziazioneLista();

  // Richiude automaticamente la tendina per lasciare libera la mappa
  chiudiPannelloLuoghi();

  if (!Array.isArray(item.coord) || item.coord.length !== 2) return;

  const colore = item.colore || '#e11d48';
  const icona = L.divIcon({
    className: '',
    html: `
      <div class="selected-arrow-wrap">
        <div class="selected-arrow-label" style="background:${colore};">${esc(item.nome)}</div>
        <div class="selected-arrow-tip" style="border-top-color:${colore};"></div>
      </div>
    `,
    iconSize: null
  });

  const marker = L.marker(item.coord, { icon: icona, interactive: true }).addTo(activeMarkerLayer);

  if (item.id === 'cattedrale') {
    const popupHtml = `
      <div style="font-size:13px;line-height:1.5;">
        <strong>Cattedrale</strong><br />
        <span><strong>GUARDA piano:</strong>
          <a href="#" onclick="apriEdificio('cattedrale', 'P0'); return false;" style="color:#0f5132;font-weight:700;">piano terra</a>,
          <a href="#" onclick="aggiornaStato('Piantina Primo Piano non ancora caricata.'); return false;" style="color:#586960;font-weight:600;">primo piano</a>,
          <a href="#" onclick="aggiornaStato('Piantina Intermezzo non ancora caricata.'); return false;" style="color:#586960;font-weight:600;">intermezzo</a>,
          <a href="#" onclick="aggiornaStato('Piantina Secondo Piano non ancora caricata.'); return false;" style="color:#586960;font-weight:600;">secondo piano</a>
        </span>
      </div>
    `;
    marker.bindPopup(popupHtml, { offset: [0, -34] });
    marker.openPopup();
    marker.on('click', () => marker.openPopup());
  } else if (item.haPiani) {
    marker.on('click', () => apriEdificio(item.id));
  }

  campusMap.setView(item.coord, Math.max(campusMap.getZoom(), 1));
  aggiornaStato(`Selezionato: ${item.nomeCompleto || item.nome}`);
}

function aggiornaEvidenziazioneLista() {
  document.querySelectorAll('#places-list .place-item').forEach((el) => {
    el.classList.toggle('selected', el.dataset.id === luogoSelezionatoId);
  });
}

function aggiornaListaLaterale() {
  const titleEl = document.getElementById('places-title');
  const countEl = document.getElementById('places-count');
  const fabCountEl = document.getElementById('fab-places-count');
  const listEl = document.getElementById('places-list');

  titleEl.textContent = titoliFiltro[filtroAttivo] || 'Luoghi';
  listEl.innerHTML = '';

  const voci = [];

  (datiCampus.edifici || []).forEach((ed) => {
    if (filtroAttivo !== 'tutti' && filtroAttivo !== 'edificio') return;
    const haPiani = Array.isArray(ed.piani) && ed.piani.length > 0;
    voci.push({
      id: ed.id,
      nome: ed.nomeBreve || ed.nome,
      nomeCompleto: ed.nome,
      sub: ed.id === 'cattedrale' ? 'Guarda i piani interni' : (ed.note || 'Edificio'),
      note: ed.note || 'Blocco didattico',
      colore: ed.colore || coloriCategoria.edificio,
      coord: ed.centro,
      maps: ed.maps,
      haPiani
    });
  });

  (datiCampus.punti || []).forEach((pt) => {
    if (filtroAttivo !== 'tutti' && pt.categoria !== filtroAttivo) return;
    voci.push({
      id: pt.id,
      nome: pt.nome,
      nomeCompleto: pt.nome,
      sub: pt.note || pt.categoria,
      note: pt.note || '',
      colore: coloriCategoria[pt.categoria] || '#475569',
      coord: pt.pos,
      maps: pt.maps,
      haPiani: false
    });
  });

  countEl.textContent = String(voci.length);
  if (fabCountEl) fabCountEl.textContent = String(voci.length);

  if (voci.length === 0) {
    listEl.innerHTML = '<div style="padding:10px;font-size:12px;color:#586960;">Nessun luogo in questa categoria.</div>';
    return;
  }

  voci.forEach((v) => {
    const item = document.createElement('div');
    item.className = 'place-item';
    item.dataset.id = v.id;
    item.innerHTML = `
      <span class="place-dot" style="background:${v.colore};"></span>
      <div class="place-info">
        <div class="place-name">${esc(v.nome)}</div>
        <div class="place-sub">${esc(v.sub)}</div>
      </div>
    `;
    item.addEventListener('click', () => {
      mostraFrecciaSu(v);
    });
    listEl.appendChild(item);
  });

  aggiornaEvidenziazioneLista();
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
    registraCoord(e.latlng, false);
  });
}

function aggiornaBottoniPiano() {
  document.querySelectorAll('#floor-buttons .pill').forEach((btn) => {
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

  if (piano.immagine) {
    const overlay = L.imageOverlay(piano.immagine, bounds, {
      opacity: 1,
      interactive: false
    }).addTo(indoorLayer);

    overlay.on('error', () => {
      aggiornaStato(`Errore: impossibile caricare "${piano.immagine}". Controlla il nome del file su GitHub.`);
    });

    L.rectangle(bounds, {
      color: edificioAttivo.colore || '#0f5132',
      weight: 2,
      fill: false,
      interactive: false
    }).addTo(indoorLayer);
  } else {
    L.rectangle(bounds, {
      color: edificioAttivo.colore || '#0f5132',
      weight: 2,
      fillColor: '#ffffff',
      fillOpacity: 1,
      interactive: false
    }).addTo(indoorLayer);
  }

  (piano.stanze || []).forEach((s) => {
    const colore = coloriCategoria[s.categoria] || '#475569';
    const popupHtml = `
      <strong>${esc(s.nome)}</strong><br />
      <span>${esc(edificioAttivo.nomeBreve || edificioAttivo.nome)} — ${esc(piano.nome || piano.codice)}</span><br />
      <small>${esc(s.note || '')}</small>
    `;

    if (Array.isArray(s.pos) && s.pos.length === 2) {
      const m = L.circleMarker(s.pos, {
        radius: 9,
        fillColor: colore,
        color: '#fff',
        weight: 2,
        fillOpacity: 0.95
      }).addTo(indoorLayer);
      m.bindTooltip(esc(s.nome), { permanent: true, direction: 'top', offset: [0, -8], className: 'room-label' });
      m.bindPopup(popupHtml);
      indoorRoomsById.set(s.id, m);
    }
  });

  indoorMap.setMaxBounds([[-h * 0.3, -w * 0.3], [h * 1.3, w * 1.3]]);
  indoorMap.fitBounds(bounds, { padding: [24, 24] });
  aggiornaStato(`${edificioAttivo.nome} — ${piano.nome || piano.codice}`);

  if (stanzaIdDaAprire && indoorRoomsById.has(stanzaIdDaAprire)) {
    const target = indoorRoomsById.get(stanzaIdDaAprire);
    indoorMap.setView(target.getLatLng(), 1);
    target.openPopup();
  }
}

function apriEdificio(edificioId, codicePiano = null, stanzaIdDaAprire = null) {
  const ed = (datiCampus.edifici || []).find((e) => e.id === edificioId);
  if (!ed || !Array.isArray(ed.piani) || ed.piani.length === 0) return;

  edificioAttivo = ed;
  const p0 = ed.piani.find((p) => p.codice === 'P0');
  pianoAttivo = codicePiano || (p0 ? p0.codice : ed.piani[0].codice);

  document.getElementById('campus-map').classList.add('hidden');
  document.getElementById('indoor-map').classList.remove('hidden');
  document.getElementById('places-panel').classList.add('hidden');
  document.getElementById('places-panel').classList.remove('panel-open');
  document.getElementById('places-fab-wrap').classList.add('hidden-by-panel');
  document.getElementById('filters').classList.add('hidden');
  document.getElementById('btn-back').classList.remove('hidden');

  const titleEl = document.getElementById('building-title');
  titleEl.textContent = ed.nomeBreve || ed.nome;
  titleEl.classList.remove('hidden');

  const floorBox = document.getElementById('floor-buttons');
  floorBox.innerHTML = '';
  document.getElementById('floor-wrapper').classList.remove('hidden');

  ed.piani.forEach((p) => {
    const btn = document.createElement('button');
    btn.className = 'pill';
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
  document.getElementById('places-panel').classList.remove('hidden');
  document.getElementById('places-fab-wrap').classList.remove('hidden-by-panel');
  document.getElementById('filters').classList.remove('hidden');
  document.getElementById('btn-back').classList.add('hidden');
  document.getElementById('building-title').classList.add('hidden');
  document.getElementById('floor-wrapper').classList.add('hidden');

  azzeraPicker();
  requestAnimationFrame(() => campusMap.invalidateSize());
  aggiornaStato('Apri la tendina in basso o usa la barra di ricerca per trovare edifici, servizi e parcheggi sulla mappa.');
}

// Ricerca globale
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
    if (`${ed.nome} ${ed.nomeBreve} ${ed.note ?? ''}`.toLowerCase().includes(query)) {
      const haPiani = Array.isArray(ed.piani) && ed.piani.length > 0;
      risultati.push({
        titolo: ed.nome,
        meta: haPiani ? `Edificio · ${ed.piani.length} piano/i` : 'Edificio',
        azione: () => {
          if (edificioAttivo) tornaAlCampus();
          filtroAttivo = 'tutti';
          aggiornaFiltri();
          aggiornaListaLaterale();
          requestAnimationFrame(() => {
            mostraFrecciaSu({
              id: ed.id,
              nome: ed.nomeBreve || ed.nome,
              nomeCompleto: ed.nome,
              note: ed.note || 'Blocco didattico',
              colore: ed.colore || coloriCategoria.edificio,
              coord: ed.centro,
              maps: ed.maps,
              haPiani
            });
          });
        }
      });
    }

    (ed.piani || []).forEach((p) => {
      (p.stanze || []).forEach((s) => {
        if (`${s.nome} ${s.categoria} ${s.note ?? ''} ${ed.nome}`.toLowerCase().includes(query)) {
          risultati.push({
            titolo: s.nome,
            meta: `${ed.nomeBreve || ed.nome} · ${p.codice}`,
            azione: () => apriEdificio(ed.id, p.codice, s.id)
          });
        }
      });
    });
  });

  (datiCampus.punti || []).forEach((pt) => {
    if (`${pt.nome} ${pt.categoria} ${pt.note ?? ''}`.toLowerCase().includes(query)) {
      risultati.push({
        titolo: pt.nome,
        meta: pt.categoria.charAt(0).toUpperCase() + pt.categoria.slice(1),
        azione: () => {
          if (edificioAttivo) tornaAlCampus();
          filtroAttivo = 'tutti';
          aggiornaFiltri();
          aggiornaListaLaterale();
          requestAnimationFrame(() => {
            mostraFrecciaSu({
              id: pt.id,
              nome: pt.nome,
              nomeCompleto: pt.nome,
              note: pt.note || '',
              colore: coloriCategoria[pt.categoria] || '#475569',
              coord: pt.pos,
              maps: pt.maps,
              haPiani: false
            });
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
      const div = document.createElement('div');
      div.className = 'result-item';
      div.innerHTML = `<strong>${esc(r.titolo)}</strong><div class="result-meta">${esc(r.meta)}</div>`;
      div.addEventListener('click', () => {
        input.value = '';
        resultsEl.style.display = 'none';
        r.azione();
      });
      resultsEl.appendChild(div);
    });
  }
  resultsEl.style.display = 'block';
}

function aggiornaFiltri() {
  document.querySelectorAll('#filters .pill').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.filter === filtroAttivo);
  });
}

// Strumento Prendi coord.
function registraCoord(latlng, isCampus) {
  const y = Math.round(latlng.lat);
  const x = Math.round(latlng.lng);
  ultimoCoord = { y, x, isCampus };

  const targetLayer = isCampus ? campusPickerLayer : indoorPickerLayer;
  const targetMap = isCampus ? campusMap : indoorMap;
  if (targetLayer && targetMap) {
    targetLayer.clearLayers();
    L.circleMarker([y, x], {
      radius: 7,
      color: '#e11d48',
      fillColor: '#e11d48',
      fillOpacity: 1
    }).addTo(targetLayer);
  }

  const chiave = isCampus ? 'centro/pos' : 'pos';
  const snippet = `"pos": [${y}, ${x}]`;
  document.getElementById('picker-info').textContent = `Copiato (${chiave}): ${snippet}`;
  copiaTesto(snippet, `Copiato negli appunti: ${snippet}`);
}

function azzeraPicker() {
  ultimoCoord = null;
  campusPickerLayer.clearLayers();
  indoorPickerLayer?.clearLayers();
  document.getElementById('picker-info').textContent = 'Clicca sulla mappa per copiare le coordinate [y, x].';
}

// Eventi schermata di benvenuto
const btnWelcome = document.getElementById('btn-welcome-enter');
if (btnWelcome) {
  btnWelcome.addEventListener('click', () => {
    document.getElementById('welcome-overlay').style.display = 'none';
    setTimeout(() => campusMap.invalidateSize(), 100);
  });
}

// Eventi UI
document.getElementById('btn-back').addEventListener('click', tornaAlCampus);
document.getElementById('search').addEventListener('input', eseguiRicerca);
document.getElementById('btn-open-places').addEventListener('click', apriPannelloLuoghi);
document.getElementById('btn-close-places').addEventListener('click', chiudiPannelloLuoghi);

document.querySelectorAll('#filters .pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    filtroAttivo = btn.dataset.filter;
    aggiornaFiltri();
    aggiornaListaLaterale();
    if (!edificioAttivo) {
      apriPannelloLuoghi();
    }
  });
});

document.getElementById('picker-mode').addEventListener('change', (e) => {
  const attivo = e.target.checked;
  document.getElementById('picker-panel').classList.toggle('hidden', !attivo);
  azzeraPicker();
});

document.getElementById('btn-copy-picker').addEventListener('click', () => {
  if (!ultimoCoord) return;
  const snippet = `"pos": [${ultimoCoord.y}, ${ultimoCoord.x}]`;
  copiaTesto(snippet, `Copiato: ${snippet}`);
});

document.getElementById('btn-clear-picker').addEventListener('click', azzeraPicker);

campusMap.on('click', (e) => {
  if (!document.getElementById('picker-mode').checked) return;
  registraCoord(e.latlng, true);
});

async function caricaDati() {
  try {
    const res = await fetch('./campus.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    datiCampus = await res.json();
    disegnaSfondoCampus();
    aggiornaListaLaterale();
  } catch (err) {
    aggiornaStato('Impossibile leggere campus.json: controlla virgole e parentesi.');
    console.error(err);
  }
}

caricaDati();
