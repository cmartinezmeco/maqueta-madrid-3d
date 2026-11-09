# 001 · Plan técnico

Spec: [spec.md](spec.md) · Investigación: [research-renfe.md](research-renfe.md)

## Visión general

Tres piezas independientes, en este orden de urgencia:

1. **Captura** (Python, solo biblioteca estándar). Tiene que estar lista primero para empezar a acumular datos.
2. **Análisis** del feed de Renfe: un notebook en Python que lee la captura, más una medición de CPU en Node con el mismo código que usaría la ingesta.
3. **EMT** (llamadas puntuales en Python) y **escena 3D** (TypeScript + Vite + MapLibre + deck.gl), que pueden avanzar mientras se captura.

```
tools/capture/          script de captura (Python)
analysis/               funciones puras de análisis (Python) + tests
notebooks/001-viability.ipynb
ingest/                 núcleo de la futura ingesta (TypeScript) + medición de CPU
prototype/scene/        escena 3D desechable (TypeScript)
tools/emt/              sondeo de la API de la EMT (Python)
data/                   captura y GTFS estático (fuera de git)
test/fixtures/renfe/    instantáneas reales de muestra, con fecha
```

## 1. Captura (`tools/capture/`)

Archivos:
- `capture.py`: bucle principal, señales, resumen periódico.
- `pbheader.py`: lector mínimo de protobuf que solo extrae `header.timestamp` (campo 1 → campo 2, varint). Unas 30 líneas, función pura.
- `store.py`: escritura atómica, rutas, hash de la última respuesta, espacio libre.

Funciones puras (con tests):
- `read_header_timestamp(data: bytes) -> int | None`
- `snapshot_path(root, feed, fetched_at_utc) -> Path` → `data/capture/YYYY-MM-DD/HH/<feed>-<YYYYMMDDTHHMMSSZ>.pb`
- `classify_result(status, body, error) -> str` (correcto, error_red, error_servidor, vacia, ilegible)
- `estimate_daily_bytes(sizes, interval_s) -> int`
- `should_stop_for_disk(free_bytes, threshold=2 GB) -> bool`

Comportamiento:
- Un ciclo cada 15 s descarga los tres `.pb` (posiciones, viajes, avisos) con un tiempo de espera de 10 s por petición. Se usa `.pb`, no `.json`, porque es lo que leerá la ingesta y es más pequeño.
- Cada respuesta se escribe en un archivo temporal y se renombra (`os.replace`), así nunca queda un archivo a medias (RF-7).
- El registro es `data/capture/log.jsonl`: una línea JSON por intento, con `flush` y `fsync`. Si un corte brusco deja la última línea incompleta, al relanzar se detecta y se ignora (RF-7, RF-8).
- La deduplicación compara el SHA-256 con el de la última respuesta de ese feed; al relanzar se recupera del registro (RF-5, RF-8).
- Los huecos de captura no se detectan en el script: se calculan en el análisis a partir de los saltos entre intentos del registro (RF-6). El script se limita a seguir funcionando tras una suspensión, porque el bucle compara contra el reloj monotónico y no intenta "recuperar" ciclos perdidos.
- Ctrl+C o cerrar la terminal (`SIGINT`, `SIGTERM`, `SIGHUP`) termina el ciclo en curso y sale limpio (RF-7).
- Cada 10 min imprime el resumen (RF-9). Tras los 3 primeros ciclos, imprime la estimación diaria de espacio y avisa si no cabe (RF-10). Por debajo de 2 GB libres se detiene (RF-11).
- La identificación HTTP usa un User-Agent genérico del proyecto, sin datos personales.

Decisión: **solo biblioteca estándar** (`urllib`, `hashlib`, `json`, `signal`). Descartado: `requests` y `gtfs-realtime-bindings` en la captura. Menos dependencias significa menos cosas que puedan fallar durante horas, y la captura no necesita decodificar más que la cabecera.

RF: 1–11. RNF: 3, 5, 6.

## 2. Análisis del feed (`analysis/` + notebook)

Funciones puras en `analysis/` (Python), probadas con pytest:
- `load_log(path) -> DataFrame`: registro de intentos, descartando líneas corruptas.
- `capture_gaps(attempts, interval_s) -> DataFrame`: huecos de captura (saltos > 2 × intervalo entre intentos).
- `time_band(ts_utc) -> "punta" | "valle" | "noche"`: con la zona Europe/Madrid y laborables (RNF-5).
- `is_madrid(trip_id, route_id) -> bool`: prefijo `10` del núcleo, contrastado con `route_short_name` C-1…C-10 del GTFS estático.
- `publication_intervals(header_ts) -> Series` y `feed_gaps(intervals, band, in_service)` (RF-14, RF-16).
- `with_in_service(df, col)`: horario de servicio fijo de 5:30 a 0:30, hora de Madrid.
- `madrid_dropouts(snapshots)`: rachas de instantáneas de posiciones sin vehículos de Madrid dentro del horario de servicio (hueco de Madrid, RF-16).
- `vehicle_staleness(positions)`: intervalos por vehículo, umbrales de 3 y 10 min, fin de servicio a los 30 min (RF-19).
- `odd_timestamps(positions)` (RF-20).
- `distance_to_shapes(points, shapes)`: proyección local a metros (equirectangular centrada en Madrid, error despreciable a esta escala) y distancia punto-segmento vectorizada con NumPy (RF-21–23).
- `verdicts(metrics) -> dict`: aplica los umbrales de la spec (RF-13, 15, 17, 22, 25).

El notebook `notebooks/001-viability.ipynb` solo llama a estas funciones y dibuja. Se puede ejecutar entero con `jupyter nbconvert --execute` (RF-37, RNF-4).

Decodificación: `gtfs-realtime-bindings` (el paquete oficial de Google) para leer los `.pb`. Datos tabulares con Polars. Gráficos con matplotlib.

Decisión: **distancia a mano con NumPy**. Descartado: GeoPandas + Shapely + pyproj. Para miles de puntos contra 144 trazados en una ciudad, una proyección local basta, y nos ahorra una pila de dependencias pesada.

Trazados: `shapes.txt` del GTFS estático, descargado una vez a `data/gtfs/`. Si falta alguna línea C-n, se exporta esa vía de OpenStreetMap (decisión diferida, solo si hace falta).

RF: 12–23, 37. RNF: 4, 5, 7, 9.

## 3. CPU de la ingesta (`ingest/`)

**Cambio del 09/11/2026:** la ingesta no decodifica. Generar la instantánea de Madrid costaba ~1 ms en caliente, pero ~16 ms en la primera llamada de un proceso nuevo (JIT y preparación de protobufjs), y es previsible que cada ejecución programada arranque en frío ([research-cloudflare.md](research-cloudflare.md)).

- `ingest/src/header.ts`: `readHeaderTimestamp(bytes)`, el mismo lector mínimo de cabecera que la captura, en TypeScript. Función pura.
- `ingest/src/passthrough.ts`: `checkFeed(bytes, now)`. Decide si un feed se publica: legible, con marca de tiempo, que no vaya hacia atrás respecto a la anterior y que no esté en el futuro. Devuelve qué guardar (bytes y metadatos) sin tocar el contenido.
- `ingest/bench/cpu.ts`: mide `checkFeed` de los tres feeds por ciclo, en caliente (por lotes) y en frío (procesos nuevos), sobre ≥ 500 ciclos de la captura.
- `ingest/src/snapshot.ts` (`buildSnapshot`) se conserva y pasará a la web: es la lógica que hará el navegador. Su coste en el móvil se mide en la escena 3D (T8/T9).

Descartado: generar la instantánea de Madrid en el Worker (no cabe en frío) y un decodificador propio en el Worker (más código delicado para un problema que desaparece si no se decodifica).

El portátil no es el servicio de ingesta: se aplica un margen ×2 a lo medido y se confirmará desplegado al empezar la v1, con los registros de CPU por invocación del plan gratuito.

RF: 13, 24–26. RNF: 9.

## 4. EMT (`tools/emt/`)

- Cuando llegue esta tarea, te explico paso a paso cómo darte de alta en MobilityLabs. Las credenciales van en `.env` (ignorado por git).
- `probe.py`: unas pocas llamadas, con biblioteca estándar, a los endpoints que indique la documentación (llegadas a parada, y posiciones si existen). Guarda las respuestas en `data/emt/`, sin datos personales.
- Conclusiones en el notebook (sección EMT) y en `docs/viability.md`.
- Antes, el researcher revisa la documentación, los límites y la licencia de la EMT.

RF: 27–31. RNF: 2.

## 5. Escena 3D (`prototype/scene/`)

- Vite + TypeScript + MapLibre GL JS + deck.gl.
- Mapa base y edificios en 3D (extrusión por altura) de **OpenFreeMap**: teselas vectoriales gratuitas de OpenStreetMap, sin clave ni cuenta. Se limita la vista al interior de la M-30.
- 100 trenes de prueba: cajas que recorren trazados reales del GTFS estático a velocidad constante, con un cartel visible "DATOS DE PRUEBA" (RF-32, principio 3).
- Un Web Worker decodifica cada 20 s un juego real de feeds de la captura con `buildSnapshot` y la escena muestra cuánto tarda (RF-34).
- Medidor propio: fps instantáneo, grabación de 15 s, peor tramo de 1 s, tiempo hasta el primer tren, peso descargado (`performance.getEntriesByType('resource')`) y memoria si existe `performance.memory`. Si no, se muestra "no disponible" (RF-34).
- Para abrirla desde el móvil: `vite --host`, por la Wi-Fi de casa (RF-33). En WSL hará falta redirigir el puerto desde Windows; lo dejo explicado en la tarea.
- La lógica del medidor (`fpsStats(frameTimes)`) es una función pura con tests en Vitest. El resto de la escena no lleva tests, porque es desechable.

Decisión: **deck.gl para los trenes** sobre MapLibre. Descartado: three.js directamente. deck.gl ya resuelve capas de miles de objetos sobre el mapa, y es lo previsto para la v1, así que la medida es representativa. three.js se reservará para modelos detallados más adelante.

Diseño visual: estilo base de OpenFreeMap sin retocar y trenes de un color plano. Es una escena de medida, no de diseño.

RF: 32–36. Principios: 3, 6.

## 6. Documentación

- `docs/credits.md`: Renfe (CC BY 4.0, "Origen de los datos: Renfe Operadora", con la fecha), OpenStreetMap/OpenFreeMap (ODbL, "© OpenStreetMap contributors") y la EMT cuando se conozcan sus condiciones. Se crea antes de usar cada fuente.
- `docs/viability.md`, `docs/performance.md` y MEMORY.md, al final.
- `.gitignore`: `data/`, `.env`, `node_modules/`, `.venv/`, salidas de notebooks.

RF: 38. RNF: 10.

## Dependencias nuevas (necesitan tu aprobación)

| Dónde | Paquete | Para qué | Licencia |
|---|---|---|---|
| Python (análisis) | `gtfs-realtime-bindings`, `protobuf` | Leer los `.pb` | Apache-2.0 / BSD-3 |
| Python (análisis) | `polars`, `numpy`, `matplotlib`, `jupyter` | Tablas, cálculo, gráficos, notebook | MIT / BSD / PSF / BSD |
| Python (dev) | `pytest` | Tests | MIT |
| Node (ingesta) | `gtfs-realtime-bindings` | Decodificar en la medida de CPU | Apache-2.0 |
| Node (dev) | `typescript`, `vitest`, `tsx` | Tipos, tests, ejecutar TS | Apache-2.0 / MIT / MIT |
| Escena | `vite`, `maplibre-gl`, `@deck.gl/core`, `@deck.gl/layers`, `@deck.gl/mapbox` | Escena 3D | MIT / BSD-3 / MIT |

Python se gestiona con un entorno virtual (`.venv`) y `requirements.txt`. **La captura no necesita ninguna de estas dependencias.**

Servicio externo sin cuenta: OpenFreeMap (teselas). Servicio con cuenta: EMT MobilityLabs (la creas tú).

## Estrategia de tests

- **Captura:** pytest para `read_header_timestamp` (instantánea real; bytes vacíos; truncados; sin cabecera), `snapshot_path` (cambio de día en UTC), `classify_result`, `estimate_daily_bytes`, `should_stop_for_disk` y la recuperación del registro con la última línea corrupta. Además, una prueba manual de 5 minutos delante de ti, con Ctrl+C y relanzamiento.
- **Análisis:** pytest con instantáneas reales en `test/fixtures/renfe/` (con fecha en el nombre) y casos construidos: feed vacío, entidad sin posición, timestamp antiguo y futuro, viaje que cruza la medianoche, madrugada sin servicio, feed congelado, fecha adelantada 24 h.
- **Ingesta:** Vitest para `buildSnapshot` con las mismas muestras: filtro de Madrid, campos que faltan, espacios de relleno.
- **Escena:** Vitest para `fpsStats`.
- Nada se da por terminado con tests en rojo.

## Cobertura de RF

| Parte | RF |
|---|---|
| Captura | 1–11 |
| Análisis | 12–23, 37 |
| CPU de la ingesta | 13, 24–26 |
| EMT | 27–31 |
| Escena 3D | 32–36 |
| Documentación | 38 (y RNF-10) |

## Decisiones para la arquitectura de la v1

Surgen durante el análisis y se trasladarán a `docs/viability.md`.

- **Último estado válido ante huecos de Madrid o del feed.** SI en horario de servicio la ingesta recibe un feed sin trenes de Madrid, o un feed que no avanza, ENTONCES no publica una instantánea vacía: vuelve a publicar la última válida, marcada como antigua y con su hora de origen.
  - Hasta 3 min sin datos nuevos: se muestran los trenes con el último estado válido, sin aviso.
  - Desde 3 min: aviso de "datos con retraso", con los trenes congelados y en gris.
  - A los 10 min: aviso de "Conexión perdida con Renfe" y se retiran los trenes.
  - Motivo: el 09/11/2026 Madrid desapareció 32 s del feed mientras el resto seguía; publicar ese vacío haría parpadear la red entera. Coincide con las reglas de frescura del proyecto (3 min dudoso, 10 min desaparece).
- **Trenes sobre las vías reales mediante referenciación lineal.** Los trazados de Renfe se apartan de las vías de OpenStreetMap en algunos tramos (percentil 95 de 42 m dentro de la M-30, hasta 258 m en la C5). En la v1, el recorrido de cada línea será su relación de ruta de OpenStreetMap. La posición de Renfe se traslada como fracción recorrida entre dos estaciones consecutivas, del trazado de Renfe al de OSM.
  - Descartado: dibujar las vías con el trazado de Renfe (quedarían desplazadas respecto a calles y edificios).
  - Descartado: pegar el tren a la vía de OSM más cercana (en zonas con muchas vías saltaría a otra línea o a una playa de vías).
