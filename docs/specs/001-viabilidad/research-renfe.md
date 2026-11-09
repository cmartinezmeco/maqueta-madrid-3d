# Investigación: Renfe GTFS-RT y GTFS estático (Cercanías Madrid)

Consultado el 09/11/2026. Leyenda: **[V]** comprobado en fuente oficial · **[T]** lo dicen terceros · **[I]** inferencia · **[NC]** no confirmado.

## 1. Feeds en tiempo real
- **[V]** Un único juego de feeds para todo Cercanías/Rodalies (no por núcleo), en protobuf y en JSON, sin clave ni registro:
  - Posiciones: `https://gtfsrt.renfe.com/vehicle_positions.pb` / `.json` ([dataset](https://data.renfe.com/dataset/ubicacion-vehiculos))
  - Viajes: `https://gtfsrt.renfe.com/trip_updates.pb` / `.json` ([dataset](https://data.renfe.com/dataset/horarios-viaje-cercanias))
  - Avisos: `https://gtfsrt.renfe.com/alerts.pb` / `.json` ([dataset](https://data.renfe.com/dataset/incidencias-avisos))
- **[V]** Cabecera `gtfsRealtimeVersion "2.0"`, sin `incrementality`. El andén va en `label` (p. ej. `C4-27317-PLATF.(2)`).
- **[V]** AV, Larga y Media Distancia tienen feeds aparte (no se usan).

## 2. Frecuencia y límites
- **[V]** Renfe declara: "Esta información se actualiza cada 20 segundos."
- **[V]** No hay límite de peticiones publicado ([Información legal](https://data.renfe.com/legal)). Renfe no garantiza la continuidad del servicio.
- Consecuencia para RF-3: se mantiene el intervalo de 15 s.

## 3. Licencia y atribución
- **[V]** Los datasets indican [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). La página legal permite uso comercial y no comercial, copia, difusión, modificación y combinación.
- **[V]** Atribución: **"Origen de los datos: Renfe Operadora"**, con la fecha de última actualización si la hay. No se puede desnaturalizar la información, sugerir respaldo de Renfe ni quitar metadatos.
- **[V]** Ambigüedad: la página legal habla de "la licencia derivada de la información Legal" sin citar CC BY.
- **[I]** Ambas permiten guardar instantáneas en el repositorio y servir una instantánea derivada. Los datos conservan su licencia (no pasan a MIT); se indicará en `docs/credits.md`.

## 4. GTFS estático
- **[V]** `https://ssl.renfe.com/ftransit/Fichero_CER_FOMENTO/fomento_transit.zip` ([dataset](https://data.renfe.com/dataset/horarios-cercanias)), actualizado el 08/11/2026. El portal registra fallos de certificado SSL al descargarlo.
- **[V, validador MobilityData]** Incluye `shapes.txt` con 144 trazados ([informe](https://files.mobilitydatabase.org/mdb-2653/mdb-2653-202611080022/report_8.0.1.html)); 269 rutas, sin `feed_info.txt`; avisos `stop_too_far_from_shape` (273) y `stops_match_shape_out_of_order` (305).
- **[NC]** Falta comprobar que C-1 a C-10 tienen todas su trazado.
- **[T]** El prefijo `10` de `route_id`/`trip_id` identifica el núcleo de Madrid ([cercamap](https://github.com/rhodon20/cercamap)). **[I]** Coincide con lo observado (19 de 22 vehículos con `tripId` "10…" en Madrid).
- **[T]** Los `trip_id` del tiempo real casan con `trips.txt` (323/323 el 07/11/2026). **[NC]** Renfe no documenta el formato.

## 5. Alternativa de trazados: OpenStreetMap
- **[V]** [ODbL](https://www.openstreetmap.org/copyright), con compartir-igual en bases de datos derivadas. Atribución "© OpenStreetMap contributors" ([guías](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines)).

## 6. Problemas conocidos (**[T]** salvo indicación)
- Los trip updates solo incluyen trenes con desvío del horario ([Transitous #2432](https://github.com/public-transport/transitous/issues/2432)).
- Según [cercamap](https://github.com/rhodon20/cercamap): `stopTimeUpdate.time` con fecha 24 h adelantada (**[V]** observado `delay: -86280`), retrasos a veces a 0, retraso solo para la próxima parada, sin rumbo, trenes sobre su trazado en sentido inverso, campos con espacios de relleno, `trip_headsign` casi siempre vacío, horas por encima de 24:00.
- **[NC]** Sin informes de feeds congelados; vigilar `header.timestamp`.
- **[I]** La consulta de prueba (00:24, 22 entidades) se hizo de madrugada; no indica falta de cobertura.

## Fuentes adicionales
- [MobilityData mdb-2653](https://mobilitydatabase.org/feeds/gtfs/mdb-2653) · [mdb-2833](https://mobilitydatabase.org/feeds/gtfs_rt/mdb-2833) · [renfe-gtfs-archive](https://github.com/elguardagujas/renfe-gtfs-archive)
