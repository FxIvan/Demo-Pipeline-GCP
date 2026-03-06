'use strict';
// ─────────────────────────────────────────────────────────────────────────────
// EJEMPLO DE CÓDIGO — solo con fines didácticos.
// Todos los endpoints, proyectos y credenciales son ficticios.
// ─────────────────────────────────────────────────────────────────────────────
//
// COORDINADORA (paso 1/4)
//
// Rol: punto de entrada del pipeline.
// - Obtiene el número de envío actual desde la API externa.
// - Resetea el contador de lotes en Firestore.
// - Publica N mensajes en Pub/Sub (uno por lote de provincias).
//
// Trigger : Pub/Sub topic "pipeline-sync-envio"
// Emite a  : Pub/Sub topic "pipeline-sync-lotes"
// Instancias: SIEMPRE 1 (no necesita paralelismo aquí)
// ─────────────────────────────────────────────────────────────────────────────

const { PubSub }    = require('@google-cloud/pubsub');
const { Firestore } = require('@google-cloud/firestore');

const pubsub = new PubSub();
const db     = new Firestore({ databaseId: 'mi-base-de-datos' });

// ── Configuración (mock) ─────────────────────────────────────────────────────
const TOPIC_LOTES   = 'pipeline-sync-lotes';
const API_URL       = 'https://api.elecciones-mock.example.com/getNumeroEnvio/508';

// Credenciales inyectadas como variables de entorno — nunca en código fuente.
const API_USUARIO   = process.env.API_USUARIO  || '';
const API_PASSWORD  = process.env.API_PASSWORD || '';
const MODO          = process.env.MODO || 'escrutinio'; // 'avances' | 'escrutinio'

// 9 provincias divididas en 4 lotes de tamaño similar.
const LOTES = [
  ['01', '02'],         // lote 1: ~400 municipios
  ['03', '05', '06'],   // lote 2: ~700 municipios
  ['07', '09'],         // lote 3: ~800 municipios
  ['08', '04'],         // lote 4: ~400 municipios
];

// ── Obtiene el nº de envío desde la API ─────────────────────────────────────
async function obtenerNumeroEnvio() {
  const credenciales = Buffer.from(`${API_USUARIO}:${API_PASSWORD}`).toString('base64');
  const res = await fetch(API_URL, {
    headers: { Authorization: `Basic ${credenciales}` },
  });
  if (!res.ok) {
    throw new Error(`Error al obtener numEnvio: HTTP ${res.status}`);
  }
  const numEnv = parseInt(await res.text(), 10);
  if (isNaN(numEnv)) throw new Error('numEnvio inválido recibido desde la API');
  return numEnv;
}

// ── Handler principal ────────────────────────────────────────────────────────
/**
 * Cloud Function Gen1 — entry point: coordinar
 *
 * Recibe un mensaje vacío que actúa como "señal de inicio".
 * Puede ser disparado por Cloud Scheduler o manualmente.
 */
exports.coordinar = async (event, context) => {
  console.log(`[coordinadora] Inicio. eventId=${context.eventId}`);

  // 1. Obtener número de envío (es el identificador del batch actual en la API)
  const numEnv = await obtenerNumeroEnvio();
  console.log(`[coordinadora] numEnvio obtenido: ${numEnv}`);

  // 2. Resetear el contador de lotes completados en Firestore
  //    (el orquestador usa este contador para saber cuándo han terminado todos)
  await db.collection('sync').doc('estado').set({ completados: 0 });
  console.log('[coordinadora] Contador Firestore reseteado a 0.');

  // 3. Publicar un mensaje por lote en paralelo
  const topic = pubsub.topic(TOPIC_LOTES);
  const ids = await Promise.all(
    LOTES.map((codProv) =>
      topic.publishMessage({
        data: Buffer.from(JSON.stringify({ codProv, numEnv, modo: MODO })),
      })
    )
  );

  // Resultado esperado en Pub/Sub (ver mocks/mensaje-pubsub-lote.json):
  // { "codProv": ["07","08"], "numEnv": 42, "modo": "escrutinio" }

  console.log(`[coordinadora] Publicados ${ids.length} lotes. IDs: ${ids.join(', ')}`);
};
