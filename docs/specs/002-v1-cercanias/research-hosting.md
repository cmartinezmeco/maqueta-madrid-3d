# Investigación: ingesta, almacenamiento, alojamiento y mapa base de la v1

Consultado el 10/11/2026. Leyenda: **[V]** documentación oficial · **[T]** terceros · **[I]** inferencia. Amplía la [investigación de Cloudflare de la spec 001](../001-viabilidad/research-cloudflare.md).

## Conclusión

- **Ingesta cada 20 s:** un único cron por minuto que hace 3 rondas (a los 0, 20 y 40 s) cabe en el plan gratuito. Lo que falta por confirmar, desplegando, es la CPU, porque los 10 ms se reparten entre las 3 rondas.
- **Almacenamiento en D1, no en R2.** R2 exige una suscripción con método de pago y no tiene tope de gasto. D1 entra en el plan gratuito y, al pasar de un límite diario, da errores en vez de cobrar.
- **Web y lectura de datos en un mismo Worker en workers.dev.** Los ficheros estáticos son gratis y no tienen límite. Las lecturas de la instantánea pasan por el Worker y gastan las 100.000 peticiones diarias, lo que da para unas 550 horas de visitante al día.
- **Mapa base propio** con tippecanoe, exportado como directorio de teselas (z/x/y). Un único fichero PMTiles necesitaría peticiones por rangos, y ningún alojamiento estático gratuito las sirve sin pasar por un Worker.
- **Las relaciones de ruta de OSM no sirven tal cual** para colocar los trenes: están incompletas o desactualizadas. Los recorridos se construyen sobre las vías de OSM siguiendo los trazados del GTFS.

## 1. Ingesta cada 20 s

- **[V] Límites de un cron en el plan gratuito:**
  - hasta 15 min de tiempo de reloj y 10 ms de CPU por invocación;
  - 50 subrequests;
  - esperar a la red no cuenta como CPU.

  ([limits](https://developers.cloudflare.com/workers/platform/limits/))
- **[V]** `scheduler.wait()` sirve para esperar entre rondas. En producción, su reloj no avanza mientras se ejecuta CPU. ([scheduler](https://developers.cloudflare.com/workers/runtime-apis/scheduler/))
- **[I]** Con 3 rondas de 3 descargas más 1 escritura agrupada, salen unos 12 subrequests, muy lejos de 50. El riesgo es la CPU: hay ~1 ms por ronda en caliente y ~16 ms en frío según la spec 001. Hay que medirlo en los registros de Cloudflare.
- **Descartados:**
  - **Durable Objects con alarma cada 20 s.** [V] En el plan gratuito tienen 13.000 GB-s al día. [I] Un objeto siempre activo gastaría ~10.800, un 83 %, por encima del aviso del 80 % de RNF-1. ([pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/))
  - **Queues con mensajes retrasados.** [V] 10.000 operaciones al día, a 3 por mensaje. [I] Saldría un 86 % del límite, y la precisión del retraso no está garantizada. ([pricing](https://developers.cloudflare.com/queues/platform/pricing/))

## 2. Dónde guardar la instantánea y el registro

- **R2** [V]:
  - Exige "an R2 subscription" con método de pago. ([get started](https://developers.cloudflare.com/r2/get-started/), [billing policy](https://developers.cloudflare.com/billing/understand/billing-policy/index.md))
  - Las alertas de presupuesto "do not pause or cap usage". ([budget alerts](https://developers.cloudflare.com/billing/manage/budget-alerts/))
  - Su acceso público con r2.dev "is rate-limited and should only be used for development purposes". La caché necesita un dominio propio, que cuesta dinero. ([public buckets](https://developers.cloudflare.com/r2/buckets/public-buckets/))
  - [I] Un fallo del código, como un bucle de escrituras, podría cobrarse.
- **D1, en el plan gratuito** [V] ([pricing](https://developers.cloudflare.com/d1/platform/pricing/), [limits](https://developers.cloudflare.com/d1/platform/limits/)):
  - 5 M de filas leídas y 100.000 escritas al día.
  - Al llegar al límite, "D1 API will return errors". No cobra.
  - Hasta 2 MB por fila o BLOB, 100 KB por sentencia SQL, 100 parámetros y 50 consultas por invocación; un `batch` cuenta como una sola.
  - 500 MB por base de datos.
- **[I] Presupuesto diario:**
  - Escrituras: ~4.320 de instantáneas y ~13.000 de registro, más el borrado del registro de más de 7 días. En total, 30–43 % del límite.
  - Lecturas: como mucho ~100.000 de visitantes (una fila por petición), menos del 3 %.
- **Por probar:** pasar un BLOB de ~100 KB con `.bind()`. El límite de 100 KB parece aplicarse al texto de la sentencia, no a los parámetros, pero no está documentado. Si falla, se guarda una fila por feed: cada uno ocupa menos de 50 KB.
- **KV, descartado.** [V] En el plan gratuito permite 1.000 escrituras al día, y harían falta 4.320. ([limits](https://developers.cloudflare.com/kv/platform/limits/))

## 3. Alojar la web

- **Workers Static Assets** [V]:
  - "Requests to static assets are free and unlimited".
  - Hasta 20.000 ficheros de 25 MiB cada uno.
  - Las peticiones por rangos reciben el fichero entero, con un 200.
  - Con `run_worker_first` se puede hacer que solo `/api/*` pase por el Worker.

  ([billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/), [routing](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/))
- **[V] workers.dev** "is intended for personal or hobby projects". Pasa el Browser Integrity Check, que puede rechazar scripts con el User-Agent por defecto de su librería. ([workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/))
- **[V] Workers Cache** (nuevo, octubre de 2026): un acierto de caché sigue contando como petición. No ahorra peticiones, y no se activará. ([workers cache](https://developers.cloudflare.com/workers/cache/))
- **GitHub Pages, descartado** [V]:
  - 1 GB de web y 100 GB al mes de ancho de banda (límite blando).
  - Registra la IP de cada visitante "for security purposes".
  - No puede servir la instantánea, así que obligaría a repartir la web en dos sitios.

  ([limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits), [what-is](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages))
- **Privacidad:**
  - [V] Los registros de invocación se pueden desactivar por Worker con `observability.logs.invocation_logs = false`. ([workers logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/))
  - [V] Las cookies de Cloudflare (`__cf_bm`, `_cfuvid`, `cf_clearance`) solo aparecen con gestión de bots, límites de peticiones o desafíos. ([cookies](https://developers.cloudflare.com/fundamentals/reference/policies-compliances/cloudflare-cookies/))
  - [I] Al desplegar hay que comprobar que no llega ninguna cabecera `Set-Cookie`.

## 4. Mapa base propio

- **tippecanoe** [V], BSD-2:
  - Lee GeoJSON y escribe teselas vectoriales en un directorio (`-e`) o en PMTiles. ([repo](https://github.com/felt/tippecanoe))
  - [I] El recorte de la M-30 serían unas 720 teselas de z0 a z16, muy por debajo de los 20.000 ficheros.
- **Planetiler, descartado:**
  - [V] Es Apache-2.0, pero su perfil de OpenMapTiles exige mostrar «© OpenMapTiles» ([LICENSE](https://github.com/openmaptiles/openmaptiles/blob/master/LICENSE.md)), y necesita Java.
  - [I] Para unas pocas capas propias, tippecanoe es suficiente.
- **Tipografías:** [V] MapLibre GL JS ≥ 5.11 puede usar las fuentes del dispositivo sin glifos. ([glyphs](https://maplibre.org/maplibre-style-spec/glyphs/)) Si el diseño pide una tipografía concreta, font-maker (BSD-3) genera los glifos a partir de Noto Sans (OFL). ([font-maker](https://github.com/maplibre/font-maker))

## 5. Horario estático y GitHub Actions

- **[V] Licencia y frecuencia:** el GTFS de Cercanías es CC BY 4.0, y no se declara cada cuánto se publica. ([datos.gob.es](https://datos.gob.es/es/catalogo/ea0003337-horarios-cercanias1))
- **[T] Versiones:** Mobility Database registra una versión nueva casi cada día. ([mdb-2653](https://mobilitydatabase.org/feeds/gtfs/mdb-2653))
- **[I] Detectar cambios:** con la huella del fichero, procesándolo una vez al día. Falta mirar si el servidor da ETag o Last-Modified.
- **[V] GitHub Actions:**
  - Gratis en repositorios públicos.
  - Las tareas programadas van cada 5 min como mínimo, solo en la rama por defecto, y pueden retrasarse.
  - Se desactivan tras 60 días sin actividad en el repositorio.

  ([billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions), [events](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows))
- **[V] Despliegue desde Actions:** con `cloudflare/wrangler-action` y los secretos `CLOUDFLARE_API_TOKEN` y `CLOUDFLARE_ACCOUNT_ID`, usando un token de la plantilla "Edit Cloudflare Workers". [T] Para D1 hace falta además el permiso D1 / Edit. ([github actions](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/))

## 6. Recorridos de las líneas en OpenStreetMap

- **[V]** Hay 26 relaciones `route=train` con `network=Cercanías Madrid` (consulta pequeña a Overpass, 10/11/2026).
- **[I]** Señales de que están desactualizadas:
  - La C-1 de OSM es solo Chamartín–Aeropuerto T4 ([relación 2054271](https://www.openstreetmap.org/relation/2054271)) y le falta el tramo dentro de la M-30.
  - La C-8 y la C-10 no casan con el GTFS.
  - Algunas tienen origen y destino incoherentes.
- **Licencia:** [V] ODbL, con «© OpenStreetMap contributors» y enlace a openstreetmap.org/copyright. La atribución debe verse por defecto, y se puede plegar tras interactuar o a los 5 s. ([OSMF](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines))
