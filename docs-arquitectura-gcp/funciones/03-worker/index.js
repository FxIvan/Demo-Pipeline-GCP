'use strict';
// ─────────────────────────────────────────────────────────────────────────────
// DEMO — Worker de municipio
// Recibe UN municipio por mensaje Pub/Sub y lo persiste en GCS.
// Idéntico en lógica al worker de producción — sin cambios necesarios
// porque no depende de ninguna API externa.
//
// Trigger : Pub/Sub topic $TOPIC_MUNICIPIO  (demo-pipeline-municipio)
// GCS     : municipios/{codProvincia}/{codMunicipio}.json
// ─────────────────────────────────────────────────────────────────────────────

const { Storage } = require('@google-cloud/storage');

const storage = new Storage();
const BUCKET  = process.env.BUCKET || 'demo-pipeline-datos';

function construirRuta(municipio) {
  const prov = String(municipio.codProvincia).padStart(2, '0');
  const mun  = String(municipio.codMunicipio).padStart(3, '0');
  return `municipios/${prov}/${mun}.json`;
}

exports.procesarMunicipio = async (event) => {
  // ── Deserializar ──────────────────────────────────────────────────────────
  let municipio;
  try {
    municipio = JSON.parse(Buffer.from(event.data, 'base64').toString());
  } catch (err) {
    // JSON corrupto: retornar sin error → Pub/Sub hace ACK y lo descarta.
    console.error('[worker] Mensaje inválido, descartando:', err.message);
    return;
  }

  if (!municipio.codProvincia || !municipio.codMunicipio) {
    console.error('[worker] Municipio sin código de provincia o municipio, descartando.');
    return;
  }

  // ── Persistir en GCS ──────────────────────────────────────────────────────
  const ruta = construirRuta(municipio);
  await storage.bucket(BUCKET).file(ruta).save(JSON.stringify(municipio, null, 2), {
    contentType: 'application/json',
    resumable:   false,
    metadata:    { cacheControl: 'no-cache' },
  });

  console.log(`[worker] Guardado: gs://${BUCKET}/${ruta}`);
};
