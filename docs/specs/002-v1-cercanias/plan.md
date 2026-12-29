# Plan · 002 v1: Cercanías de Madrid en vivo

Estado: aprobado (11/11/2026). Desarrolla la [spec 002](spec.md). Las cifras de los servicios están en la [investigación](research-hosting.md).

## Arquitectura

```
Renfe GTFS-RT ──► 3 Workers «ingesta» (cron cada minuto, una ronda cada uno: :08, :28 y :48)
                    · descargan posiciones y viajes; los avisos, una vez por minuto
                    · comprueba solo la cabecera (no decodifica)
                    · guarda cada instantánea válida y el registro en D1
                         │
                         ▼
                        D1 (base de datos del plan gratuito)
                         │
                         ▼
Worker «web» (workers.dev, sin registros de invocación)
  · ficheros estáticos: la web, las teselas del mapa, las vías y el horario (gratis, sin límite)
  · /api/snapshot: los 3 feeds en una sola respuesta, con la hora del servidor
  · /api/health: el resumen de la ingesta de las últimas 24 h (RF-3)
                         │
                         ▼
Navegador ── Web Worker: decodifica, filtra Madrid, corrige retrasos, valida,
             coloca cada tren sobre las vías y calcula su movimiento
          ── MapLibre 5: maqueta, edificios y vías; los trenes, con WebGL propio sobre el mapa

GitHub Actions (cada día):
  · horario estático de Renfe → horario compacto de Madrid → nuevo despliegue si ha cambiado
  · comprobación de salud y de uso → falla (y avisa a Carlos por correo) si algo va mal
Una vez (y cuando haga falta):
  · mapa base y vías desde OSM, alturas desde tools/heights → teselas → despliegue
```

## Decisiones

| # | Decisión | Alternativa descartada y por qué |
|---|---|---|
| D1 | **Tres Workers de ingesta con el mismo código, una ronda cada uno.** Cada uno tiene su cron por minuto y espera con `scheduler.wait()`, que no gasta CPU, hasta su segundo fijo del reloj: :08, :28 y :48, unos 5 s después de que Renfe publique (:03, :23, :43). Hasta el 25/12/2026 eran :02, :22 y :42, porque en noviembre Renfe publicaba a las :57, :17 y :37. Los avisos solo se descargan en uno de los tres. *Cambio del 11/11/2026:* el diseño inicial era un solo cron con 3 rondas, pero medido en Cloudflare gastaba ~16 ms de CPU por ejecución (2 ms fijos y 4,6 ms por ronda). Con una ronda por ejecución se queda en ~6 ms. Las rondas se colocan por el reloj, porque Cloudflare arranca el cron de cada Worker en un segundo distinto del minuto. | *Un cron con 3 rondas o con 2:* ~16 y ~11 ms, por encima de 10. *Durable Object con alarma cada 20 s:* gastaría ~83 % de su cupo diario, por encima del aviso del 80 %. *Queues:* ~86 % de su cupo y retrasos poco precisos. | *Durable Object con alarma cada 20 s:* gastaría ~83 % de su cupo diario, por encima del aviso del 80 %. *Queues:* ~86 % de su cupo y retrasos poco precisos. |
| D2 | **D1 para la instantánea y el registro.** Una fila por feed con la última instantánea válida, guardada como texto base64, y una fila por intento en el registro. Al pasar del límite da error, no cobra. *Cambio del 11/11/2026:* al principio los feeds se guardaban como BLOB, pero D1 los envía como una lista de números en JSON, y la ingesta gastaba ~27 ms de CPU por minuto. Con base64 cada ronda cuesta menos de 1 ms. | *R2:* exige tarjeta y no tiene tope de gasto, así que un fallo del código podría cobrarse (principio 1). *KV:* 1.000 escrituras al día, y harían falta 4.320. |
| D3 | **Dos Workers:** «ingesta» (con registros, para ver la CPU) y «web» (ficheros estáticos más `/api/*`, sin registros de invocación por privacidad). Los dos en workers.dev, sin dominio propio. | *Un solo Worker:* los registros se configuran por Worker, y el de visitantes no debe guardarlos. *GitHub Pages:* registra la IP de cada visitante y no puede servir la instantánea. |
| D4 | **Una sola respuesta con los 3 feeds** en `/api/snapshot`: una cabecera JSON pequeña (horas, tamaños y hora del servidor) seguida de los bytes de cada feed tal cual. El visitante la pide cada 20 s mientras la pestaña está visible. | *Tres peticiones:* triplicarían el gasto de las 100.000 peticiones diarias. *JSON con base64:* un tercio más grande. |
| D5 | **Mapa base propio**: capas de OSM (agua, parques, calles, vías y nombres) descargadas de Overpass y recortadas a la M-30, más los edificios de `tools/heights`, convertidas con **tippecanoe** en un directorio de teselas z/x/y servidas como ficheros estáticos. | *Planetiler con OpenMapTiles:* añade la atribución de OpenMapTiles y Java, para unas pocas capas. *Un único PMTiles:* necesita peticiones por rangos, y eso obliga a pasar por el Worker. *OpenFreeMap:* dependencia externa en cada visita (RF-9) y no se puede recortar. |
| D6 | **Recorridos sobre las vías reales**: un grafo con las vías `railway=rail` de OSM (con su marca de túnel), sobre el que se ajusta cada trazado del GTFS de Renfe (uno por línea y sentido). Sale una polilínea por línea y sentido con la posición de cada estación medida a lo largo de ella. | *Relaciones de ruta de OSM:* están incompletas (a la C-1 le falta el tramo de dentro de la M-30). *Trazados de Renfe tal cual:* se apartan de las vías hasta 258 m. |
| D7 | **Colocar los trenes por referenciación lineal**: la posición de Renfe se proyecta sobre su trazado y se pasa a fracción entre la estación anterior y la siguiente. Esa misma fracción se aplica sobre el recorrido real. | *Acercar el punto a la vía más próxima:* falla donde hay varias vías paralelas y en los cruces. |
| D8 | **Horario compacto de Madrid** generado cada día en GitHub Actions: viajes, paradas y horas de Madrid por día de servicio, y primer tren del día. Se sirve como fichero estático y se redespliega solo si la huella del GTFS cambia. | *Procesarlo en el navegador:* son 297 MB. *En el Worker:* no cabe en 10 ms de CPU. |
| D9 | **Toda la lógica en funciones puras** en `web/src/core/`, sin dependencias de MapLibre ni del DOM, con tests en Vitest. La interfaz solo las llama. | Mezclarla con la vista impediría probarla (principio 5). |
| D10 | **Fuentes del dispositivo** para los nombres (MapLibre ≥ 5.11, sin glifos). Si el diseño pide una tipografía concreta, se generan glifos propios de Noto Sans (OFL). | *Copiar los glifos de otro proyecto:* va contra el principio 8. |
| D11 | **Avisos a Carlos con GitHub Actions**: una tarea diaria lee `/api/health` y el uso de Cloudflare, y falla si hay fallos propios, uso por encima del 80 % (RNF-1) o un horario que no se pudo procesar (RNF-12). GitHub avisa por correo cuando una tarea falla. | *Un servicio de alertas externo:* sería otra cuenta, y con esto basta. |
| D12 | **Posiciones recientes en `/api/recent`** (25/12/2026, RF-40): una tabla `recent_positions` con las de los 2 min anteriores. En cada ronda, D1 copia dentro de la propia base la instantánea que va a reemplazar y borra las viejas, así que la ingesta casi no gasta CPU. El navegador la pide una vez al abrir o al volver a la web, y repasa esas posiciones antes de la actual. Si falla, los trenes salen quietos, como antes. | *Añadirlas a `/api/snapshot`:* irían en cada petición sin hacer falta. *Adelantar los trenes con el horario:* se verían como reales unas posiciones estimadas. |

## Estructura

```
workers/
  ingest/        cron: rondas, comprobación de cabecera (código de ingest/ de la spec 001), escritura en D1
  web/           /api/snapshot, /api/health; ficheros estáticos de web/dist
  migrations/    esquema de D1
web/             la v1 (Vite + TypeScript)
  src/core/      lógica pura (ver abajo)
  src/worker/    Web Worker de decodificación
  src/map/       estilo, capas, cámara
  src/ui/        ficha, avisos de estado, panel de avisos, atribución
tools/
  basemap/       capas de OSM recortadas a la M-30 → GeoJSON → teselas
  tracks/        grafo de vías, ajuste de trazados, recorridos y estaciones
  schedule/      GTFS de Renfe → horario compacto de Madrid
  heights/       (ya existe)
.github/workflows/
  data.yml       horario diario y despliegue
  health.yml     comprobación diaria de salud y de uso
```

`ingest/` y `prototype/scene/` de la spec 001 se quedan como están, como referencia. Lo que se aprovecha (lectura de cabecera, decodificación en el Web Worker) se copia a su nuevo sitio con sus tests.

## Funciones puras (`web/src/core/` y `workers/ingest/`)

| Módulo | Qué hace | RF |
|---|---|---|
| `feedCheck` | validez de una instantánea, descarga sin cambios, motivo del fallo | RF-1, RF-2 |
| `ingestLog` | resultado de cada intento y resumen de 24 h (esperados, hechos, por resultado) | RF-3 |
| `madrid` | trenes y avisos de Madrid; avisos vigentes y sin espacios de relleno | RF-10, RF-31–RF-33 |
| `delays` | retraso de cada viaje, con la corrección de un día de desfase | RF-18, RF-20 |
| `schedule` | horario de servicio, día de servicio, llegada prevista, primer tren | RF-13, RF-26 (no hay servicio), RF-29 |
| `placement` | recorrido de cada viaje por el orden de sus paradas; posición de Renfe → fracción entre estaciones → punto sobre el recorrido real | RF-10, RF-19 |
| `motion` | movimiento continuo entre posiciones, sin ir hacia atrás, límite de 60 s, fundidos, segundo plano | RF-11, RF-12, RF-14, RF-17, RF-28, RF-38 |
| `tracking` | real / estimado / llegado / dejado de seguir, huecos de Madrid y posición dudosa | RF-13–RF-16, RF-20, RF-27 |
| `status` | aviso de estado según la prioridad de RF-26 y antigüedad de los feeds | RF-25, RF-26, RF-33 |
| `clock` | diferencia con la hora del servidor | RF-30 |
| `card` | textos de la ficha y del resumen al pasar el cursor | RF-20–RF-24 |

## Dependencias y cuentas (aprobadas el 11/11/2026)

- **Cuenta de Cloudflare**, en el plan gratuito y **sin tarjeta**. La crea Carlos. Su nombre forma la dirección `<nombre>.workers.dev`.
- **Secretos en GitHub** (`CLOUDFLARE_API_TOKEN` y `CLOUDFLARE_ACCOUNT_ID`) para que las tareas diarias puedan desplegar. Los crea Carlos, con permisos solo de Workers y D1.
- **Dependencias nuevas:**
  - `wrangler` y `@cloudflare/workers-types`, en desarrollo, para desarrollar y desplegar los Workers.
  - **tippecanoe**, una herramienta del sistema que solo se instala en GitHub Actions y en el portátil para generar las teselas.

  *Cambio del 25/12/2026 (aprobado):* deck.gl, previsto para los trenes, se ha quitado. Los trenes son un modelo 3D propio que se dibuja directamente en el contexto WebGL de MapLibre, y la web descarga menos.

  El resto ya está en el proyecto: MapLibre, gtfs-realtime-bindings, Vite, Vitest, y en Python shapely, pyproj y polars.

## Estrategia de tests

- **Funciones puras:** Vitest, con las instantáneas reales de `test/fixtures/renfe/` (de día, de madrugada y de la huelga del 10/11/2026) y con casos construidos para cada caso límite de la spec:
  - un tren que desaparece y vuelve;
  - un retraso con desfase;
  - posiciones que van hacia atrás;
  - un hueco de Madrid;
  - el cambio de hora;
  - un estimado que llega a su destino.
- **Herramientas de datos** (`tools/basemap`, `tools/tracks`, `tools/schedule`): pytest con datos sintéticos, y un test que se salta sin datos reales y compara con referencias conocidas (por ejemplo, que el recorrido de cada línea pasa por sus estaciones en orden).
- **Workers:** su lógica está en funciones puras con tests. El Worker en sí se prueba en local con `wrangler dev` (cron incluido) antes de desplegar.
- **Vistas:** capturas con Chrome en el portátil y revisión en el Vivo Y28 por cada decisión de diseño.
- **Rendimiento:** recorrido de cámara automático y fijo de 15 s (RNF-2) y medida de la primera carga (RNF-3). Los resultados se apuntan en `docs/performance.md`.
- **Despliegue:** 24 h de ingesta sola (criterios de finalización), revisión de cabeceras `Set-Cookie` y de los registros (RNF-5), y uso real de cada servicio frente al previsto.

## Uso previsto del plan gratuito

| Servicio | Uso previsto | Límite gratuito |
|---|---|---|
| CPU de la ingesta | medida el 11/11/2026: ~6 ms de mediana por ejecución, con picos (ver tareas) | 10 ms |
| Subrequests por ejecución | ~5 | 50 |
| D1, filas escritas | 30.000–43.000 al día, más ~9.000 de las posiciones recientes (25/12/2026) | 100.000 al día |
| D1, filas leídas | hasta ~100.000 al día | 5 M al día |
| Worker «web», peticiones | 3 por minuto y visitante, más una al abrir o volver a la web; ~550 horas de visitante al día | 100.000 al día |
| Ficheros estáticos | sin límite de peticiones; ~1.000 ficheros | 20.000 ficheros, 25 MiB cada uno |
| GitHub Actions | 2 tareas al día | gratis en repositorio público |

### Uso real (26/12/2026, el primer día completo con las posiciones recientes)

| Servicio | Real | Frente al plan | Parte del límite |
|---|---|---|---|
| CPU de la ingesta | mediana 4,6 ms, p99 11,4 ms; ninguna ejecución cortada | por debajo de los ~6 ms de mediana, con los picos ya aceptados | 46 % la mediana |
| D1, filas escritas | 27.281 | menos de las 39.000–52.000 previstas | 27 % |
| D1, filas leídas | 63.230 | menos de las 100.000 previstas | 1,3 % |
| Workers, peticiones (toda la cuenta) | 4.312, casi todas de la propia ingesta | aún hay muy pocas visitas | 4,3 % |
| GitHub Actions, del 1 al 27 de diciembre | 66 ejecuciones, unos 95 min | 2 tareas al día, más los despliegues | 5 % de los 2.000 min al mes de un repositorio privado; en uno público es gratis |

Ningún servicio se acerca al 80 % que pide avisar (RNF-1). El 26 era sábado: un laborable tiene más trenes, pero las rondas y las filas por ronda son las mismas.

**24 h de ingesta** (del 26/12 a las 0:00 al 27/12 a las 0:00, UTC): 4.320 de 4.320 intentos hechos, 0 fallos propios y 32 fallos de Renfe. **Frescura (RNF-4):** 288 comprobaciones, una cada 5 min, todas por debajo de 60 s; mediana de 19 s y máximo de 21 s. Sale del registro de la ingesta (`tools/health/freshness.py`). Cinco peticiones reales a la web el 27/12 dieron entre 14 y 25 s.

Si se pasa del límite de peticiones del Worker «web», el visitante no recibe datos y ve los avisos de RF-26. El mensaje diría «Conexión perdida con Renfe» aunque el límite sea nuestro. Se acepta en la v1 y se apunta como limitación.

## Riesgos

- **La CPU del cron con 3 rondas en frío.** Se mide en la primera tarea de despliegue. Si no cabe, el plan B es hacer 2 rondas (0 y 30 s), con unos 10 s más de retraso.
- ~~**Un BLOB de ~50–100 KB pasado con `.bind()` en D1** no está documentado.~~ Funciona hasta 1 MB, pero gasta demasiada CPU. Resuelto guardando los feeds en base64 (ver D2).
- **El tamaño de las teselas de edificios** en la vista general, para cumplir RNF-3. Se mide en cuanto haya teselas.
- **GitHub desactiva las tareas programadas tras 60 días sin actividad** en el repositorio. Avisa por correo y se reactivan con un clic. Se apunta en el README.
- **workers.dev pasa todas las peticiones por el Browser Integrity Check.** La tarea de salud tiene que usar un User-Agent propio.

## Cobertura de la spec

| RF | Parte |
|---|---|
| RF-1–RF-4 | `workers/ingest`, `workers/web`, `feedCheck`, `ingestLog` |
| RF-5–RF-9 | `tools/basemap`, `tools/heights`, `tools/tracks`, `web/src/map`, `docs/design.md` |
| RF-10–RF-19 | `tools/tracks`, `tools/schedule`, `placement`, `motion`, `tracking`, `delays`, `madrid` |
| RF-20–RF-24 | `card`, `web/src/ui` |
| RF-25–RF-30 | `status`, `clock`, `schedule`, `tracking` |
| RF-31–RF-33 | `madrid`, `web/src/ui` |
| RF-34–RF-35 | `web/src/ui`, `tools/basemap` (licencias) |
| RF-36–RF-37 | `web/src/map` y los límites de `web/src/core/camera.ts` (zoom máximo 17,5 e inclinación máxima 65°) |
| RF-38–RF-39 | `motion`, `web/src/map` |
| RNF-1, RNF-12 | `health.yml`, `data.yml` |
| RNF-2, RNF-3 | medidas en el Vivo Y28 |

## Cambio respecto a la viabilidad

La arquitectura de [viability.md](../../viability.md) preveía R2. Se cambia por D1 porque R2 exige tarjeta. viability.md lo recoge en una nota, junto con los demás cambios.
