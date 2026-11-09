# 001 · Tareas

Spec: [spec.md](spec.md) · Plan: [plan.md](plan.md)

Cada tarea va en su rama, con los tests primero y un commit al terminar.

- [x] **T1. Script de captura.** Base del repo (`.gitignore`, `docs/credits.md` con Renfe) y `tools/capture/` con sus tests. Prueba manual de 5 min con parada y relanzamiento, y lanzamiento de la captura real.
  RF: 1–11 · RNF: 3, 5, 6, 10
  Hecho cuando: tests en verde; la prueba manual muestra descargas correctas, "sin cambios", resumen, parada limpia con Ctrl+C y continuación sin sobrescribir; la captura real está en marcha.

- [ ] **T2. Muestras y GTFS estático.** Entorno de Python (`.venv`, `requirements.txt`), descarga del GTFS estático a `data/gtfs/`, comprobación de que C-1 a C-10 tienen trazado, y 3–4 instantáneas reales de muestra en `test/fixtures/renfe/` (incluida una de madrugada).
  RF: 10 (filtro Madrid), 21 · RNF: 3, 10
  Hecho cuando: hay muestras con fecha en el nombre; está documentado qué líneas tienen trazado (y, si falta alguna, la decisión sobre OpenStreetMap).

- [x] **T3. Análisis: tamaño, frecuencia y huecos.** Funciones `load_log`, `capture_gaps`, `time_band`, `is_madrid`, `publication_intervals`, `feed_gaps`, `vehicle_staleness`, `vehicle_absences`, `odd_timestamps`, `with_in_service`, `madrid_dropouts` y `union_seconds`, con sus tests.
  RF: 12, 14, 16, 18–20 · RNF: 4, 5, 9
  Hecho cuando: tests en verde con muestras reales y todos los casos límite del plan.

- [x] **T4. Análisis: posiciones en la vía.** `distance_to_shapes` y su clasificación por causa, con tests.
  RF: 21–23 · RNF: 9
  Hecho cuando: tests en verde, incluidos un punto sobre la vía, uno a 49 m, uno a 51 m, uno sin línea y uno repetido.

- [x] **T4b. Frescura de coordenadas y vías de OSM.** `position_change_staleness` (tiempo entre cambios reales de coordenadas en marcha) y comparación de los trazados de Renfe con las vías de OpenStreetMap dentro de la M-30, con tests. Créditos de OSM.
  RF: 19, 39 · RNF: 9, 10
  Hecho cuando: tests en verde; hay una cifra de frescura real de coordenadas y una distribución de distancias Renfe–OSM por línea.

- [ ] **T5. Núcleo de la ingesta y medición de CPU.** `ingest/` en TypeScript: `buildSnapshot` con tests (pasará al navegador), lector de cabecera y `checkFeed` con tests, y el banco de medida de la ingesta sin decodificar sobre la captura.
  RF: 13, 24–26 · RNF: 9
  Hecho cuando: tests en verde; el banco da mediana, p95 y máximo en caliente y en frío sobre ≥ 500 ciclos, incluido el 1 % más grande, y el tamaño de lo que descarga un visitante.

- [x] **T6. Investigación y alta en la EMT.** Informe del researcher (endpoints, posiciones, límites, licencia); guía de alta para Carlos; `.env` local.
  RF: 27–29 · RNF: 2
  Hecho cuando: Carlos tiene credenciales funcionando y el informe está guardado en la carpeta de la spec.

- [x] **T7. Sondeo de la EMT.** `tools/emt/probe.py`: llamadas reales, respuestas guardadas sin datos personales y cálculo de peticiones por minuto para cubrir la red.
  RF: 27–31 · RNF: 2
  Hecho cuando: hay respuestas reales guardadas y una respuesta clara a si hay posiciones, cuántas peticiones harían falta y si caben en el límite gratuito.

- [x] **T8. Escena 3D y medidor.** `prototype/scene/`: mapa con edificios dentro de la M-30, 100 trenes de prueba, decodificación de feeds reales en un Web Worker, medidor con `fpsStats` probado; acceso desde el móvil por la Wi-Fi; créditos de OpenStreetMap.
  RF: 32–34 · RNF: 10
  Hecho cuando: tests del medidor en verde; la escena se abre en el Vivo Y28 y el medidor muestra resultados.

- [x] **T9. Medición en el móvil.** 3 sesiones en el Vivo Y28 con las condiciones de RF-35 y, si sale "no", una variante más ligera. Números en `docs/performance.md`.
  RF: 35, 36
  Hecho cuando: hay 3 sesiones anotadas con fecha y un veredicto.

- [ ] **T10. Notebook, conclusiones y cierre.** `notebooks/001-viability.ipynb` ejecutable de principio a fin; `docs/viability.md` con los siete veredictos, limitaciones y arquitectura definitiva; `docs/credits.md` completo; MEMORY.md actualizado.
  Requisito previo: la captura cubre las dos franjas punta de un laborable.
  RF: 15, 17, 22, 25, 31, 37, 38 · RNF: 4, 7
  Hecho cuando: el notebook se ejecuta entero con un comando; los siete veredictos tienen cifras; todos los tests en verde.
