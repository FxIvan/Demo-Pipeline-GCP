'use strict';
// Datos ficticios que simulan el resultado de parsear los CSVs de la API electoral.
// En producción estos datos vienen de parsers/total.js y parsers/municipio.js.

const PARTIDOS = [
  { codigoCandidatura: '0001', siglas: 'PPT', nombre: 'Partido Popular de las Tierras', color: '#FC0000' },
  { codigoCandidatura: '0002', siglas: 'SOC', nombre: 'Socialistas de las Tierras Medias', color: '#00437E' },
  { codigoCandidatura: '0004', siglas: 'LIB', nombre: 'Libres y Progresistas', color: '#540088' },
  { codigoCandidatura: '0006', siglas: 'VRD', nombre: 'Coalición Verde Regional', color: '#61E06B' },
];

function resultado(codigoCandidatura, votos, porcentaje, escanos) {
  const partido = PARTIDOS.find((p) => p.codigoCandidatura === codigoCandidatura);
  return { ...partido, votos, porcentaje, escanos };
}

function municipio(codProvincia, codMunicipio, nombre, mesas, censo, participacion, resultados) {
  const votantes = Math.round(censo * participacion / 100);
  return {
    codProvincia,
    codMunicipio,
    nombre,
    numMesas: mesas,
    mesasConstituidas: mesas,
    censoCTotal: censo,
    participacion: { porcentaje: participacion, votantes },
    resultados,
    ultimaActualizacion: '2026-02-15T20:31:00Z',
  };
}

function total(codProvincia, nombre, numMun, mesas, censo, pctParticipacion, resultados) {
  return {
    codProvincia,
    nombre,
    numMunicipios: numMun,
    numMesas: mesas,
    mesasConstituidas: mesas,
    mesasSuspendidas: 0,
    censoCTotal: censo,
    participacion: {
      pctTotalVotantes: Math.round(pctParticipacion * 100),
      porcentaje: pctParticipacion,
      votantes: Math.round(censo * pctParticipacion / 100),
    },
    resultados,
    ultimaActualizacion: '2026-02-15T20:35:00Z',
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Datos por provincia: total + array de municipios
// ─────────────────────────────────────────────────────────────────────────────

const DATOS_PROVINCIAS = {

  // ── Provincia 07: Provincia de las Cimas ───────────────────────────────────
  '07': {
    total: total('07', 'Provincia de las Cimas', 3, 42, 18400, 71.03, [
      resultado('0001', 7208, 41.2, 8),
      resultado('0002', 5796, 33.1, 6),
      resultado('0004', 2890, 16.5, 3),
      resultado('0006', 1610,  9.2, 1),
    ]),
    municipios: [
      municipio('07', '001', 'Villanueva del Río',    8, 4210, 72.14, [
        resultado('0001', 1342, 44.94, 5),
        resultado('0002',  954, 31.94, 3),
        resultado('0004',  412, 13.79, 1),
        resultado('0006',  279,  9.34, 0),
      ]),
      municipio('07', '002', 'Puerto Helado',        15, 7840, 69.80, [
        resultado('0001', 2710, 39.50, 7),
        resultado('0002', 2190, 31.90, 5),
        resultado('0004', 1340, 19.53, 3),
        resultado('0006',  622,  9.07, 0),
      ]),
      municipio('07', '003', 'Torrecampo del Monte',  4, 1820, 81.05, [
        resultado('0001',  812, 55.00, 5),
        resultado('0002',  422, 28.60, 2),
        resultado('0004',  143,  9.69, 0),
        resultado('0006',  100,  6.78, 0),
      ]),
    ],
  },

  // ── Provincia 08: Valle del Encinar ────────────────────────────────────────
  '08': {
    total: total('08', 'Valle del Encinar', 3, 38, 16200, 68.40, [
      resultado('0001', 5560, 40.10, 7),
      resultado('0002', 4490, 32.40, 5),
      resultado('0004', 2780, 20.05, 3),
      resultado('0006', 1040,  7.50, 1),
    ]),
    municipios: [
      municipio('08', '001', 'San Pelayo de Arriba', 12, 6900, 67.10, [
        resultado('0001', 2280, 39.20, 6),
        resultado('0002', 1830, 31.46, 5),
        resultado('0004', 1210, 20.80, 3),
        resultado('0006',  495,  8.51, 0),
      ]),
      municipio('08', '002', 'Las Campanas',          9, 4800, 70.21, [
        resultado('0001', 1940, 42.10, 5),
        resultado('0002', 1410, 30.59, 4),
        resultado('0004',  870, 18.87, 2),
        resultado('0006',  390,  8.46, 0),
      ]),
      municipio('08', '003', 'Ribaverde',             5, 2400, 66.38, [
        resultado('0001',  890, 37.50, 4),
        resultado('0002',  780, 32.88, 3),
        resultado('0004',  490, 20.65, 2),
        resultado('0006',  213,  8.98, 0),
      ]),
    ],
  },

  // ── Provincia 09: Sierra Plateada ──────────────────────────────────────────
  '09': {
    total: total('09', 'Sierra Plateada', 3, 29, 12100, 74.50, [
      resultado('0001', 4300, 38.20, 6),
      resultado('0002', 3890, 34.55, 5),
      resultado('0004', 2130, 18.92, 3),
      resultado('0006',  930,  8.26, 1),
    ]),
    municipios: [
      municipio('09', '001', 'Fuente Clara',         10, 5200, 75.00, [
        resultado('0001', 1760, 36.92, 5),
        resultado('0002', 1610, 33.78, 4),
        resultado('0004',  940, 19.72, 2),
        resultado('0006',  455,  9.55, 0),
      ]),
      municipio('09', '002', 'Villafría del Monte',   7, 3400, 72.35, [
        resultado('0001', 1210, 38.77, 5),
        resultado('0002', 1080, 34.60, 4),
        resultado('0004',  560, 17.95, 2),
        resultado('0006',  270,  8.65, 0),
      ]),
      municipio('09', '003', 'Castrotorres',          4, 1900, 78.42, [
        resultado('0001',  780, 41.70, 4),
        resultado('0002',  620, 33.16, 3),
        resultado('0004',  330, 17.65, 2),
        resultado('0006',  140,  7.49, 0),
      ]),
    ],
  },

  // ── Provincia 10: Llanura de los Vientos ───────────────────────────────────
  '10': {
    total: total('10', 'Llanura de los Vientos', 3, 25, 10500, 66.71, [
      resultado('0001', 3680, 42.10, 6),
      resultado('0002', 2790, 31.93, 5),
      resultado('0004', 1510, 17.28, 2),
      resultado('0006',  760,  8.70, 0),
    ]),
    municipios: [
      municipio('10', '001', 'El Pinar Mayor',        9, 4200, 68.52, [
        resultado('0001', 1540, 41.60, 5),
        resultado('0002', 1140, 30.81, 4),
        resultado('0004',  650, 17.57, 2),
        resultado('0006',  370, 10.00, 0),
      ]),
      municipio('10', '002', 'Ventas del Camino',     8, 3900, 65.13, [
        resultado('0001', 1380, 41.87, 5),
        resultado('0002', 1010, 30.64, 4),
        resultado('0004',  590, 17.90, 2),
        resultado('0006',  320,  9.71, 0),
      ]),
      municipio('10', '003', 'Molino del Rey',        4, 1700, 64.71, [
        resultado('0001',  620, 43.85, 4),
        resultado('0002',  464, 32.82, 3),
        resultado('0004',  198, 14.01, 1),
        resultado('0006',  131,  9.27, 0),
      ]),
    ],
  },

  // ── Provincia 11: Ribera Alta ───────────────────────────────────────────────
  '11': {
    total: total('11', 'Ribera Alta', 3, 20, 8600, 73.26, [
      resultado('0001', 2890, 37.80, 5),
      resultado('0002', 2530, 33.09, 5),
      resultado('0004', 1520, 19.89, 3),
      resultado('0006',  680,  8.90, 0),
    ]),
    municipios: [
      municipio('11', '001', 'Santa Brígida',         7, 3500, 73.43, [
        resultado('0001', 1200, 38.29, 5),
        resultado('0002', 1020, 32.54, 4),
        resultado('0004',  620, 19.78, 2),
        resultado('0006',  285,  9.09, 0),
      ]),
      municipio('11', '002', 'Los Arenales',          6, 2800, 72.50, [
        resultado('0001',  950, 36.89, 5),
        resultado('0002',  875, 33.98, 4),
        resultado('0004',  510, 19.81, 2),
        resultado('0006',  237,  9.20, 0),
      ]),
      municipio('11', '003', 'Valdepeñas del Norte',  4, 1900, 74.74, [
        resultado('0001',  680, 38.07, 4),
        resultado('0002',  590, 33.05, 3),
        resultado('0004',  345, 19.32, 2),
        resultado('0006',  151,  8.46, 0),
      ]),
    ],
  },

  // ── Provincia 12: Costas del Interior ──────────────────────────────────────
  '12': {
    total: total('12', 'Costas del Interior', 3, 18, 7800, 69.23, [
      resultado('0001', 2480, 39.40, 5),
      resultado('0002', 2020, 32.10, 5),
      resultado('0004', 1410, 22.42, 3),
      resultado('0006',  380,  6.04, 0),
    ]),
    municipios: [
      municipio('12', '001', 'Cerro Blanco',          6, 3100, 70.00, [
        resultado('0001', 1000, 39.22, 5),
        resultado('0002',  820, 32.16, 4),
        resultado('0004',  590, 23.14, 2),
        resultado('0006',  144,  5.65, 0),
      ]),
      municipio('12', '002', 'La Encarnación',        5, 2600, 67.69, [
        resultado('0001',  900, 38.46, 5),
        resultado('0002',  720, 30.77, 4),
        resultado('0004',  580, 24.79, 3),
        resultado('0006',  140,  5.98, 0),
      ]),
      municipio('12', '003', 'Peñahermosa',           3, 1400, 71.43, [
        resultado('0001',  530, 39.85, 4),
        resultado('0002',  434, 32.63, 3),
        resultado('0004',  266, 19.99, 2),
        resultado('0006',  100,  7.52, 0),
      ]),
    ],
  },

};

module.exports = { DATOS_PROVINCIAS };
