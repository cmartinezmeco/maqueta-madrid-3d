# Viabilidad de la maqueta (spec 001)

> **Borrador provisional (09/11/2026).** Las cifras de Renfe salen de las primeras 2,3 h de captura (lunes por la mañana, casi todo en hora valle). Se actualizarán con la captura completa (día laborable, noche y punta de la mañana del martes 10/11/2026). Todas las cifras se reproducen con [notebooks/001-viability.ipynb](../notebooks/001-viability.ipynb).

Este documento responde a tres preguntas antes de empezar la v1: si el feed de Renfe cabe en la ingesta gratuita y es fiable, si la EMT da posiciones de autobuses, y si una escena 3D con edificios y trenes va fluida en un móvil de gama de entrada a media. Detalle de cada pregunta en la [spec](specs/001-viabilidad/spec.md).

## Veredictos

| Pieza | Veredicto | Cifra | Umbral |
|---|---|---|---|
| Tamaño | **Sí** | 16,6 KB por actualización (posiciones + viajes, comprimido) | ≤ 200 KB |
| Frecuencia | **Sí** | publicación cada 20 s (mediana; p95 de 22 s) | ≤ 60 s |
| Huecos | **Sí** *(provisional)* | 0,9 % del servicio capturado | ≤ 5 % |
| Posiciones en la vía | **Sí** | 100 % a menos de 1 m del trazado de Renfe | ≥ 95 % a ≤ 50 m |
| CPU de la ingesta | **Sí** *(falta confirmarlo desplegado)* | en frío: p95 0,87 ms, máximo 1,2 ms; en caliente: máximo 2,9 ms | con margen ×2: p95 ≤ 7 ms y máximo ≤ 10 ms |
| EMT | **No** (toda la red) | solo hay posiciones a través de las llegadas a parada; con la cuota caben 0 de 229 líneas por minuto | posiciones, cuota y licencia |
| 3D en el móvil | **Sí, con resolución limitada** | a ×1,5: 41,7 fps de mediana y peor segundo de 29 | ≥ 30 fps y peor segundo ≥ 24 |

## Pregunta 1: Renfe

### Lo que se mide bien
- **Tamaño.** El feed de toda España ocupa unos 30 KB (posiciones), 25 KB (viajes) y 48 KB (avisos) por instantánea. La parte de Madrid es unos 6, 5 y 3 KB. Comprimido, un visitante descarga como mucho 16,6 KB por actualización.
- **Frecuencia.** Renfe publica cada 20 s, como declara, en los tres feeds y en todas las franjas capturadas. Ninguna marca de tiempo ha ido hacia atrás.
- **Posiciones.** Renfe ya coloca cada tren sobre el trazado de su línea en el GTFS estático: el 100 % de 28.939 posiciones queda a menos de 1 m. No son coordenadas GPS en bruto.
- **CPU.** La ingesta no decodifica los feeds (ver la arquitectura), y comprobar la cabecera y preparar el guardado cuesta menos de 1 ms en frío. Generar la instantánea de Madrid en el servidor costaba ~15 ms en frío, por encima del límite de 10 ms, y por eso se descartó ([investigación de Cloudflare](specs/001-viabilidad/research-cloudflare.md)).

### Lo que hay que tener en cuenta en la v1
- **Huecos de Madrid.** A veces el feed sigue publicándose, pero sin ningún tren de Madrid, durante 10–30 s: 4 veces en 2,3 h. La cabecera avanza con normalidad, así que solo se detecta mirando el contenido. Solución: el último estado válido (ver la arquitectura).
- **Trenes que desaparecen a mitad de viaje.** 54 veces en 2,3 h, un tren concreto desaparece del feed entre 3 y 30 min (mediana de 4,7 min) y vuelve con el mismo viaje. Casi todos son de la C3, la C4a y la C4b, entre Atocha y Villaverde Bajo y hacia Ciempozuelos. Solución: mantenerlos y avanzarlos por su trazado como **estimados**, nunca hacerlos desaparecer sin avisar.
- **Las coordenadas se renuevan menos que la marca de tiempo.** El tren renueva su marca de tiempo cada 20 s, pero sus coordenadas cambian cada 40 s de mediana, y el 10 % de las veces tarda más de 3,5 min. La frescura visible debe medirse por el cambio de coordenadas.
- **Trazados de Renfe frente a las vías reales.** Dentro de la M-30, los trazados de Renfe están a 1,9 m de mediana de las vías de OpenStreetMap, pero con un p95 de 42 m y hasta 258 m en la C5. Sin corrección, los trenes se verían fuera de las vías en algunos tramos.
- **Retrasos con un día de error.** Algunos retrasos llegan con 24 h de desfase (−86280 s). Se corrigen llevándolos al intervalo de ±12 h.

## Pregunta 2: EMT

- La API de MobilityLabs **no tiene posiciones de toda la red**. Cada consulta a una parada devuelve los 2 próximos autobuses de cada línea, con su posición, su número y su distancia.
- Ver todos los autobuses de una línea cuesta unas 14 peticiones por actualización. Con la cuota de la cuenta (20.000 al día), caben 0 líneas con una actualización por minuto, 1 línea cada 2 min o 4 líneas cada 5 min. Una app aprobada tendría más cuota (pendiente de moderación).
- La EMT envía posiciones GTFS-RT de toda la red a Google Maps, pero ese feed no es público.
- Las condiciones de uso permiten copiar y difundir los datos, con la atribución "Powered by EMT de Madrid".
- **Conclusión:** no hay autobuses en la v1. Más adelante, cualquiera de estas opciones o una mezcla: unas pocas líneas reales, toda la red **estimada** por horario (GTFS estático del CRTM) o pedir a la EMT acceso a su feed cuando haya una versión pública que enseñar.

Detalle en la [investigación de la EMT](specs/001-viabilidad/research-emt.md).

## Pregunta 3: escena 3D en el Vivo Y28

- Escena: edificios en 3D de OpenFreeMap, 100 trenes de prueba y la decodificación real de los feeds de Renfe en segundo plano cada 20 s.
- A la resolución nativa (×1,875), la media llega (36–42 fps), pero hay tirones de hasta 19 fps en vistas amplias con muchos edificios y mientras carga el mapa.
- A ×1,5 y a ×1 se cumple el objetivo: 41–42 fps de media, con el peor segundo entre 26 y 32.
- Decodificar los trenes de Madrid cuesta en el móvil unos 20–50 ms, y unos 420 ms la primera vez. Como va en un Web Worker, no frena el dibujo.

Detalle en [docs/performance.md](performance.md).

## Arquitectura de la v1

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

- **Captura provisional:** 2,3 h de un lunes por la mañana. Faltan la noche y la punta de la mañana (pendiente del martes 10/11/2026). Se evitaron el 11 y el 12 de noviembre por la huelga y los paros anunciados en el propio feed de avisos.
- **La CPU se ha medido en un portátil** (i7-13620H), no en Cloudflare. Se aplica un margen ×2.
- **Las medidas del móvil se hicieron a mano**, recorriendo zonas distintas en cada sesión, y la comparación entre resoluciones no está del todo controlada. En la v1 se usará un recorrido de cámara automático y fijo.
- **El peso descargado de la escena no se ha podido medir:** las teselas de OpenFreeMap no exponen su tamaño a la página.
- **La cuota de la EMT** es la de la cuenta personal; la de una app aprobada no se ha podido comprobar.
- **Las ausencias de trenes** se han medido en una sola mañana; su patrón (C3/C4, Atocha–Villaverde Bajo) hay que confirmarlo con la captura completa.
