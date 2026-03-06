'use strict';
// ─────────────────────────────────────────────────────────────────────────────
// EJEMPLO DE CÓDIGO — solo con fines didácticos.
// Todos los endpoints, proyectos y credenciales son ficticios.
// ─────────────────────────────────────────────────────────────────────────────
//
// WORKER (paso 3/4)
//
// Rol: la unidad de trabajo más pequeña del pipeline. Hace UNA sola cosa:
// recibe los datos de un municipio y los persiste en GCS.
//
// La clave del diseño: como cada mensaje dispara una instancia independiente,
// con ~2300 municipios podemos tener hasta ~2300 instancias corriendo
// en paralelo — cada una haciendo solo 1 escritura en GCS.
//
// Trigger : Pub/Sub topic "pipeline-sync-municipio"
// Emite a  : ❌ Nada — es el nodo hoja del pipeline.
// Instancias: hasta ~2300 en paralelo (1 por municipio)
// ─────────────────────────────────────────────────────────────────────────────

const { Storage } = require('@google-cloud/storage');

const storage = new Storage();
const BUCKET  = 'elecciones-datos';

// ── Ruta en GCS para cada municipio ─────────────────────────────────────────
// Resultado: municipios/{codProvincia}/{codMunicipio}.json
// Ejemplo: municipios/07/042.json
function construirRuta(municipio) {
  const prov = String(municipio.codProvincia).trim();
  const mun  = String(municipio.codMunicipio).trim();
  return `municipios/${prov}/${mun}.json`;
}

// ── Handler principal ────────────────────────────────────────────────────────
/**
 * Cloud Function Gen1 — entry point: procesarMunicipio
 *
 * El mensaje Pub/Sub contiene UN municipio parseado
 * (ver mocks/mensaje-pubsub-municipio.json).
 *
 * Contrato:
 *   - Retorna sin error  → Pub/Sub hace ACK (mensaje procesado OK).
 *   - Lanza un error     → Pub/Sub hace NACK y reintenta con backoff exponencial.
 *   - JSON inválido      → retorna sin error (ACK) para descartar el mensaje corrupto.
 */
exports.procesarMunicipio = async (event) => {
  // ── Deserializar ──────────────────────────────────────────────────────────
  let municipio;
  try {
    municipio = JSON.parse(Buffer.from(event.data, 'base64').toString());
  } catch (err) {
    // Datos malformados: nunca mejorarán reintentando → ACK para descartar.
    console.error('[worker] Mensaje inválido, descartando:', err.message);
    return;
  }

  // ── Validación mínima ─────────────────────────────────────────────────────
  if (!municipio.codProvincia || !municipio.codMunicipio) {
    console.error('[worker] Municipio sin códigos, descartando:', municipio);
    return;
  }

  // ── Persistir en GCS ──────────────────────────────────────────────────────
  const ruta = construirRuta(municipio);
  await storage.bucket(BUCKET).file(ruta).save(JSON.stringify(municipio), {
    contentType: 'application/json',
    resumable:   false,              // archivos < 5MB → sin overhead de sesión
    metadata:    { cacheControl: 'no-cache' },
  });

  // Archivo resultante en GCS: ver mocks/municipio.json
  console.log(`[worker] Guardado: gs://${BUCKET}/${ruta}`);
};
