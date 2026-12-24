# Viabilidad de la maqueta (spec 001)

> **Borrador provisional (10/11/2026).** Las cifras de Renfe salen del lunes 09/11/2026, de 09:24 a medianoche: 14,6 h de servicio, con la punta de la tarde. El martes 10/11 se capturó, pero queda fuera de las cifras porque hubo huelga de maquinistas (ver «Días de huelga»). Falta la punta de la mañana: estaba prevista para el viernes 13/11/2026, pero no se llegó a capturar y sigue pendiente (nota del 24/12/2026). Todas las cifras se reproducen con [notebooks/001-viability.ipynb](../notebooks/001-viability.ipynb).

Este documento responde a tres preguntas antes de empezar la v1: si el feed de Renfe cabe en la ingesta gratuita y es fiable, si la EMT da posiciones de autobuses, y si una escena 3D con edificios y trenes va fluida en un móvil de gama de entrada a media. Detalle de cada pregunta en la [spec](specs/001-viabilidad/spec.md).

## Veredictos

| Pieza | Veredicto | Cifra | Umbral |
|---|---|---|---|
| Tamaño | **Sí** | 17,0 KiB por actualización (posiciones + viajes de toda España, comprimido); solo Madrid, 2,3 KiB | ≤ 200 KB |
| Frecuencia | **Sí** | publicación cada 20 s (mediana; p95 de 25 s) | ≤ 60 s |
| Huecos | **Sí** *(provisional)* | 1,2 % del servicio capturado | ≤ 5 % |
| Posiciones en la vía | **Sí** | 100 % a menos de 1 m del trazado de Renfe | ≥ 95 % a ≤ 50 m |
| CPU de la ingesta | **Sí** *(falta confirmarlo desplegado)* | tiempo de reloj (cota superior de la CPU): en frío, p95 0,87 ms y máximo 1,2 ms; en caliente, máximo 2,9 ms | con margen ×2: p95 ≤ 7 ms y máximo ≤ 10 ms |
| EMT | **No** (toda la red) | solo hay posiciones a través de las llegadas a parada; toda la red pide unas 3.200 peticiones por instantánea y la cuota da unas 14 por minuto | posiciones, cuota y licencia |
| 3D en el móvil | **No** con la escena completa; **sí** a ×1,5 (variante de RF-36) | completa: 36,2 fps de mediana, pero peor segundo de 19–20; a ×1,5: 41,7 fps y peor segundo de 29 | ≥ 30 fps y peor segundo ≥ 24 |

## Pregunta 1: Renfe

### Lo que se mide bien
- **Tamaño.** El feed de toda España ocupa unos 30 KB (posiciones), 25 KB (viajes) y 48 KB (avisos) por instantánea. La parte de Madrid es unos 6, 5 y 3 KB. Comprimido, un visitante descarga como mucho 17,0 KiB por actualización: posiciones y viajes de toda España, porque la ingesta guarda los feeds tal cual. Como referencia, una instantánea solo de Madrid comprimida ocuparía 2,3 KiB como mucho (banco de la ingesta, 500 ciclos). Sobre esos mismos ciclos, el banco da un máximo de 16,7 KiB por actualización; la cifra de la tabla es la del notebook, sobre toda la captura.
- **Frecuencia.** Renfe publica cada 20 s, como declara, en los tres feeds y en todas las franjas capturadas. Ninguna marca de tiempo ha ido hacia atrás.
- **Posiciones.** Renfe ya coloca cada tren sobre el trazado de su línea en el GTFS estático: el 100 % de 176.517 posiciones queda a menos de 1 m. No son coordenadas GPS en bruto.
- **CPU.** La ingesta no decodifica los feeds (ver la arquitectura), y comprobar la cabecera y preparar el guardado cuesta menos de 1 ms en frío.
  - **Las cifras son tiempo de reloj, no CPU de hilo.** En el portátil, el reloj de CPU de hilo avanza a saltos de unos 4 ms: cada medida da 0 o un salto entero (en frío, mediana 0 y p95 4,05 ms). Con el margen ×2, ese p95 serían 8,1 ms, por encima de 7, pero es un salto del reloj y no trabajo real. Como el trabajo es de un solo hilo y no espera a nada, su CPU no puede superar su tiempo de reloj, así que el tiempo de reloj se usa como cota superior.
  - **En frío** se midieron 15 arranques de proceso sobre los 5 ciclos más grandes, no los 500 ciclos; en caliente sí se recorrieron los 500.
  - **El portátil no es Cloudflare.** Los Workers corren en V8 como Node, pero en otros procesadores y con su propia forma de contar la CPU. El margen ×2 cubre una máquina más lenta, no un modelo de cálculo distinto. La cifra válida será la que den los registros de Cloudflare al desplegar.
- **Instantánea en el servidor (descartada).** Generar la instantánea de Madrid en el servidor costaba ~15 ms en frío, por encima del límite de 10 ms, y por eso se descartó ([investigación de Cloudflare](specs/001-viabilidad/research-cloudflare.md)).

### Lo que hay que tener en cuenta en la v1
- **Huecos de Madrid.** A veces el feed sigue publicándose, pero sin ningún tren de Madrid, durante 10–33 s: 38 veces en 14,6 h, repartidas a lo largo del día. La cabecera avanza con normalidad, así que solo se detecta mirando el contenido. Solución: el último estado válido (ver la arquitectura).
- **Trenes que desaparecen a mitad de viaje.** 377 veces en 14,6 h, un tren concreto desaparece del feed entre 3 y 30 min (mediana de 4,7 min) y vuelve siempre con el mismo viaje. El patrón de la mañana se confirma durante todo el día: el 83 % son de la C3, la C4a y la C4b, y el 78 % se pierden yendo hacia Atocha, Villaverde Bajo o Ciempozuelos. Solución: mantenerlos y avanzarlos por su trazado como **estimados**, nunca hacerlos desaparecer sin avisar.
- **Las coordenadas se renuevan menos que la marca de tiempo.** El tren renueva su marca de tiempo cada 20 s, pero sus coordenadas cambian cada 40 s de mediana, y el 10 % de las veces tarda más de 3,5 min. La frescura visible debe medirse por el cambio de coordenadas.
- **Trazados de Renfe frente a las vías reales.** Dentro de la M-30, los trazados de Renfe están a 1,9 m de mediana de las vías de OpenStreetMap, pero con un p95 de 42 m y hasta 258 m en la C5. Sin corrección, los trenes se verían fuera de las vías en algunos tramos.
- **Días de huelga.** El martes 10/11 (huelga de maquinistas de 24 h) el feed siguió publicándose cada 20 s, pero sin ningún tren desde las 00:00 hasta las 08:09, y luego con entre la mitad y un tercio de los trenes de un lunes (35 a las 8 y 23 a las 9, frente a unos 70). El propio feed de avisos lo anunciaba (18 de sus 149 avisos). La web tiene que distinguir «no hay trenes porque no circulan» de «no llegan datos», y enseñar el aviso.
- **Retrasos con un día de error.** Algunos retrasos llegan con 24 h de desfase (−86280 s). Se corrigen llevándolos al intervalo de ±12 h.

## Pregunta 2: EMT

- La API de MobilityLabs **no tiene posiciones de toda la red**. Cada consulta a una parada devuelve los 2 próximos autobuses de cada línea, con su posición, su número y su distancia.
- Ver todos los autobuses de una línea cuesta unas 14 peticiones por actualización (medido en las líneas 27 y 34). Toda la red, 229 líneas, serían unas **3.200 peticiones por instantánea**.
- Con la cuota de la cuenta (20.000 al día, unas 14 por minuto), caben 0 líneas con una actualización por minuto, 1 línea cada 2 min o 4 líneas cada 5 min.
- **La app se aprobó después del análisis (nota del 24/12/2026).** Las cifras de arriba usan la cuota de la cuenta, porque entonces la app estaba pendiente de moderación. Ya funciona, con 250.000 peticiones al día.
- **La aprobación no cambia el veredicto.** Son unas 173 peticiones por minuto, 18 veces menos de lo que pide toda la red cada minuto. Sí caben más líneas sueltas: entre 9 y 12 con una actualización por minuto.
- La EMT envía posiciones GTFS-RT de toda la red a Google Maps, pero ese feed no es público.
- Las condiciones de uso permiten copiar los datos en servidores propios y difundirlos, con la atribución "Powered by EMT de Madrid". No hablan de caché ni de republicar en tiempo real, y la licencia del catálogo es ambigua, así que una instantánea pública parece permitida, pero no está confirmado.
- **Conclusión:** no hay autobuses en la v1. Más adelante, cualquiera de estas opciones o una mezcla: unas pocas líneas reales, toda la red **estimada** por horario (GTFS estático del CRTM) o pedir a la EMT acceso a su feed cuando haya una versión pública que enseñar.

Detalle en la [investigación de la EMT](specs/001-viabilidad/research-emt.md).

## Pregunta 3: escena 3D en el Vivo Y28

- Escena: edificios en 3D de OpenFreeMap, 100 trenes de prueba y la decodificación real de los feeds de Renfe en segundo plano cada 20 s.
- **Veredicto según RF-35: no.** A la resolución nativa (×1,875), la media llega (36–42 fps), pero hay tirones de hasta 19 fps en vistas amplias con muchos edificios y mientras carga el mapa.
- **Variantes más ligeras (RF-36):** a ×1,5 y a ×1 se cumple el objetivo, con 41–42 fps de media y el peor segundo entre 26 y 32. Es decir, el móvil llega si se limita la resolución, y la v1 se diseña así (ver la arquitectura).
- Decodificar los trenes de Madrid cuesta en el móvil unos 45 ms (hasta 49), y 422 ms la primera vez tras recargar. Como va en un Web Worker, no frena el dibujo.
- **Lo que se midió no es exactamente la escena de RF-32.** El mapa deja moverse por un rectángulo más amplio que la M-30, y varias sesiones se hicieron fuera de ella. Los 100 trenes se reparten por los trazados completos de las líneas, que llegan hasta Guadalajara o Aranjuez, así que dentro de ese rectángulo hay de media unos 31.

Detalle en [docs/performance.md](performance.md).

## Arquitectura de la v1

> **Qué cambió después (nota del 24/12/2026).** Esta sección se queda como se escribió antes de empezar la v1. Al diseñarla y desplegarla cambiaron cuatro cosas, explicadas en el [plan de la spec 002](specs/002-v1-cercanias/plan.md):
> - **D1 en vez de R2.** R2 exige una tarjeta y no tiene tope de gasto; D1 da error al pasar del límite, pero no cobra. Los visitantes leen la instantánea a través del Worker de la web (decisiones D2 y D4).
> - **Tres Workers de ingesta en vez de uno.** Cada uno hace una descarga por minuto, en un segundo distinto (:02, :22 y :42), y así los datos se renuevan cada 20 s. Con las tres descargas en una sola ejecución se pasaba de los 10 ms de CPU (decisión D1). Medido ya en Cloudflare: ~6 ms de mediana.
> - **Teselas propias en vez de OpenFreeMap.** El mapa y los edificios se generan con tippecanoe, recortados a la M-30, y se sirven desde la propia web (decisión D5).
> - **Recorridos encajados en las vías de OpenStreetMap.** Sus relaciones de ruta están incompletas, así que cada trazado de Renfe se ajusta sobre el grafo de vías (decisión D6).

```
Renfe GTFS-RT ──► Worker programado (cada minuto, plan gratuito)
                    · descarga los 3 feeds
                    · comprueba solo la cabecera (legible, avanza, no está en el futuro)
                    · guarda los bytes tal cual en R2 + un índice pequeño
                         │
                         ▼
                   R2 (lectura pública con caché) ◄── visitantes (nunca leen de Renfe)
                         │
                         ▼
Navegador ── Web Worker: decodifica, filtra Madrid, corrige retrasos,
             último estado válido, coloca y estima los trenes sobre las vías
          ── MapLibre 5 + deck.gl 9.4: mapa de OpenFreeMap, edificios en 3D, trenes
```

- **Ingesta sin decodificar.** El Worker no decodifica. Así su CPU no depende del tamaño del feed ni del arranque en frío. Pendiente: confirmar la CPU real en los registros de Cloudflare al desplegar.
- **Lectura directa de R2 con caché**, no a través del Worker, para no gastar sus 100.000 peticiones diarias en los visitantes. Pendiente: confirmar cómo afecta la caché a las operaciones de clase B de R2.
- **Último estado válido.** Ante un hueco del feed o de Madrid, se mantiene la última instantánea buena:
  - hasta 3 min, sin aviso;
  - desde 3 min, "datos con retraso", con los trenes congelados en gris;
  - a los 10 min, "Conexión perdida con Renfe".
- **Trenes sobre las vías reales.** El recorrido de cada línea será su relación de ruta de OpenStreetMap. La posición de Renfe se traslada como fracción recorrida entre dos estaciones (referenciación lineal).
- **Trenes que desaparecen a mitad de viaje:** se mantienen y se avanzan por su recorrido, marcados como estimados.
- **Resolución adaptativa** en móviles, con ×1,5 como tope, bajando a ×1 cuando hay tirones, y cambiando solo con la cámara quieta.
- **Tareas pesadas en GitHub Actions:** descargar el GTFS estático y preparar los recorridos de OpenStreetMap y las tablas de referenciación lineal.
- **Por decidir en la v1:** dónde se aloja la web, y si el Worker hace varias descargas por ejecución (por ejemplo, cada 20 s dentro del mismo minuto) para no añadir hasta un minuto de retraso.

## Limitaciones de este análisis

- **Captura provisional:** un lunes de 09:24 a medianoche (14,6 h de servicio, con la punta de la tarde). Falta la punta de la mañana: la del martes 10/11 no sirve por la huelga, y el 11 (huelga general) y el 12 (paros de 6:20 a 9:20) tampoco. Se iba a repetir el viernes 13/11/2026, pero no se hizo. Sigue pendiente, para un laborable sin huelga ni vacaciones.
- **La madrugada capturada es la del día de huelga.** Fuera del horario de servicio el feed es solo una cabecera, sin trenes. Es lo esperable, pero con huelga no se puede saber cómo terminan y empiezan normalmente los últimos y primeros trenes.
- **La CPU se ha medido en un portátil** (i7-13620H), no en Cloudflare, con tiempo de reloj como cota superior y solo 15 arranques en frío. Se aplica un margen ×2.
- **Las medidas del móvil se hicieron a mano**, recorriendo zonas distintas en cada sesión, y la comparación entre resoluciones no está del todo controlada. En la v1 se usará un recorrido de cámara automático y fijo.
- **Condiciones del móvil anotadas a medias:** la batería estaba en torno al 60 % según recuerda Carlos, pero no se anotó en cada sesión. En las variantes, la decodificación estaba en marcha (la escena siempre la arranca), pero no se apuntaron sus tiempos. El tiempo hasta el primer tren se midió tras recargar, sin vaciar la caché.
- **La escena medida no es exactamente la de RF-32:** había unos 31 trenes de media en la zona navegable, no 100, y el área recorrida iba más allá de la M-30. La v1 tendrá que volver a medir con sus trenes reales dentro de la M-30.
- **El peso descargado de la escena no se ha podido medir:** las teselas de OpenFreeMap no exponen su tamaño a la página.
- **La cuota de la EMT** usada en el veredicto es la de la cuenta personal. La de la app aprobada se comprobó después, el 24/12/2026: 250.000 peticiones al día.
- **El coste por línea de la EMT sale de solo 2 líneas** (27 y 34), y cambia con la hora: la 27 pedía unas 18 peticiones en el sondeo del 24/12/2026. Otras líneas pueden necesitar más o menos paradas, así que las 3.200 peticiones para toda la red son una estimación.
- **Las ausencias de trenes** se han medido en un solo día. El patrón (C3/C4, Atocha–Villaverde Bajo) se mantiene de mañana a noche, pero falta verlo en otro día.
