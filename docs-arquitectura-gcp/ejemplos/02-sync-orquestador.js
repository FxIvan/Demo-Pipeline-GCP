'use strict';
// ─────────────────────────────────────────────────────────────────────────────
// EJEMPLO DE CÓDIGO — solo con fines didácticos.
// Todos los endpoints, proyectos y credenciales son ficticios.
// ─────────────────────────────────────────────────────────────────────────────
//
// ORQUESTADOR DE LOTE (paso 2/4)
//
// Rol: recibe un lote de provincias y hace el trabajo de descarga + fan-out.
// - Descarga el CSV de la API para cada provincia del lote.
// - Parsea los datos y guarda el resumen de totales en GCS.
// - Publica un mensaje por municipio al topic de workers (fan-out masivo).
// - Al terminar todos los lotes, dispara el servicio de carrusel.
//
// Trigger : Pub/Sub topic "pipeline-sync-lotes"
// Emite a  : Pub/Sub topic "pipeline-sync-municipio" (1 mensaje por municipio)
//            Pub/Sub topic "pipeline-carrusel"         (cuando todos los lotes OK)
// Instancias: 4 en paralelo (1 por lote)
// ─────────────────────────────────────────────────────────────────────────────

const { PubSub }    = require('@google-cloud/pubsub');
const { Storage }   = require('@google-cloud/storage');
const { Firestore } = require('@google-cloud/firestore');

const pubsub   = new PubSub();
const storage  = new Storage();
const db       = new Firestore({ databaseId: 'mi-base-de-datos' });

// ── Configuración (mock) ─────────────────────────────────────────────────────
const BUCKET             = 'elecciones-datos';
const TOPIC_MUNICIPIO    = 'pipeline-sync-municipio';
const TOPIC_CARRUSEL     = 'pipeline-carrusel';
const TOTAL_LOTES        = 4;
const BASE_URL           = 'https://api.elecciones-mock.example.com';
const API_USUARIO        = process.env.API_USUARIO  || '';
const API_PASSWORD       = process.env.API_PASSWORD || '';

const ENDPOINTS = {
  avances: {
    total:     (numEnv)          => `${BASE_URL}/getAvancesTotales/508/${numEnv}`,
    municipio: (codProv, numEnv) => `${BASE_URL}/getAvancesMunicipios/508/${codProv}/${numEnv}`,
  },
  escrutinio: {
    total:     (numEnv)          => `${BASE_URL}/getEscrutinioTotales/508/${numEnv}`,
    municipio: (codProv, numEnv) => `${BASE_URL}/getEscrutinioMunicipios/508/${codProv}/${numEnv}`,
  },
};

// ── Utilidades ───────────────────────────────────────────────────────────────
async function fetchCSV(url) {
  const credenciales = Buffer.from(`${API_USUARIO}:${API_PASSWORD}`).toString('base64');
  const res = await fetch(url, { headers: { Authorization: `Basic ${credenciales}` } });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
  return res.text();
}

async function guardarEnGCS(ruta, contenido) {
  await storage.bucket(BUCKET).file(ruta).save(contenido, {
    contentType: 'application/json',
    resumable:   false,
    metadata:    { cacheControl: 'no-cache' },
  });
}

// Publicamos a Pub/Sub — no a GCS — por eso Promise.all es seguro aquí:
// Pub/Sub acepta miles de mensajes simultáneos en un único batch HTTP.
async function publicarMunicipios(municipios, modo) {
  const topic = pubsub.topic(TOPIC_MUNICIPIO, {
    batching: { maxMessages: 2500, maxMilliseconds: 200 },
  });
  await Promise.all(
    municipios.map((mun) =>
      topic.publishMessage({ data: Buffer.from(JSON.stringify(mun)) })
    )
  );
}

// ── Handler principal ────────────────────────────────────────────────────────
/**
 * Cloud Function Gen1 — entry point: procesarLote
 *
 * El mensaje Pub/Sub contiene (ver mocks/mensaje-pubsub-lote.json):
 * { "codProv": ["07","08"], "numEnv": 42, "modo": "escrutinio" }
 */
exports.procesarLote = async (event) => {
  const { codProv, numEnv, modo } = JSON.parse(
    Buffer.from(event.data, 'base64').toString()
  );
  const endpoints = ENDPOINTS[modo];

  for (const prov of codProv) {
    console.log(`[sync] Procesando provincia ${prov}...`);

    // Descargar y parsear el CSV de totales
    const csvTotal = await fetchCSV(endpoints.total(numEnv));
    const totales  = parsearCSVTotales(csvTotal); // lógica de parseo real aquí

    // Guardar el resumen de la provincia en GCS
    await guardarEnGCS(`total/${prov}.json`, JSON.stringify(totales));

    // Descargar, parsear y hacer fan-out de municipios
    const csvMunicipios = await fetchCSV(endpoints.municipio(prov, numEnv));
    const municipios    = parsearCSVMunicipios(csvMunicipios); // lógica real aquí

    await publicarMunicipios(municipios, modo);
    console.log(`[sync] ${municipios.length} municipios publicados para prov ${prov}.`);
  }

  // ── ¿Terminaron todos los lotes? ─────────────────────────────────────────
  // Incremento atómico en Firestore para evitar race conditions
  const docRef = db.collection('sync').doc('estado');
  const { completados } = (await docRef.get()).data();
  const nuevoContador   = completados + 1;
  await docRef.update({ completados: nuevoContador });

  if (nuevoContador === TOTAL_LOTES) {
    console.log('[sync] Todos los lotes completados. Disparando carrusel...');
    await pubsub.topic(TOPIC_CARRUSEL).publishMessage({
      data: Buffer.from(JSON.stringify({ modo, numEnv })),
    });
  }
};

// Stubs de parseo — en el código real están en parsers/total.js y parsers/municipio.js
function parsearCSVTotales(csv) {
  // Ejemplo de estructura resultante: ver mocks/total-provincia.json
  return { _nota: 'parseo real en parsers/total.js' };
}
function parsearCSVMunicipios(csv) {
  // Ejemplo de estructura resultante: ver mocks/municipio.json
  return [{ _nota: 'parseo real en parsers/municipio.js' }];
}
