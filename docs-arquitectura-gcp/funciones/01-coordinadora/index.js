'use strict';
// ─────────────────────────────────────────────────────────────────────────────
// DEMO — Coordinadora
// Punto de entrada del pipeline. No llama a ninguna API externa.
// numEnv está mockeado a 1 (en producción se obtendría de la API).
//
// Trigger : Pub/Sub topic  $TOPIC_ENVIO    (por defecto: demo-pipeline-envio)
// Emite a : Pub/Sub topic  $TOPIC_LOTES   (por defecto: demo-pipeline-lotes)
// ─────────────────────────────────────────────────────────────────────────────

const { PubSub } = require('@google-cloud/pubsub');

const pubsub = new PubSub();

const TOPIC_LOTES = process.env.TOPIC_LOTES || 'demo-pipeline-lotes';

// 6 provincias ficticias divididas en 4 lotes.
// Cada lote será procesado por una instancia del orquestador en paralelo.
const LOTES = [
  ['07', '08'], // lote 1: 6 municipios
  ['09', '10'], // lote 2: 6 municipios
  ['11'],       // lote 3: 3 municipios
  ['12'],       // lote 4: 3 municipios
];

exports.coordinar = async (event, context) => {
  console.log(`[coordinadora] Inicio. eventId=${context.eventId}`);

  // En producción este valor viene de la API electoral.
  // Para el demo está fijo en 1.
  const numEnv = 1;

  const topic = pubsub.topic(TOPIC_LOTES);

  const ids = await Promise.all(
    LOTES.map((codProv) =>
      topic.publishMessage({
        data: Buffer.from(JSON.stringify({ codProv, numEnv, modo: 'escrutinio' })),
      })
    )
  );

  console.log(`[coordinadora] Publicados ${ids.length} lotes en "${TOPIC_LOTES}". IDs: ${ids.join(', ')}`);
};
