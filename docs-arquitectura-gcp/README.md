# Pipeline de Datos en Tiempo Real con GCP
## Cómo procesar 2.300 registros en paralelo usando Pub/Sub, Cloud Functions y GCS

---

> **Nota:** Todos los datos, endpoints, proyectos y credenciales de este artículo son ficticios y se usan únicamente con fines didácticos.

---

## El Problema

Imagina que tienes una fuente de datos externa que, cada cierto tiempo, publica información actualizada sobre ~2.300 registros (en nuestro caso, municipios de una comunidad autónoma durante un proceso electoral). Tu objetivo es:

1. Detectar que hay datos nuevos disponibles.
2. Descargarlos desde una API externa.
3. Parsear y transformar esos datos.
4. Persistir cada registro de forma individual en un bucket de Cloud Storage.
5. Hacerlo **lo más rápido posible** — estamos en un contexto donde el tiempo importa.

La solución naive sería un único proceso que haga todo de forma secuencial: descarga provincia a provincia, parsea y sube municipio a municipio. Con ~2.300 municipios y suponiendo que cada escritura en GCS tarda ~200ms, estaríamos hablando de **~460 segundos solo en escrituras**. Eso es impensable.

La solución: **paralelismo masivo** usando Pub/Sub como sistema de mensajería y Cloud Functions para escalar horizontalmente de forma automática.

---

## Los Componentes de GCP

Antes de entrar en la arquitectura, conviene entender bien cada pieza.

### Cloud Pub/Sub

Pub/Sub es el servicio de mensajería asíncrona de Google Cloud. Funciona con dos conceptos clave:

- **Topic**: canal de comunicación. Los productores publican mensajes en un topic.
- **Subscription**: suscripción a un topic. Los consumidores reciben mensajes a través de ella.

Cuando asocias una Cloud Function a una suscripción de Pub/Sub, cada mensaje que llega al topic **dispara automáticamente una invocación de la función**. Esto es lo que hace posible el paralelismo: si publicas 2.300 mensajes, puedes tener 2.300 invocaciones corriendo al mismo tiempo.

```
Productor                 Topic                  Consumidor
   │                        │                        │
   │── publishMessage() ──► │                        │
   │                        │── trigger (1 msg) ───► │ Cloud Function (instancia 1)
   │                        │── trigger (1 msg) ───► │ Cloud Function (instancia 2)
   │                        │── trigger (1 msg) ───► │ Cloud Function (instancia N)
```

**Garantías importantes de Pub/Sub:**
- **Entrega al menos una vez**: un mensaje puede entregarse más de una vez. Tu código debe ser idempotente (ejecutarlo dos veces debe producir el mismo resultado que ejecutarlo una vez).
- **Reintentos automáticos**: si tu función lanza un error (NACK), Pub/Sub reintentará el mensaje con backoff exponencial.
- **ACK**: cuando tu función retorna sin error, Pub/Sub considera el mensaje procesado y no lo reenvía.

### Cloud Functions

Cloud Functions es el servicio **FaaS** (Function as a Service) de Google Cloud. Escribes una función, la despliegas, y GCP se encarga de todo lo demás: servidores, escalado, parches del sistema operativo.

Existen dos generaciones:

| | Gen 1 | Gen 2 |
|---|---|---|
| **Timeout máximo** | 9 minutos | 60 minutos |
| **Memoria máxima** | 8 GB | 32 GB |
| **Concurrencia** | 1 petición por instancia | Hasta 1.000 por instancia |
| **Basado en** | Cloud Functions runtime | Cloud Run |
| **Cold start** | Más frecuente | Menos frecuente |

Para workloads de corta duración donde quieres máximo paralelismo (como nuestro worker que hace una sola escritura en ~200ms), Gen 1 es perfectamente adecuada y más simple de operar.

### Cloud Run

Cloud Run es el servicio de **contenedores serverless** de Google Cloud. A diferencia de Cloud Functions, tú controlas el contenedor: puedes usar cualquier lenguaje, cualquier dependencia, cualquier runtime.

| | Cloud Functions | Cloud Run |
|---|---|---|
| **Unidad de despliegue** | Función (archivo de código) | Contenedor (imagen Docker) |
| **Control del entorno** | Limitado (runtime fijo) | Total (cualquier imagen) |
| **Arranque en frío** | Más rápido | Algo más lento (arrancar contenedor) |
| **Concurrencia** | 1 (Gen 1) / configurable (Gen 2) | Hasta 1.000 peticiones simultáneas |
| **Trigger HTTP** | Sí | Sí (es su modo principal) |
| **Trigger Pub/Sub** | Sí (nativo) | Sí (push subscription) |
| **Ideal para** | Tareas cortas, eventos, fan-out | Servicios HTTP, tareas largas, binarios custom |

**¿Cuándo usar Cloud Run?**

- Necesitas **ejecutar código que no cabe en Node/Python/Go estándar** (binarios nativos, FFmpeg, librerías C, etc.).
- Tu servicio es un **servidor HTTP** que atiende múltiples peticiones concurrentes.
- El proceso tarda **más de 9 minutos** (límite de Cloud Functions Gen 1).
- Quieres **reutilizar estado entre peticiones** de la misma instancia (caché en memoria, conexiones de base de datos).
- Necesitas **concurrencia alta** por instancia para reducir el número total de instancias activas.

**¿Cuándo usar Cloud Functions?**

- El código es **simple y autocontenido**: recibe un evento, hace algo, termina.
- El trigger es un **evento de GCP**: Pub/Sub, Firestore, GCS, HTTP.
- La ejecución dura **segundos, no minutos**.
- No necesitas control sobre el contenedor — prefieres **menos fricción operacional**.

> En nuestra arquitectura usamos **Cloud Functions Gen 1** porque cada invocación es corta, el trigger es Pub/Sub, y no necesitamos control del contenedor. Si en el futuro algún servicio necesitara más de 9 minutos de ejecución o un binario externo, migraríamos ese servicio específico a Cloud Run.

### Google Cloud Storage (GCS)

GCS es el almacenamiento de objetos de Google Cloud. Almacena archivos (objetos) organizados en buckets. No tiene estructura de directorios real, pero las rutas con `/` simulan carpetas. Es donde persistimos los JSONs resultantes.

```
gs://elecciones-datos/
├── total/
│   ├── 07.json          ← resumen de la provincia 07
│   └── 08.json
├── municipios/
│   ├── 07/
│   │   ├── 042.json     ← datos del municipio 042
│   │   └── 098.json
│   └── 08/
│       └── ...
└── auxiliar/
    └── candidatos.json  ← datos de partidos y candidatos
```

---

## ¿Qué es una Instancia?

Este es probablemente el concepto más importante para entender el escalado serverless.

Una **instancia** es un contenedor en ejecución que alojar el código de tu función. Cuando GCP recibe una petición o mensaje para tu función, busca una instancia disponible. Si no hay ninguna, crea una nueva (esto se llama **cold start**). Si ya hay una instancia ociosa, la reutiliza (**warm start**).

```
Primera invocación (cold start):
  Pub/Sub mensaje 1 ──► GCP crea instancia A ──► ejecuta código ──► ACK

Segunda invocación (warm start, la instancia A ya existe):
  Pub/Sub mensaje 2 ──► GCP reutiliza instancia A ──► ejecuta código ──► ACK

Múltiples invocaciones en paralelo:
  Pub/Sub mensaje 1 ──► instancia A (nueva)    ──► ejecuta código
  Pub/Sub mensaje 2 ──► instancia B (nueva)    ──► ejecuta código
  Pub/Sub mensaje 3 ──► instancia C (nueva)    ──► ejecuta código
  ...hasta el límite de concurrencia configurado
```

**¿Por qué importa esto para nuestro pipeline?**

Si publicamos 2.300 mensajes en el topic de workers, GCP puede crear hasta 2.300 instancias simultáneas. Cada una hace una sola escritura en GCS (~200ms). El tiempo total del pipeline es el de la instancia más lenta, no la suma de todas:

```
Sin paralelismo:  2.300 × 200ms = 460 segundos   ← inviable
Con paralelismo:  1 × 200ms     = ~200ms          ← (en el caso ideal)

En la práctica (cold starts, límites de concurrencia):
  2.300 workers → ~3–8 segundos totales
```

**Ciclo de vida de una instancia:**

1. **Arranque (cold start)**: GCP descarga la imagen, ejecuta el código a nivel de módulo (fuera del handler — inicialización de clientes SDK, conexiones, etc.). Puede tardar ~500ms–2s.
2. **Ejecución**: se llama al handler con el evento. Dura lo que tarde tu lógica.
3. **Reposo**: la instancia queda ociosa, disponible para reutilización durante un tiempo.
4. **Apagado**: GCP destruye la instancia si no recibe trabajo durante un tiempo.

> **Consejo de rendimiento**: inicializa los clientes SDK (PubSub, Storage, Firestore) **fuera del handler**, a nivel de módulo. Así, en las invocaciones warm, el cliente ya está listo y no hay overhead de inicialización.

```js
// ✅ CORRECTO: el cliente se inicializa una vez por instancia
const { Storage } = require('@google-cloud/storage');
const storage = new Storage(); // ← fuera del handler

exports.miHandler = async (event) => {
  // storage ya está listo — no hay cold start aquí
  await storage.bucket('mi-bucket').file('ruta.json').save('...');
};

// ❌ INCORRECTO: se crea un nuevo cliente en cada invocación
exports.miHandler = async (event) => {
  const storage = new Storage(); // ← overhead en cada llamada
  await storage.bucket('mi-bucket').file('ruta.json').save('...');
};
```

---

## El Patrón Fan-Out

El **fan-out** es el patrón central de esta arquitectura. Consiste en que un único proceso genera N mensajes, cada uno de los cuales dispara una unidad de trabajo independiente que corre en paralelo.

```
         1 mensaje
             │
             ▼
    ┌─────────────────┐
    │  Orquestador    │  parsea y genera N mensajes
    └────────┬────────┘
             │  N mensajes
    ┌────────┼────────────────────────────────┐
    ▼        ▼                                ▼
 Worker 1  Worker 2   . . .              Worker N
 (instancia A) (instancia B)         (instancia N)
    │         │                             │
    ▼         ▼                             ▼
  GCS       GCS                           GCS
```

**¿Qué problema resuelve el fan-out?**

El orquestador podría subir los N archivos directamente con `Promise.all`. Pero hay dos problemas:

1. **Timeout**: con 700 municipios en un lote, `Promise.all` de 700 escrituras GCS simultáneas puede saturar sockets y tardar más del timeout de la función (~9 min en Gen 1).
2. **Reintentos granulares**: si falla la escritura del municipio 342, sin workers habría que reintentar todo el lote. Con workers, Pub/Sub reintenta solo ese mensaje.

Con el patrón fan-out, el orquestador solo hace **publicaciones a Pub/Sub** (que sí soporta miles de mensajes simultáneos en un batch HTTP eficiente), y delega la escritura lenta a los workers.

---

## La Arquitectura Completa

Nuestro pipeline tiene **5 servicios** organizados en 2 flujos: sincronización de datos y generación del carrusel visual.

```
Cloud Scheduler (cada 5 min en jornada electoral)
        │
        ▼
[Pub/Sub: pipeline-sync-envio]
        │
        ▼
 ┌───────────────────────┐
 │  COORDINADORA         │  ← 1 instancia
 │  (servicio-1-envio)   │    obtiene numEnvio de la API
 │                       │    resetea contador en Firestore
 └───────────┬───────────┘    publica 4 mensajes (lotes)
             │  × 4 mensajes
             ▼
[Pub/Sub: pipeline-sync-lotes]
             │
             ▼
 ┌───────────────────────┐
 │  ORQUESTADOR DE LOTE  │  ← 4 instancias en paralelo
 │  (servicio-1-sync)    │    descarga CSV de la API
 │                       │    parsea totales y municipios
 └───────────┬───────────┘    guarda totales en GCS
             │  × ~2.300 mensajes (1 por municipio)
             ▼
[Pub/Sub: pipeline-sync-municipio]
             │
             ▼
 ┌───────────────────────┐
 │  WORKER DE MUNICIPIO  │  ← hasta ~2.300 instancias en paralelo
 │  (servicio-1-worker)  │    recibe 1 municipio
 │                       │    sube municipios/{prov}/{mun}.json a GCS
 └───────────────────────┘

             │  cuando los 4 lotes completan
             ▼
[Pub/Sub: pipeline-carrusel]
             │
             ▼
 ┌───────────────────────┐
 │  ORQUESTADOR CARRUSEL │  ← 1 instancia
 │  (servicio-3-carrusel)│    descarga candidatos y totales de GCS
 │                       │    construye mapa de candidatos líderes
 └───────────┬───────────┘    publica 9 mensajes (1 por provincia)
             │  × 9 mensajes
             ▼
[Pub/Sub: pipeline-carrusel-worker]
             │
             ▼
 ┌───────────────────────┐
 │  WORKER DE CARRUSEL   │  ← 9 instancias en paralelo
 │  (servicio-3-worker)  │    recibe 1 provincia
 │                       │    descarga sus municipios de GCS
 └───────────────────────┘    genera el JSON de carrusel y lo persiste
```

---

## Servicio a Servicio: Guía Detallada

### 1. Coordinadora — El punto de entrada

La coordinadora es la única pieza que sabe que "hay datos nuevos". Su trabajo es sencillo: dividir el trabajo en lotes manejables y arrancar el pipeline.

**¿Por qué dividir en lotes?**

Las 9 provincias tienen entre ~300 y ~1.100 municipios cada una. Si las procesamos todas en un solo mensaje, el orquestador recibiría ~2.300 municipios y tendría que hacer ~2.300 publicaciones desde una sola instancia. Los lotes permiten que 4 instancias del orquestador trabajen en paralelo, reduciendo el tiempo a ¼.

```
Sin lotes:   1 instancia × 2.300 municipios → secuencial
Con 4 lotes: 4 instancias × ~575 municipios → ×4 más rápido
```

Ver código de ejemplo: [ejemplos/01-coordinadora.js](ejemplos/01-coordinadora.js)

**Mensaje que publica** (ver [mocks/mensaje-pubsub-lote.json](mocks/mensaje-pubsub-lote.json)):
```json
{ "codProv": ["07", "08"], "numEnv": 42, "modo": "escrutinio" }
```

---

### 2. Orquestador de Lote — El procesador central

Cada instancia del orquestador recibe uno de los 4 lotes. Hace la descarga pesada: llama a la API externa para obtener el CSV de cada provincia, lo parsea y hace el fan-out masivo de municipios.

**Flujo por provincia:**

```
1. fetch CSV totales de la API (~2s)
2. parsear CSV → JSON                    (~100ms)
3. guardar total/{codProv}.json en GCS   (~200ms)
4. fetch CSV municipios de la API        (~2s)
5. parsear CSV → array de municipios     (~500ms)
6. publicar N mensajes en Pub/Sub        (~300ms para todo el batch)
                                         ─────────────────────────
                                         ~5s por provincia
```

**Nota importante sobre `Promise.all` aquí:** para las publicaciones a Pub/Sub usamos `Promise.all` de forma segura. La razón: publicar a Pub/Sub es una llamada HTTP a la API de Google que soporta batching nativo. No estamos abriendo N sockets simultáneos — el SDK agrupa todos los mensajes en pocas llamadas HTTP. Para las escrituras en GCS, en cambio, sí causan saturación de sockets si las hacemos todas en paralelo desde la misma instancia — por eso las delegamos a los workers.

Ver código de ejemplo: [ejemplos/02-sync-orquestador.js](ejemplos/02-sync-orquestador.js)

**¿Cómo sabe el orquestador cuándo terminaron todos los lotes?**

Usamos un **contador atómico en Firestore**. La coordinadora lo inicializa a 0 antes de publicar. Cada vez que un orquestador termina su lote, incrementa el contador. Cuando llega a 4 (= `TOTAL_LOTES`), el último orquestador publica el mensaje que arranca el carrusel.

```
Coordinadora:            Firestore: { completados: 0 }
Orquestador lote 1 OK:  Firestore: { completados: 1 }
Orquestador lote 2 OK:  Firestore: { completados: 2 }
Orquestador lote 3 OK:  Firestore: { completados: 3 }
Orquestador lote 4 OK:  Firestore: { completados: 4 } → publica en pipeline-carrusel
```

---

### 3. Worker de Municipio — La hoja del árbol

El worker es el servicio más simple del pipeline, y también el que más instancias ejecuta. Su contrato es claro: recibe **un** municipio, lo sube a GCS, termina.

**¿Por qué es un servicio separado y no se hace en el orquestador?**

Tres razones:

**Razón 1 — Timeout:**
```
Escenario: orquestador con lote de 700 municipios intentando subir todo él mismo

fetch CSV             ~2s
parsear               ~500ms
guardar total.json    ~200ms
subir 700 JSONs con Promise.all:
  → satura sockets de la VM (límite ~100 conexiones simultáneas)
  → necesita hacer múltiples tandas
  → 700 × 200ms / 100 en paralelo = ~1.4s... pero en la práctica
    con errores, reintentos y latencias: puede superar 9 min de timeout
```

```
Solución con workers:
  orquestador: publica 700 mensajes en Pub/Sub   → ~300ms
  700 workers: cada uno sube 1 archivo            → ~200ms cada uno, en paralelo
  Tiempo total del orquestador: <<9 min ✓
```

**Razón 2 — Reintentos granulares:**
Si un municipio falla (timeout de GCS, error de red), Pub/Sub reintenta solo ese mensaje — no el lote entero de 700. La tolerancia a fallos es mucho mejor.

**Razón 3 — Escalado independiente:**
Podemos configurar límites de concurrencia separados para el orquestador (4 instancias máx.) y el worker (2.500 instancias máx.) sin que se afecten mutuamente.

Ver código de ejemplo: [ejemplos/03-worker-municipio.js](ejemplos/03-worker-municipio.js)

**JSON resultante en GCS** (ver [mocks/municipio.json](mocks/municipio.json)):
```json
{
  "codProvincia": "07",
  "codMunicipio": "042",
  "nombre": "Villanueva del Río",
  "participacion": { "porcentaje": 72.14, "votantes": 3053 },
  "resultados": [
    { "siglas": "PPT", "votos": 1342, "porcentaje": 44.94, "concejales": 5 },
    ...
  ]
}
```

---

### 4. Orquestador de Carrusel — El transformador

Una vez que los ~2.300 municipios están en GCS, el carrusel los lee y genera una vista enriquecida por provincia: combina datos electorales, información de candidatos (fotos, nombres, colores de partido) y calcula quién lidera en cada municipio.

Este servicio aplica el mismo patrón fan-out que el Orquestador de Lote, pero a escala de provincias: publica 9 mensajes (uno por provincia) para que 9 workers los procesen en paralelo.

**¿Por qué no procesar las 9 provincias directamente?**
Cada provincia tiene entre ~300 y ~1.100 municipios. Leer todos sus archivos de GCS de forma secuencial dentro de una función tomaría ~10–15s por provincia × 9 provincias = ~90–135s. Con 9 workers en paralelo: ~10–15s totales.

---

### 5. Worker de Carrusel — El renderizador final

Recibe los datos de una provincia, descarga los JSONs de sus municipios desde GCS, y genera el objeto final del carrusel que consumirá el frontend.

**JSON resultante** (ver [mocks/carrusel-provincia.json](mocks/carrusel-provincia.json)):
```json
{
  "codProvincia": "07",
  "nombreProvincia": "Provincia de las Cimas",
  "participacionTotal": 0.7291,
  "ganador": { "siglas": "PPT", "color": "#FC0000", "escanos": 28 },
  "municipios": [
    { "codMunicipio": "042", "nombre": "Villanueva del Río", "ganador": { "siglas": "PPT" } },
    ...
  ]
}
```

---

## Tiempos del Pipeline Completo

```
Coordinadora:       ~500ms   (1 instancia)
Orquestador lote:   ~15s     (4 instancias en paralelo → tiempo de la más lenta)
Workers municipio:  ~3–8s    (~2.300 instancias, limitadas por cold starts y quotas)
Orquestador carrusel: ~2s    (1 instancia)
Workers carrusel:   ~10–15s  (9 instancias en paralelo)
                    ───────
Total estimado:     ~30–40s  (de inicio a fin)

Sin paralelismo:    ~460s + ~90s = ~550s
Mejora:             ×14 más rápido
```

---

## Consideraciones de Producción

### Idempotencia

Como Pub/Sub garantiza entrega **al menos una vez** (not exactly-once), tu código debe ser idempotente. En nuestro caso, si el worker recibe dos veces el mismo municipio, simplemente sobreescribe el mismo archivo en GCS — sin efectos secundarios.

### Dead Letter Topics

Para mensajes que fallan repetidamente (JSON corrupto, provincia que no existe), configura un **dead letter topic** en la suscripción de Pub/Sub. Así, después de N reintentos fallidos, el mensaje se redirige a una cola de "mensajes muertos" donde puedes inspeccionarlos sin bloquear el pipeline.

```
Suscripción normal:
  mensaje malformado → NACK → reintento 1 → NACK → reintento 2 → ... → dead letter topic
```

### Límites de Concurrencia

GCP tiene límites por proyecto en el número de instancias simultáneas. En cuentas nuevas, el límite puede ser de 100–500 instancias. Para 2.300 workers, asegúrate de haber solicitado aumento de cuota o de diseñar el sistema para funcionar correctamente con el límite existente (el proceso simplemente tardará más, pero terminará).

### Variables de Entorno y Secretos

Nunca pongas credenciales en el código. Usa:
- **Variables de entorno** para configuración no sensible (nombre del bucket, IDs de proyecto).
- **Secret Manager** de GCP para credenciales sensibles (API keys, contraseñas).

```bash
# Al desplegar la función
gcloud functions deploy mi-funcion \
  --set-env-vars BUCKET=elecciones-datos \
  --set-secrets API_PASSWORD=projects/123/secrets/api-password/versions/latest
```

---

## Ejecutar en GCP

Si quieres desplegar el pipeline en tu propio proyecto de GCP y ver los JSONs generados en Cloud Storage, la carpeta `funciones/` contiene versiones completamente desplegables que usan datos mock (sin llamadas a ninguna API externa).

### Prerrequisitos

- `gcloud` CLI instalado y autenticado (`gcloud auth login`)
- Un proyecto GCP activo con facturación habilitada
- Permisos: Cloud Functions Developer, Pub/Sub Editor, Storage Admin

### Despliegue en un comando

```bash
# 1. Edita el PROJECT en deploy.sh
nano docs-arquitectura-gcp/deploy.sh   # cambia TU_PROYECTO_GCP

# 2. Ejecuta
bash docs-arquitectura-gcp/deploy.sh
```

El script hace todo automáticamente:
1. Activa las APIs necesarias (Cloud Functions, Pub/Sub, Storage, Cloud Build)
2. Crea los 3 topics de Pub/Sub
3. Crea el bucket GCS con lectura pública
4. Despliega las 3 Cloud Functions
5. Lanza el pipeline publicando el mensaje inicial

### Qué aparece en GCS (~30–60s después)

```
gs://demo-pipeline-datos-{TU_PROYECTO}/
├── total/
│   ├── 07.json    ← Provincia de las Cimas
│   ├── 08.json    ← Valle del Encinar
│   ├── 09.json    ← Sierra Plateada
│   ├── 10.json    ← Llanura de los Vientos
│   ├── 11.json    ← Ribera Alta
│   └── 12.json    ← Costas del Interior
└── municipios/
    ├── 07/ → 001.json  002.json  003.json
    ├── 08/ → 001.json  002.json  003.json
    ├── 09/ → 001.json  002.json  003.json
    ├── 10/ → 001.json  002.json  003.json
    ├── 11/ → 001.json  002.json  003.json
    └── 12/ → 001.json  002.json  003.json
```

**Total: 24 archivos JSON** (6 totales de provincia + 18 municipios individuales).

### Lanzar el pipeline de nuevo

Una vez desplegado, puedes relanzarlo en cualquier momento sin volver a desplegar:

```bash
gcloud pubsub topics publish demo-pipeline-envio \
  --message='{"trigger":"demo"}' \
  --project=TU_PROYECTO_GCP
```

---

## Estructura de Archivos de Este Repositorio

```
docs-arquitectura-gcp/
├── README.md                           ← este artículo
├── deploy.sh                           ← despliega todo en GCP con un comando
├── mocks/
│   ├── municipio.json                  ← estructura de un municipio individual
│   ├── total-provincia.json            ← resumen de una provincia
│   ├── candidatos.json                 ← datos de partidos y candidatos
│   ├── carrusel-provincia.json         ← output del carrusel (listo para frontend)
│   ├── mensaje-pubsub-lote.json        ← mensaje que publica la Coordinadora
│   └── mensaje-pubsub-municipio.json   ← mensaje que publica el Orquestador
├── ejemplos/
│   ├── 01-coordinadora.js              ← código anotado del paso 1
│   ├── 02-sync-orquestador.js          ← código anotado del paso 2
│   └── 03-worker-municipio.js          ← código anotado del paso 3
└── funciones/                          ← Cloud Functions desplegables en GCP
    ├── 01-coordinadora/
    │   ├── index.js                    ← entry point: coordinar
    │   └── package.json
    ├── 02-orquestador/
    │   ├── index.js                    ← entry point: procesarLote
    │   ├── mock-data.js                ← datos ficticios (sustituye a la API)
    │   └── package.json
    └── 03-worker/
        ├── index.js                    ← entry point: procesarMunicipio
        └── package.json
```

---

## Resumen

| Patrón | Qué resuelve |
|---|---|
| **Fan-out con Pub/Sub** | Paralelismo masivo sin gestionar hilos ni procesos |
| **Workers separados** | Evita timeouts en el orquestador; reintentos granulares |
| **Contador en Firestore** | Coordinación entre instancias independientes sin un servidor central |
| **Inicialización fuera del handler** | Reduce el impacto del cold start reutilizando clientes SDK |
| **Idempotencia** | Tolerancia a la entrega duplicada de mensajes de Pub/Sub |

La clave de esta arquitectura no es ningún servicio en particular, sino la composición de piezas simples: **un servicio que sabe partir el trabajo**, **un sistema de mensajería que lo distribuye**, y **funciones que hacen exactamente una cosa**. El resultado es un pipeline que escala de forma natural con el volumen de datos y que falla de forma localizada, sin afectar al resto del proceso.
