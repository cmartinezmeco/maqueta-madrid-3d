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
