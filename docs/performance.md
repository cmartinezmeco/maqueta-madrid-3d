# Rendimiento

Mediciones en dispositivos reales, con fecha y versión, para comparar entre versiones.

## Spec 001 · Escena 3D de prueba (09/11/2026)

**Dispositivo:** Vivo Y28, Chrome para Android, pantalla de 384×723 px CSS a ×1,875. Ahorro de batería desactivado. Batería en torno al 60 % (por encima del 50 %, según recuerda Carlos; no se anotó en cada sesión). Conectado por Wi-Fi a la escena servida desde el portátil.

**Escena:** MapLibre GL 5.24 + deck.gl 9.4. Mapa base y edificios en 3D de OpenFreeMap (estilo "liberty"), 100 trenes de prueba sobre los trazados de Renfe, y un Web Worker que decodifica un ciclo real de feeds de Renfe cada 20 s. El Worker arranca siempre, también en las variantes.

**Área y trenes visibles:** el mapa deja moverse por un rectángulo que contiene la M-30 (de −3,76 a −3,62 de longitud y de 40,35 a 40,50 de latitud), algo más amplio que ella, y varias sesiones se hicieron fuera de la M-30. Los 100 trenes se reparten por los trazados completos de las 13 líneas, que llegan hasta Guadalajara o Aranjuez, así que dentro del rectángulo hay de media unos 31 (calculado con la parte de cada trazado que cae dentro).

**Sesión:** 15 s moviendo la cámara (arrastrar, girar, acercar y alejar).

### Escena completa (resolución ×1,875, edificios, 100 trenes)

| Sesión | fps medio | Peor tramo de 1 s | Memoria JS | Decodificación (mediana / máx.) | Notas |
|---|---|---|---|---|---|
| 1 (11:17) | 36,2 | 19 | 141 MB | 46 / 49 ms | vista general del centro |
| 2 (11:18) | 31,7 | 20 | 141 MB | 44 / 49 ms | sin recargar; Atocha |
| 3 (11:22) | 42,8 | 20 | 104 MB | 97 / 422 ms | tras recargar; cámara muy cerca, fuera de las vías |

- Mediana del fps medio: **36,2** (objetivo ≥ 30: cumple).
- Peor tramo de 1 s: **19–20** en las tres (objetivo ≥ 24: no cumple). **Veredicto: no.**
- La primera decodificación tras recargar costó 422 ms (JIT en frío), y por eso la mediana de la sesión 3 sube a 97 ms. Sin recargar, la mediana es de 44–46 ms, con un máximo de 49. Va en un hilo aparte, así que no bloquea el dibujo.
- Tiempo hasta el primer tren: 9,4 s y 31,2 s (tras recargar, sin vaciar la caché). Incluye la carga del mapa base desde internet. En las variantes no se anotó.
- Peso descargado: **no medible** con este método, porque las teselas de OpenFreeMap no exponen su tamaño a la página (cabecera `Timing-Allow-Origin`).

### Variante ligera: resolución ×1 (`?dpr=1`), edificios, 100 trenes (RF-36)

| Sesión | fps medio | Peor tramo de 1 s | Memoria JS | Notas |
|---|---|---|---|---|
| 1 (11:25) | 41,2 | 28 | 125 MB | Puente de Vallecas |
| 2 (11:26) | 44,1 | 31 | 125 MB | sin recargar; Arturo Soria |
| 3 (11:26) | 41,0 | 26 | 125 MB | sin recargar; Pueblo Nuevo |

- Mediana del fps medio: **41,2** (cumple ≥ 30). Peor tramo de 1 s: **26–31** (cumple ≥ 24). **Esta variante cumple.**
- La decodificación estaba en marcha, pero sus tiempos no se apuntaron en estas tablas.
- Frente a la escena a resolución nativa: unos +5 fps de media y unos +8 en el peor tramo. Dibujar unas 3,5 veces menos píxeles elimina los tirones.
- Limitaciones: las tres sesiones se hicieron sin recargar la página entre ellas, y la cámara se movió por barrios fuera del centro (también con muchos edificios).

### Variante intermedia: resolución ×1,5 (`?dpr=1.5`), edificios, 100 trenes

| Sesión | fps medio | Peor tramo de 1 s | Memoria JS | Notas |
|---|---|---|---|---|
| 1 (11:30) | 41,7 | 32 | 125 MB | Pirámides |
| 2 (11:31) | 40,5 | 29 | 125 MB | sin recargar; Cementerio Sur, A-42 |
| 3 (11:31) | 45,6 | 29 | 125 MB | sin recargar; Plaza del Carmen (centro) |

- Mediana del fps medio: **41,7**. Peor tramo de 1 s: **29–32**. **Esta variante cumple.** Visualmente, claramente más nítida que ×1.
- **Posible sesgo:** las sesiones a resolución nativa fueron las primeras tras abrir la página (mapa aún cargándose); las de ×1 y ×1,5, posteriores y sin recargar, con buena parte del mapa en caché. Pendiente: repetir la resolución nativa con la caché caliente para separar ambos efectos.

### Resolución nativa (×1,875) con la caché caliente

Para separar el efecto de la carga del mapa del de la resolución: sin recargar entre sesiones, con el mapa ya en caché.

| Sesión | fps medio | Peor tramo de 1 s | Memoria JS | Notas |
|---|---|---|---|---|
| 1 (11:34) | 46,8 | 30 | 215 MB | Retiro, pocos edificios |
| 2 (11:34) | 42,2 | 19 | 215 MB | Pueblo Nuevo, vista amplia con muchísimos edificios |
| 3 (11:34) | 39,3 | 29 | 215 MB | Príncipe Pío, vista amplia |

- Mediana del fps medio: **42,2**. El peor tramo de 1 s cae a **19** en una de las tres. **Veredicto: no.**
- La carga inicial del mapa empeoraba las primeras sesiones, pero no lo explica todo: con la caché caliente, la resolución nativa sigue cayendo en vistas amplias con muchos edificios. En esa misma zona, a ×1, el peor tramo fue 26.
- La memoria JS sube a 215 MB a resolución nativa, frente a 125 MB a ×1 y ×1,5.

### Conclusión

- **Veredicto de la pregunta 3 (RF-35): no** con la escena completa. A la resolución nativa (×1,875), el Vivo Y28 cae por debajo de 24 fps en vistas amplias con muchos edificios y al cargar el mapa.
- **Hasta dónde llega (RF-36):** a ×1 y a ×1,5, con los mismos edificios, trenes y decodificación, se mantiene por encima de 30 fps de media y sin bajar de 24 en el peor segundo.
- **Para la v1:** resolución adaptativa, con ×1,5 como tope en móviles y bajando a ×1 cuando el peor tramo de fps cae. El cambio se hace con la cámara quieta y con margen entre bajar y subir, para que no oscile. Además, hay que cuidar la carga inicial del mapa.
- **Limitación de este análisis:** cada sesión recorrió zonas distintas, así que la comparación entre resoluciones no está del todo controlada. En la v1, las medidas de rendimiento usarán un recorrido de cámara automático y fijo.

## Spec 002 · Primera carga de la maqueta, sin trenes (11/11/2026)

**Dispositivo:** Vivo Y28, Chrome para Android, por Wi-Fi, pestaña de incógnito (caché vacía). Web publicada en `mapa.maquetamadrid3d.workers.dev` con las teselas propias recortadas a la M-30 (zoom 11 a 16).

**Método:** `?medir=1`. Al terminar el primer dibujo completo de la maqueta, la página muestra el tiempo desde el inicio de la navegación y los bytes transferidos por la red, contados con la API de rendimiento del propio navegador. No se envía nada. En este modo las teselas se piden desde la página y no desde los hilos de MapLibre, para que la medida las vea; el efecto en el tiempo es mínimo.

**Aún sin trenes:** RNF-3 habla de «la maqueta con sus trenes». Esta es la maqueta sola; se repetirá con trenes en la tarea 10.

| Medida | Tiempo hasta ver la maqueta | Descargado | Peticiones | Notas |
|---|---|---|---|---|
| 1 | 2,9 s | 0,00 MB | 8 | todo de la caché (no cuenta como caché vacía) |
| 2 | 3,5 s | 2,43 MB | 8 | web 0,29 MB · teselas 2,14 MB |
| 3 | 3,2 s | 2,43 MB | 8 | web 0,29 MB · teselas 2,14 MB |

- Con la caché vacía: **3,2–3,5 s** (objetivo ≤ 5 s: cumple) y **2,43 MB** (objetivo ≤ 5 MB: cumple).
- Ningún fichero de otros sitios (RF-9).
- **Las teselas viajaban sin comprimir:** Cloudflare no conoce la extensión `.pbf`, las servía sin tipo de contenido y no las comprimía. Se corrige dándoles el tipo `application/x-protobuf` en `_headers`; sin comprimir pesan 2,14 MB, y comprimidas deberían quedar en torno a 1,1 MB. Se vuelve a medir tras desplegarlo.

**Tras comprimir las teselas** (mismas condiciones, 22:04–22:05):

| Medida | Tiempo hasta ver la maqueta | Descargado | Peticiones | Notas |
|---|---|---|---|---|
| 4 | 4,1 s | 1,22 MB | 8 | web 0,29 MB · teselas 0,92 MB |
| 5 | 15,2 s | 1,22 MB | 8 | mismos bytes; probablemente la Wi-Fi (sin confirmar) |
| 6 | 3,3 s | 1,22 MB | 8 | |

- Descargado: **1,22 MB**, la mitad que antes (objetivo ≤ 5 MB: cumple con margen para los trenes y el horario).
- Tiempo: **3,3 y 4,1 s** cumplen; **15,2 s** no. Los bytes son idénticos en las tres, así que no se debe a descargar más. Carlos cree que fue la Wi-Fi, pero el método no permitía saberlo. Desde ahora `?medir=1` reparte el tiempo entre la red (hasta que termina la última descarga) y el dibujo, para confirmarlo si vuelve a pasar.
- **Veredicto provisional de RNF-3 para la maqueta sola:** cumple el peso; el tiempo cumple en 5 de 6 medidas, con una lenta sin explicar. Se vuelve a medir, ya con trenes y con el reparto del tiempo, en la tarea 10.

## Spec 002 · Fluidez con trenes (25/12/2026)

**Datos grabados, no en directo.** La medida usa la hora punta del lunes 09/11/2026 que capturó el proyecto, desde las 18:50:45, el tramo con más trenes dentro de la maqueta. Son trenes reales de Renfe y el código es el que se publica, servido desde el portátil con `tools/replay/replay.sh`. La grabación no se publica.

**Dispositivo:** Vivo Y28, Chrome para Android, por Wi-Fi, 384×667 px CSS a ×1,5. Navegador cerrado entre sesiones, caché llena y sin tocar la pantalla. Se pidió batería por encima del 50 % y sin ahorro de energía; el porcentaje exacto no se anotó.

**Método:** `?medir=fps`. La cámara hace sola un recorrido fijo de 15 s: vista general, Sol, Atocha, Nuevos Ministerios, Chamartín y vuelta.

| Sesión | fps medio | Peor segundo | Pausa más larga | Trenes de media |
|---|---|---|---|---|
| 1 (19:49) | 47,1 | 32 | 102 ms | 18,2 |
| 2 (19:50) | 46,4 | 27 | 174 ms | 18,3 |
| 3 (19:54) | 46,6 | 31 | 136 ms | 18,2 |

- Mediana del fps medio: **46,6** (objetivo ≥ 30: cumple). Peor segundo: **27–32** (objetivo ≥ 24: cumple). **Veredicto de RNF-2: cumple.**

### Lo que hubo que arreglar

La primera versión medida no cumplía: 44,2, 43,8, 41,0 y 45,5 fps de media, pero 26, 28, **23** y 28 en el peor segundo, siempre al arrancar desde la vista general. Para encontrar la causa se repitió ese primer segundo con varios cambios (media de 3 repeticiones):

| Variante | fps en el primer segundo |
|---|---|
| Como estaba | 27,7 |
| Resolución ×1,25 | 31,0 |
| Resolución ×1 | 30,7 |
| Empezar con las teselas del nivel 12 | 26,3 |
| Sin edificios | 51,7 |

- **El límite son las paredes de los edificios, no los píxeles.** En la vista general se dibuja toda la ciudad. Bajar la resolución apenas ayuda.
- **Arreglo:** en los niveles 11 y 12 los edificios llevan menos paredes. No se dibujan los de menos de 60 m² (menos de un píxel desde tan lejos) y los contornos se simplifican 6 m. Las alturas y los tonos no cambian. Son un 28 % menos de paredes en el nivel 11 y un 48 % menos en el 12. Desde el nivel 13 las teselas son idénticas a las de antes.
- **Descartado:** empezar en el nivel 12. Evitaba un cambio de teselas al acercarse, pero bajó la media (42,6, 38,9 y 40,7 fps) sin mejorar el peor segundo. El botón «Vista general» y el reposo de la gráfica tampoco eran la causa.
- La resolución adaptativa que permite la spec no ha hecho falta.

## Spec 002 · Carga con trenes (25/12/2026)

**Método:** `?medir=1` en la web publicada, con la caché vacía y trenes en servicio. Ahora espera a que se vean los trenes, cuenta también lo que descarga el Web Worker y dice qué peticiones tardan más.

| Dónde | Maqueta con trenes | Red | Descargado | Peticiones |
|---|---|---|---|---|
| Vivo Y28, Wi-Fi, incógnito (hacia las 19:57) | **3,8 s** | 1,9 s | 1,50 MB | 17 |
| Portátil, 6 cargas | 3,2–3,7 s | 1,7–2,4 s | 1,50 MB | 17 |
| Portátil, 3 cargas, ya con los edificios ligeros publicados | 2,1–2,4 s | 1,3–2,1 s | 1,36 MB | 17 |

- **Veredicto de RNF-3: cumple** (objetivo ≤ 5 s y ≤ 5 MB). En el Vivo hay una sola medida con trenes.
- De los 1,50 MB, 0,35 son de la web, 0,23 de datos y 0,92 de teselas. Con los edificios ligeros las teselas bajan a 0,78 MB.
- **Los 15,2 s de noviembre no se han repetido** y su causa no se puede saber: aquella medida no repartía el tiempo. Si vuelve a pasar, `?medir=1` ya dice qué petición fue.

## Spec 002 · Navegadores (25/12/2026)

Comprobado por Carlos en la web publicada (RNF-9):

| Navegador | Resultado |
|---|---|
| Chrome para Android, Vivo Y28 | Bien: se ve la maqueta con sus trenes, y es donde se han hecho las medidas |
| Chrome 159, Windows | Bien: maqueta, resumen al pasar el ratón, ficha del tren, zoom y giro, «Vista general», avisos y fuentes |
| Firefox | Sin probar |
| Safari (Mac, iPhone y iPad) | Sin probar |
