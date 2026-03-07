#!/usr/bin/env bash
# =============================================================================
# deploy.sh — Demo Pipeline GCP
# Monta toda la infraestructura y despliega las 3 Cloud Functions desde cero.
#
# Antes de ejecutar:
#   1. Edita PROJECT más abajo con tu ID de proyecto GCP.
#   2. Asegúrate de tener gcloud autenticado:  gcloud auth login
#   3. Activa las APIs necesarias (el script lo hace automáticamente).
#   4. Ejecuta:  bash deploy.sh
#
# Qué crea:
#   - 1 bucket GCS:               gs://demo-pipeline-datos-${PROJECT}
#   - 3 topics Pub/Sub:           demo-pipeline-envio / lotes / municipio
#   - 3 Cloud Functions Gen1:     coordinadora / orquestador / worker
#
# Al final lanza el pipeline publicando un mensaje en el topic de entrada.
# Resultado esperado en GCS:
#   total/{07..12}.json          (6 archivos — uno por provincia)
#   municipios/{prov}/{mun}.json (18 archivos — 3 por provincia)
# =============================================================================

set -euo pipefail

# ─────────────────────────────────────────────────────────────────────────────
# ▼▼▼  EDITA ESTA LÍNEA  ▼▼▼
PROJECT="proyecto-laboratorio-467421"
# ▲▲▲  EDITA ESTA LÍNEA  ▲▲▲
# ─────────────────────────────────────────────────────────────────────────────

if [[ "${PROJECT}" == "TU_PROYECTO_GCP" ]]; then
  echo "❌  ERROR: Debes editar la variable PROJECT en deploy.sh antes de ejecutar."
  exit 1
fi

REGION="us-central1"
BUCKET="demo-pipeline-datos-${PROJECT}"

# Nombres de los topics
TOPIC_ENVIO="demo-pipeline-envio"
TOPIC_LOTES="demo-pipeline-lotes"
TOPIC_MUNICIPIO="demo-pipeline-municipio"

# Nombres de las funciones
FUNC_COORD="demo-pipeline-coordinadora"
FUNC_ORCH="demo-pipeline-orquestador"
FUNC_WORKER="demo-pipeline-worker"

# Directorio donde vive este script
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo ""
echo "════════════════════════════════════════════════════════════════"
echo "  Demo Pipeline — Deploy"
echo "  Proyecto : ${PROJECT}"
echo "  Región   : ${REGION}"
echo "  Bucket   : gs://${BUCKET}"
echo "════════════════════════════════════════════════════════════════"
echo ""

# ── 0. Configurar proyecto ────────────────────────────────────────────────────
echo "▶ [0/6] Configurando proyecto ${PROJECT}..."
gcloud config set project "${PROJECT}"

# ── 1. Activar APIs necesarias ────────────────────────────────────────────────
echo ""
echo "▶ [1/6] Activando APIs de GCP (puede tardar ~1 min la primera vez)..."
gcloud services enable \
  cloudfunctions.googleapis.com \
  pubsub.googleapis.com \
  storage.googleapis.com \
  cloudbuild.googleapis.com \
  --project="${PROJECT}"
echo "  ✓ APIs activas."

# ── 2. Crear topics Pub/Sub ───────────────────────────────────────────────────
echo ""
echo "▶ [2/6] Creando topics Pub/Sub..."

for TOPIC in "${TOPIC_ENVIO}" "${TOPIC_LOTES}" "${TOPIC_MUNICIPIO}"; do
  if gcloud pubsub topics describe "${TOPIC}" --project="${PROJECT}" &>/dev/null; then
    echo "  · '${TOPIC}' ya existe, omitiendo."
  else
    gcloud pubsub topics create "${TOPIC}" --project="${PROJECT}"
    echo "  · '${TOPIC}' creado."
  fi
done

# ── 3. Crear bucket GCS ───────────────────────────────────────────────────────
echo ""
echo "▶ [3/6] Creando bucket gs://${BUCKET}..."

if gsutil ls -b "gs://${BUCKET}" &>/dev/null; then
  echo "  · Bucket ya existe, omitiendo."
else
  gsutil mb -p "${PROJECT}" -l "${REGION}" "gs://${BUCKET}"
  # Acceso público de lectura para explorar los JSONs en el navegador
  gsutil iam ch allUsers:objectViewer "gs://${BUCKET}"
  echo "  · Bucket creado (lectura pública habilitada)."
fi

# ── helper: instalar dependencias y desplegar una función ────────────────────
deploy_function() {
  local nombre="$1"
  local dir="$2"
  local entry="$3"
  local trigger_topic="$4"
  local timeout="${5:-120s}"
  local memory="${6:-256MB}"
  local extra_env="${7:-}"

  echo ""
  echo "  Desplegando ${nombre}..."
  cd "${SCRIPT_DIR}/funciones/${dir}"
  npm install --omit=dev --prefer-offline

  local env_vars="BUCKET=${BUCKET},TOPIC_LOTES=${TOPIC_LOTES},TOPIC_MUNICIPIO=${TOPIC_MUNICIPIO}"
  if [[ -n "${extra_env}" ]]; then
    env_vars="${env_vars},${extra_env}"
  fi

  gcloud functions deploy "${nombre}" \
    --no-gen2 \
    --runtime=nodejs22 \
    --region="${REGION}" \
    --timeout="${timeout}" \
    --memory="${memory}" \
    --project="${PROJECT}" \
    --source=. \
    --entry-point="${entry}" \
    --trigger-topic="${trigger_topic}" \
    --set-env-vars="${env_vars}"

  echo "  ✓ ${nombre} desplegada."
  cd "${SCRIPT_DIR}"
}

# ── 4. Deploy de las 3 funciones ─────────────────────────────────────────────
echo ""
echo "▶ [4/6] Desplegando Cloud Functions..."

deploy_function "${FUNC_COORD}"  "01-coordinadora" "coordinar"        "${TOPIC_ENVIO}"    "120s" "256MB"
deploy_function "${FUNC_ORCH}"   "02-orquestador"  "procesarLote"     "${TOPIC_LOTES}"    "120s" "512MB"
deploy_function "${FUNC_WORKER}" "03-worker"       "procesarMunicipio" "${TOPIC_MUNICIPIO}" "60s" "256MB"

echo ""
echo "▶ [5/6] Todas las funciones desplegadas correctamente."

# ── 5. Lanzar el pipeline ─────────────────────────────────────────────────────
echo ""
echo "▶ [6/6] Lanzando el pipeline..."
echo "  Publicando mensaje en '${TOPIC_ENVIO}'..."

gcloud pubsub topics publish "${TOPIC_ENVIO}" \
  --message='{"trigger":"demo"}' \
  --project="${PROJECT}"

echo ""
echo "════════════════════════════════════════════════════════════════"
echo "  ✅  Pipeline lanzado."
echo ""
echo "  En ~30–60s deberías ver los JSONs en GCS:"
echo "  https://console.cloud.google.com/storage/browser/${BUCKET}"
echo ""
echo "  Archivos esperados:"
echo "    gs://${BUCKET}/total/{07..12}.json         (6 archivos)"
echo "    gs://${BUCKET}/municipios/{prov}/{mun}.json (18 archivos)"
echo ""
echo "  Logs de las funciones:"
echo "  https://console.cloud.google.com/functions/list?project=${PROJECT}"
echo "════════════════════════════════════════════════════════════════"
