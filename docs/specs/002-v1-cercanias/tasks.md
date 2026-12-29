# Tareas · 002 v1: Cercanías de Madrid en vivo

Estado: aprobadas (11/11/2026). Siguen el [plan](plan.md). Cada tarea va en su rama, con los tests primero, y no se empieza la siguiente hasta cerrar la anterior. Las que incluyen decisiones de diseño las toman de una en una, con 2 o 3 opciones vistas en el Vivo Y28, y se apuntan en [docs/design.md](../../design.md).

## 1. Ingesta en local · hecha (11/11/2026)

`workers/ingest`, el esquema de D1 en `workers/migrations` y las funciones `feedCheck` e `ingestLog`, con tests sobre las instantáneas de `test/fixtures/renfe/`. Se añaden `wrangler` y `@cloudflare/workers-types`.

- **RF:** RF-1, RF-2, RF-3.
- **Hecho cuando:** los tests están en verde; `wrangler dev` con el cron hace las 3 rondas y deja en la D1 local las instantáneas y el registro; está comprobado que un BLOB de ~100 KB se guarda con `.bind()` (riesgo del plan); el registro borra lo que tiene más de 7 días.
- **Resultado:** en la D1 local, un BLOB de hasta 1 MB pasado con `.bind()` se guarda y se lee idéntico. D1 lo devuelve como una lista de números, no como bytes, y eso cuesta CPU al leerlo. Se mide en la tarea 2 y se confirma en Cloudflare en la tarea 3.

## 2. Worker «web» en local · hecha (11/11/2026)

`workers/web`: `/api/snapshot` (cabecera JSON más los 3 feeds), `/api/health` (resumen de 24 h) y los ficheros estáticos, sin registros de invocación y sin cookies.

- **RF:** RF-3, RF-4, RF-30 (hora del servidor), RNF-5.
- **Hecho cuando:** los tests del formato de `/api/snapshot` y del resumen están en verde; en local, las dos rutas responden con los datos de la tarea 1; ninguna respuesta lleva `Set-Cookie`.
- **Resultado:** convertir los bytes de D1 y montar la respuesta con los feeds de día (~105 KB) cuesta unos 2 ms en el portátil, con la lectura del JSON que entrega D1 incluida. En Cloudflare puede ser algo más lento. Se mide de verdad en la tarea 3.

## 3. Despliegue y aviso de salud · hecha (11/11/2026)

Carlos crea la cuenta de Cloudflare y los dos secretos de GitHub, con los pasos que le doy. Se despliegan los dos Workers en workers.dev y se añade `health.yml`.

- **RF:** RF-1–RF-4, RNF-1, RNF-5.
- **Hecho cuando:** la ingesta funciona sola en Cloudflare; está medida la CPU de las 3 rondas en frío y en caliente (si no cabe, se pasa al plan B de 2 rondas y se apunta); `health.yml` pasa con la ingesta sana y falla al forzar un fallo; los registros del Worker «web» están desactivados. Desde aquí la ingesta sigue en marcha, y las 24 h de los criterios de finalización se pueden contar en cualquier momento.
- **Resultado (11/11/2026):**
  - Cuenta de Cloudflare propia de la maqueta (`maquetamadrid3d.workers.dev`), separada de la de otros proyectos de Carlos, con un token que solo sirve en ella. Web en `https://mapa.maquetamadrid3d.workers.dev`.
  - La CPU no cabía como estaba planeado. Un cron con 3 rondas gastaba ~16 ms por ejecución (2 ms fijos y 4,6 ms por ronda), y guardar los feeds como BLOB añadía ~5 ms más. Ni el plan B de 2 rondas (~11 ms) cabía. Se cambió a: feeds en base64 (migraciones 0002 y 0003), tres Workers con una ronda cada uno a las :02, :22 y :42, y avisos una vez por minuto (spec v5, RF-1). Ver la decisión D1 del plan.
  - Medido con el diseño final, de 10:31 a 10:46 UTC: mediana ~6 ms por ejecución, p90 ~9–10 ms y picos de hasta ~11 ms; ninguna ejecución cortada. Las 45 rondas cayeron en su segundo exacto y todas recogieron una publicación nueva de Renfe. Carlos decidió aceptarlo y vigilarlo: el aviso diario falla si Cloudflare corta alguna ejecución o si la mediana pasa de 8 ms, y los picos solo se informan.
  - `tools/health/check.py` probado contra la cuenta real: detecta las rondas que faltaron durante las pruebas de la mañana. `health.yml` se ejecuta cada día en GitHub desde el 11/11/2026: a 24/12/2026 lleva 37 comprobaciones correctas y 5 con avisos (las pruebas del 11/11 y cuatro días con algún fallo propio al guardar en D1).
  - **Fallos propios de D1 (investigado el 24/12/2026).** Las consultas tardan menos de 12 ms, pero a ratos D1 responde muy tarde. El 18/11, de 22:00 a 00:07 UTC, unas 28 operaciones llegaron con 10–18 s de retraso (muy probablemente, los 11 fallos del aviso del 19/11). El 5/12 a las 19:25 UTC una ejecución duró 352 s, cuando lo normal son unos 35 (probablemente, el del 6/12). Los del 13 y el 18/11 no se han podido localizar. Con el arreglo (desplegado el mismo 24/12), cada llamada a D1 tiene un límite de 20 s y un segundo intento, el registro apunta el motivo (`read_failed`, `read_timeout`, `save_failed` o `save_timeout`) y el aviso diario dice la hora y el motivo de cada fallo.
  - **Privacidad:** Cloudflare añade a todas las respuestas de workers.dev la cabecera `nel` (Network Error Logging). Pide al navegador que avise a Cloudflare de los errores de conexión, nunca de las visitas correctas. No se puede quitar en workers.dev. Se explicará en la nota de privacidad de la web (tarea 9).

## 4. Horario compacto de Madrid · hecha (11/11/2026)

`tools/schedule` (GTFS de Renfe → horario de Madrid), la función `schedule` y `data.yml`, que lo regenera cada día y solo redespliega si el GTFS ha cambiado.

- **RF:** RF-13 (llegada prevista), RF-26 (primer tren), RF-29, RNF-8, RNF-12.
- **Hecho cuando:** los tests de Python y de Vitest están en verde, incluidos los viajes que cruzan la medianoche y el cambio de hora; `data.yml` pasa en GitHub, y un GTFS roto deja el horario anterior y hace fallar la tarea.
- **Resultado (11/11/2026):**
  - El GTFS de Renfe trae un servicio por día para unos 30 días. El horario publicado tiene un fichero por día (~440 KB, ~62 KB comprimido al servirlo), `stops.json` e `index.json`. Los identificadores de viaje del tiempo real casan con el horario: 53 de 53 trenes en la comprobación del día.
  - Se dejan fuera los viajes con menos de dos paradas (187 de unos 35.000, casi todos de la C8b), porque no se pueden colocar en un recorrido. Si pasaran del 5 %, el GTFS se rechaza entero.
  - Renfe apunta algunos trenes nocturnos en el día siguiente (00:04 en vez de 24:04). Por eso el índice lleva los tramos de servicio de cada día, y la definición de horario de servicio de la spec se aclaró.
  - El Worker «mapa» se construye con `npm run deploy` (`build.sh`): página provisional más horario en `dist/`. El aviso diario comprueba que el horario tiene el día de hoy y cuenta los trenes del feed que no están en él.
  - `data.yml` se ejecuta cada día en GitHub desde el 11/11/2026: a 24/12/2026, 43 ejecuciones y todas correctas.

## 5. Recorridos sobre las vías reales · hecha (11/11/2026)

`tools/tracks`: grafo de vías de OSM con sus túneles, ajuste de cada trazado de Renfe, una polilínea por línea y sentido, y la posición de cada estación a lo largo de ella.

- **RF:** RF-8 (datos), RF-10.
- **Hecho cuando:** los tests con datos sintéticos están en verde; el test con datos reales comprueba que el recorrido de cada línea pasa por sus estaciones en orden y no se aparta de las vías; la C-1 tiene el tramo de dentro de la M-30.
- **Resultado (11/11/2026):** `workers/web/static/tracks.json` (338 KB, ODbL) con 22 recorridos (11 líneas × 2 sentidos; la C9 queda fuera) y 78 tramos de vía con sus líneas. Hallazgos: los trazados de Renfe cubren el recorrido habitual de cada línea, y entre el 1 % y el 8 % de los viajes de algunas líneas son variantes que van más allá (C1 desde Atocha, C2 a Fuente de la Mora, C7, C10); esos tramos no se pueden colocar y quedan para la tarea 7. **La C1 circula ahora Chamartín–T4, así que no tiene tramo dentro de la M-30**: el criterio original no aplica, y Carlos lo aprobó así el 11/11/2026. Renfe recorta curvas donde no hay vía (hasta ~380 m en la C5 al sur de Atocha); el recorrido sigue la vía. Los andenes de cada estación se eligen mirando el recorrido entero (Nuevos Ministerios tiene andenes de los túneles de Sol y de Recoletos).

## 6. La maqueta · hecha (11/11/2026)

`tools/basemap` y las teselas con tippecanoe (mapa y edificios con alturas), y en `web/` la primera versión con MapLibre: el estilo de `docs/design.md`, las vías, la cámara y el mensaje si no hay 3D. Se instala tippecanoe.

- **RF:** RF-5–RF-9, RF-35, RF-36, RF-37, RF-39.
- **Decisiones de diseño:** cómo se ven las vías y las líneas que comparten vía; los túneles; los tejadillos sueltos; el botón «Volver a la vista general». Se confirman en el móvil los nombres provisionales.
- **Hecho cuando:** la maqueta se ve en el Vivo Y28 sin pedir nada a servicios de mapas de terceros; está medido el peso de la primera carga (RNF-3) y apuntado en `docs/performance.md`; las decisiones están aprobadas y apuntadas.
- **Avance (11/11/2026):** 6.1 (teselas propias, 448 ficheros, 16,6 MB; vista general ~1,1 MB comprimida), 6.2 (web con MapLibre, cámara con límites, mensaje sin 3D) y 6.3 (decisiones de diseño: vía neutra con nombres de línea, túneles «fantasma» por encima de los edificios, tejadillos como losa translúcida, botón «Vista general» que aparece al moverse, nombres en placa invertida confirmados) hechos. Por el camino se corrigió el cálculo de alturas: las plantas de las torres inclinadas (Torres KIO) se descartaban. 6.4: primera carga medida en el Vivo Y28 y apuntada en `docs/performance.md` (1,22 MB tras comprimir las teselas; 3,3–4,1 s, con una medida de 15,2 s probablemente por la Wi-Fi, a confirmar en la tarea 10).

## 7. Lógica de los trenes · hecha (24/12/2026)

Las funciones puras `madrid`, `delays`, `placement`, `motion` y `tracking`, sin vista, con las instantáneas reales (de día, de madrugada y de la huelga) y con un caso construido para cada caso límite de la spec.

- **RF:** RF-10–RF-19, RF-27, RF-28, RF-38, RNF-7.
- **Hecho cuando:** todos los tests están en verde, incluidos: un tren que desaparece y vuelve, un retraso con desfase, posiciones hacia atrás, un hueco de Madrid, coordenadas congeladas, un estimado que llega a su destino y uno que se deja de seguir a los 10 min.
- **Resultado (24/12/2026):** los cinco módulos en `web/src/core/`, con tests sobre 30 min reales del 09/11/2026, sobre la huelga del 10/11/2026 (sin trenes hasta las 08:09, los primeros y pocos) y con casos construidos para el resto. Las muestras se cortan de la captura con `tools/fixtures/build_window.py`. Lo que se ha aprendido de los datos de Renfe:
  - **«IN_TRANSIT_TO X» es que el tren ya ha salido de X**, no que va hacia X. La próxima estación de la ficha (tarea 9) sale del viaje, no de ese campo. «INCOMING_AT» y «STOPPED_AT» traen las coordenadas de la propia estación.
  - **El trazado que Renfe asigna a los viajes de la C2, C3, C4 y C7, y a casi todos los de la C8a, es el del sentido contrario.** El recorrido se elige por el orden de las paradas.
  - **Los viajes que se salen de su trazado son menos de lo que parecía** (el 1–8 % de la tarea 5): de 2 a 5 al día dentro de la M-30 (C1 desde Atocha, C4 a Tres Cantos y C7 a Príncipe Pío), y otra línea los cubre todos.
  - **El 0,4 % de las posiciones contradice su propio mensaje**, a veces por kilómetros. Se ignoran.
  - **Retrasos imposibles:** corregido el día, un retraso de más de 4 h se da por no comunicado (una C8a del 09/11 traía −43.980 s).
  - **Trenes cancelados:** Renfe nunca les da posición. Si un tren desaparece y su viaje figura como cancelado, se desvanece en vez de avanzarlo. Si Renfe se salta sus últimas paradas, llega en la última que sí hace.
  - **Para la tarea 8:** quien pida las instantáneas tiene que avisar a `applySnapshot` (`resume`) al volver de segundo plano y siempre que se haya mostrado un aviso de los casos 1 a 3 de RF-26. Por sí solo únicamente detecta los cortes de más de 3 min entre instantáneas.
  - **Tope de 120 km/h (aprobado el 24/12/2026, RF-11):** Renfe adelanta el tren a la estación siguiente, y sin tope el 18 % de los movimientos dentro de la M-30 iba a más de 216 km/h. Con el tope queda el 2 %. El 17 % aún pasa de 120 km/h, porque el camino no cabe en los 60 s de máximo.

## 8. Trenes en la maqueta · hecha (25/12/2026)

El Web Worker que decodifica y aplica la lógica de la tarea 7, la capa de los trenes sobre el mapa, la petición a `/api/snapshot` cada 20 s con la pestaña visible, y las funciones `clock` y `status` con la línea de antigüedad y los avisos de estado.

- **RF:** RF-10–RF-17, RF-25–RF-30, RF-38.
- **Decisiones de diseño:** los trenes; cómo se distinguen los reales de los estimados; la línea de antigüedad y los avisos de estado.
- **Hecho cuando:** los tests de `clock` y `status` están en verde; los trenes se mueven en el Vivo Y28 con datos reales; los avisos de RF-26 se han visto uno a uno (sin red, con el feed viejo, de madrugada…); las decisiones están aprobadas y apuntadas.
- **Resultado (25/12/2026):** los trenes circulan por la maqueta con datos reales, visto por Carlos en el Vivo Y28 junto con los avisos. Los fps y la carga se miden en la tarea 10.
  - **Sin vista:** un Web Worker pide `/api/snapshot`, decodifica y sigue los trenes; `clock`, `status` y `live` son funciones puras con tests.
  - **Dibujo:** los trenes son un modelo 3D propio con WebGL sobre el mapa. deck.gl se probó y se quitó (ver el plan).
  - **Diseño:** once decisiones, todas en `docs/design.md`.
  - **Movimiento (25/12/2026, después de publicar):** la mitad de los trenes dibujados aún no había salido, y al abrir la web no se movía nada durante 20–50 s. Desde entonces no se dibujaban hasta 2 min antes de salir (con la v8 de la spec, RF-19, hasta que Renfe dice que han salido) y se parte de las posiciones de los 2 min anteriores (RF-40). Medido con datos en vivo desde que se abre la web: de 1 de 30 trenes en movimiento a 9 de 14.
  - **Para ver los avisos en local:** `?simular=` con `sin-red`, `perdida`, `retraso`, `noche`, `sin-trenes`, `perdidos` o `estimados` (`web/src/dev/simulation.ts`). Ese código no llega a la web publicada.

## 9. Ficha, avisos de Renfe y atribución · hecha (25/12/2026)

La función `card`, la ficha al tocar, el resumen al pasar el cursor, la elección entre varios trenes, el panel de avisos de Renfe y la atribución con la licencia.

También, un aviso de estado para cuando no se pueda cargar el horario (aprobado el 25/12/2026). Hoy la maqueta sale sin trenes y nada lo explica, porque RF-26 no contempla ese caso: primero se añade a la spec, con su texto y su lugar en la lista.

- **RF:** RF-20–RF-24, RF-31–RF-35.
- **Decisiones de diseño:** la ficha, el panel de avisos y su señal, y la atribución en el móvil.
- **Hecho cuando:** los tests de `card` y de los avisos están en verde; la ficha se mantiene al día y se cierra con su aviso; la duda sobre los trenes que no salen en el feed de viajes está resuelta con la captura (en una muestra de uno de cada diez ficheros, casi todos los trenes con posición salían también en el de viajes) y el texto de la ficha cerrado; `docs/credits.md` está al día; las decisiones están aprobadas y apuntadas.
- **Resultado (25/12/2026):**
  - **La duda, resuelta con la captura:** los 953 viajes con posición salen también en el feed de viajes; solo los cancelados no tienen posición. El feed ya no trae el retraso, y se calcula con la hora prevista en la próxima parada (RF-20).
  - **Trenes fantasma:** algunos viajes anunciados no salen nunca. Ya no se dibujan hasta que Renfe dice que han salido (RF-19).
  - **Diseño:** cinco decisiones, todas en `docs/design.md`: la ficha, el resumen al pasar el cursor, los trenes que están juntos, los avisos y las fuentes.
  - **Para verlo en local:** `?simular=` admite también `dia`, `sin-horario`, `sin-avisos` y `avisos-perdidos`.
  - El enlace a los pasos del repositorio (RF-35) se añadió el 29/12/2026, al hacerlo público.

## 10. Medidas y cierre · hecha (29/12/2026)

Rendimiento y carga en el Vivo Y28, navegadores, 24 h de ingesta, frescura y uso real frente al previsto. El reviewer valida la versión RF por RF.

- **RF:** RNF-1–RNF-4, RNF-9 y los criterios de finalización.
- **Cambio aprobado (25/12/2026):** los fps (RNF-2) se miden con la hora punta grabada del lunes 09/11/2026, de 17:00 a 20:00, en vez de esperar a un laborable. `docs/performance.md` dirá que la medida es con datos grabados.
- **Hecho cuando:** RNF-2 y RNF-3 están medidos y apuntados en `docs/performance.md`; el resumen de 24 h cumple los criterios; RNF-4 está comprobado; el uso real está comparado con el plan; la revisión de QA no deja nada pendiente. El push y la publicación los hace Carlos.
- **Resultado:**
  - **Vivo Y28:** 46,6 fps de mediana y 27 en el peor segundo, con la hora punta grabada. Para llegar ahí se aligeraron los edificios de los niveles 11 y 12. La carga con trenes tarda 3,8 s y ocupa 1,50 MB (una medida). Todo en [docs/performance.md](../../performance.md).
  - **24 h de ingesta (26/12):** 4.320 de 4.320 intentos, 0 fallos propios y todas las comprobaciones de frescura por debajo de 60 s. El uso real está comparado en el [plan](plan.md#uso-real-26122026-el-primer-día-completo-con-las-posiciones-recientes).
  - **Navegadores:** Chrome en el Vivo y en Windows. Firefox y Safari, sin probar.
  - **QA:** cuatro fallos, corregidos: la maqueta vacía con el horario caducado, dos avisos que salían o se iban a destiempo y los pasos del README.
  - **Limitación conocida:** si hay horario pero ningún tren de Renfe casa con él, la maqueta queda vacía sin aviso en pantalla. El aviso diario de salud sí lo cuenta.
  - **Repositorio público** desde el 29/12/2026, con el enlace en la hoja «Fuentes y privacidad» (RF-35).
