# Fuentes de datos

Formato, frecuencia y particularidades de cada fuente. La licencia y la atribución están en [credits.md](credits.md).

## Renfe Cercanías

### Tiempo real (GTFS-RT)

- Tres feeds en protobuf (y en JSON), sin clave ni registro: `vehicle_positions.pb`, `trip_updates.pb` y `alerts.pb`, en `https://gtfsrt.renfe.com/`.
- Un único feed para toda España. Madrid se identifica por el prefijo `10` del `trip_id` o del `route_id`.
- Renfe declara que se actualizan cada 20 s. En la primera captura (09/11/2026), la marca de tiempo de origen avanzaba unos 20 s entre publicaciones.
- Tamaño observado: unos 33 KB las posiciones, 29 KB los viajes y 42 KB los avisos por instantánea, para toda España.
- Una muestra de las 09:18 del 09/11/2026 tenía 392 vehículos, de los que 77 eran de Madrid. Los avisos de Madrid se reconocen por el `route_id` de sus entidades afectadas.
- Particularidades documentadas por terceros: los campos traen espacios de relleno, no hay rumbo, la fecha de `stopTimeUpdate.time` puede venir adelantada 24 h, y solo aparecen en `trip_updates` los trenes que se desvían del horario. Detalle en [la investigación de la spec 001](specs/001-viabilidad/research-renfe.md).

### Horarios (GTFS estático)

- `https://ssl.renfe.com/ftransit/Fichero_CER_FOMENTO/fomento_transit.zip`: unos 15 MB comprimido y 297 MB descomprimido (casi todo es `stop_times.txt`). Versión analizada: 08/11/2026.
- Todos los campos llevan espacios de relleno, también los nombres de columna.
- Líneas de Madrid (`route_type` 2, prefijo `10`): C1, C2, C3, C4, C4a, C4b, C5, C7, C8a, C8b, C9 y C10. No hay C6 en Madrid.
- **Trazados:** las 12 líneas tienen trazado en `shapes.txt`, uno por sentido (`10_C1` y `10_C1_INV`), y ningún viaje se queda sin trazado. Por eso no hace falta OpenStreetMap para medir las posiciones. Ojo: el detalle varía mucho; la C1 tiene 81 puntos por sentido y la C8a, 1024.

### Calidad de las posiciones (primeras observaciones, 09/11/2026)

- **Las posiciones vienen ya proyectadas sobre los trazados del GTFS estático.** En una muestra de 4743 posiciones de Madrid, todas quedaban a menos de 1 m de su trazado (mediana 0,1 m), aunque casi nunca coinciden con un vértice. No son coordenadas GPS en bruto: Renfe sitúa cada tren sobre su trazado.
- Consecuencia: la comparación con los trazados de Renfe solo mide coherencia con la propia fuente. Si esos trazados se apartan de las vías reales (la C1 tiene pocos puntos), los trenes también se apartarán.
- La marca de tiempo de cada tren se renueva con cada publicación (cada 20 s), pero sus coordenadas no siempre: en los trenes en marcha cambian cada 39 s de mediana, y el 10 % tarda más de 3 min.
- Los trenes en marcha están de mediana a 1,2 km de la parada que indica `stop_id`; los que llegan o están parados, a menos de 30 m.
- **Trazados de Renfe frente a las vías reales (OpenStreetMap, rectángulo de la M-30, 09/11/2026):** cada 10 m de trazado, la vía de OSM más cercana está a 1,9 m de mediana; el 83 % de los puntos queda a 15 m o menos, el percentil 95 está en 42 m y el máximo en 258 m (C5). La C1 es la más fiel (máximo 9 m) y la C5 la que más se aparta (percentil 95: 162 m).

## EMT Madrid (autobuses)

- API MobilityLabs (detalle en [la investigación de la spec 001](specs/001-viabilidad/research-emt.md)). Cuotas comprobadas: **250.000 peticiones al día** con la app del proyecto, aprobada por la EMT (24/12/2026), y 20.000 con la cuenta personal.
- **No hay posiciones de toda la red.** La posición de cada autobús (GeoJSON `[lon, lat]`), su número y su distancia vienen en las llegadas a parada, que devuelven los **2 próximos autobuses** de cada línea. `arrives/all/` devuelve todas las líneas de una parada en una sola petición.
- Sondeo del 09/11/2026 (líneas 27 y 34, unas 140 peticiones): bastaban de 3 a 5 paradas por sentido para ver todos los autobuses. Con margen para su movimiento, son unas 14 peticiones por línea e instantánea.
  - Toda la red (229 líneas): unas 3.200 peticiones por instantánea. Es una estimación a partir de solo 2 líneas.
  - Con los 20.000 al día de la cuenta: ninguna línea con una instantánea por minuto, 1 línea cada 2 min y 4 líneas cada 5 min.
- Sondeo del 24/12/2026 (línea 27, a las 13:39, 60 peticiones): 15 autobuses, todos con posición. Hacían falta 4 y 5 paradas por sentido, es decir, unas 18 peticiones por instantánea con el margen.
  - Con los 250.000 al día de la app (unas 173 por minuto): entre 9 y 12 líneas con una instantánea por minuto, 19–24 cada 2 min o 48–62 cada 5 min, según se cuenten 18 o 14 peticiones por línea.
  - Toda la red sigue sin caber: pide unas 3.200 peticiones por instantánea.
- El login de la app lleva las cabeceras `X-ClientId` (con guion) y `passKey`. Si la API no acepta la app, responde con el código 84; `tools/emt/probe.py` lo avisa y usa la cuota de la cuenta.
- Hay que comprobar siempre el campo `code` del JSON: la API responde HTTP 200 también con errores.

## Alturas de los edificios (OpenStreetMap + LiDAR del PNOA 2024)

- **Contornos:** edificios, partes de edificio y recintos de estadio de OpenStreetMap dentro de la M-30, descargados de Overpass. El 09/11/2026 eran 80.609 elementos.
- **Alturas:** nubes de puntos LiDAR del PNOA de 2024 (78 hojas de 1×1 km, unos 5,5 GB, ≥ 5 puntos/m²), con clase de suelo (2) y de edificio (6). Se descargan a mano del CNIG.
- **Método:** percentil 90 del techo menos la mediana del suelo alrededor, con la altura de OSM como respaldo marcado. Comparado con alturas oficiales: Torre Picasso 157 m (oficial 157) y KIO 115 m (oficial 114). En las torres con remate sale algo menos. Lo dibujado encima de cada contorno (torres sobre podios, plantas apiladas) se descuenta antes de medir.
- Cómo se calcula, el formato del resultado y las limitaciones: [tools/heights/README.md](../tools/heights/README.md).
