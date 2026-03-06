'use strict';
// ─────────────────────────────────────────────────────────────────────────────
// DEMO — Orquestador de lote
// Recibe un lote de provincias y hace el fan-out de municipios.
// En lugar de llamar a la API externa usa los datos de mock-data.js.
//
// Trigger : Pub/Sub topic $TOPIC_LOTES      (demo-pipeline-lotes)
// Emite a : Pub/Sub topic $TOPIC_MUNICIPIO  (demo-pipeline-municipio)
// GCS     : total/{codProv}.json
// ─────────────────────────────────────────────────────────────────────────────

const { PubSub }  = require('@google-cloud/pubsub');
const { Storage } = require('@google-cloud/storage');
const { DATOS_PROVINCIAS } = require('./mock-data');

const pubsub  = new PubSub();
const storage = new Storage();

const BUCKET           = process.env.BUCKET          || 'demo-pipeline-datos';
const TOPIC_MUNICIPIO  = process.env.TOPIC_MUNICIPIO || 'demo-pipeline-municipio';

async function guardarEnGCS(ruta, objeto) {
  await storage.bucket(BUCKET).file(ruta).save(JSON.stringify(objeto, null, 2), {
    contentType: 'application/json',
    resumable:   false,
    metadata:    { cacheControl: 'no-cache' },
  });
  console.log(`[orquestador] GCS ← gs://${BUCKET}/${ruta}`);
}

async function publicarMunicipios(municipios) {
  const topic = pubsub.topic(TOPIC_MUNICIPIO, {
    batching: { maxMessages: 2500, maxMilliseconds: 200 },
  });
  await Promise.all(
    municipios.map((mun) =>
      topic.publishMessage({ data: Buffer.from(JSON.stringify(mun)) })
    )
  );
}

exports.procesarLote = async (event) => {
  const { codProv, numEnv, modo } = JSON.parse(
    Buffer.from(event.data, 'base64').toString()
  );
  console.log(`[orquestador] Lote recibido: provincias=${codProv.join(',')}, numEnv=${numEnv}, modo=${modo}`);

  for (const prov of codProv) {
    const datos = DATOS_PROVINCIAS[prov];
    if (!datos) {
      console.warn(`[orquestador] Provincia ${prov} no existe en mock-data, saltando.`);
      continue;
    }

    // 1. Guardar resumen de totales de la provincia en GCS
    await guardarEnGCS(`total/${prov}.json`, datos.total);

    // 2. Fan-out: publicar 1 mensaje por municipio al topic worker
    await publicarMunicipios(datos.municipios);
    console.log(`[orquestador] ${datos.municipios.length} municipios publicados para provincia ${prov}.`);
  }
};
