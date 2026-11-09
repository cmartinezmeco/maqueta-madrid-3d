# 001 · Análisis de viabilidad

Estado: aprobada · v6 (ingesta sin decodificar) · Fase 0 (antes de la v1)

## Contexto y objetivo

La maqueta depende de tres apuestas que todavía no se han comprobado:

1. Que el feed en tiempo real de Renfe se pueda procesar cada minuto dentro del plan gratuito del servicio de ingesta previsto, cuyo límite es de **10 ms de CPU por ejecución**, y que sus posiciones sean lo bastante buenas para dibujar trenes sobre las vías.
2. Que la EMT ofrezca posiciones de autobuses, y no solo tiempos de llegada a paradas.
3. Que una escena 3D con edificios del centro de Madrid y trenes en movimiento vaya fluida en el móvil de Carlos (un **Vivo Y28**), que es de gama de entrada a media.

Si alguna falla, la arquitectura cambia. El objetivo es responder a las tres con datos medidos, no con suposiciones, y dejar por escrito un **sí o no por pieza** y la **arquitectura definitiva** de la v1.

La pregunta 1 es un análisis exploratorio de datos sobre una captura real del feed de Renfe. La 2 es una comprobación de lo que ofrece una API. La 3 es una prueba de rendimiento.

## Entregables

- Un análisis reproducible (notebook en `notebooks/`) con las cifras y gráficos de la pregunta 1 y un resumen de la 2.
- `docs/viability.md` con las conclusiones de las tres preguntas.
- Un script de captura que se pueda dejar funcionando muchas horas en el portátil sin vigilancia, y parar y reanudar cuando haga falta.
- Una escena 3D de prueba, desechable, para medir en el móvil.
- Las mediciones de rendimiento anotadas en `docs/performance.md`.
- Las fuentes usadas, citadas en `docs/credits.md`.

## Historias de usuario

- **HU-1.** Como autor del proyecto, quiero saber cuánto ocupa el feed de Renfe y cuánto cuesta procesarlo, para decidir si la ingesta cabe en el plan gratuito.
- **HU-2.** Como autor, quiero saber cada cuánto publica Renfe datos nuevos y con qué huecos, para saber cómo de "en tiempo real" puede ser la maqueta.
- **HU-3.** Como autor, quiero saber si las posiciones de los trenes caen sobre las vías, para decidir cuánto trabajo de ajuste al trazado hará falta.
- **HU-4.** Como autor, quiero saber qué ofrece exactamente la API de la EMT, para decidir si los autobuses se muestran con posición real, estimada o no se muestran.
- **HU-5.** Como autor, quiero ver una escena 3D mínima funcionando en mi móvil y saber sus números, para decidir si el enfoque 3D es viable o hay que aligerarlo.
- **HU-6.** Como autor, quiero dejar la captura funcionando mientras uso el portátil, pararla cuando tenga que irme y reanudarla después, sin perder nada y sabiendo qué ratos faltan.
- **HU-7.** Como autor, quiero un documento final con un sí/no claro por pieza y la arquitectura resultante, para empezar la v1 sin dudas abiertas.

## Definiciones

- **Madrid:** los vehículos, viajes y avisos de las líneas del núcleo de Cercanías Madrid, estén donde estén (incluidos tramos fuera de la Comunidad). Otros servicios de Renfe no cuentan, aunque circulen por la Comunidad.
- **Franjas horarias** (hora de Madrid): *punta* son los laborables de 7:00 a 9:30 y de 17:00 a 20:00; *noche*, de 0:00 a 5:30; *valle*, el resto.
- **Horario de servicio:** de 5:30 a 0:30, hora de Madrid, todos los días. Se fija por la hora y no por el contenido del feed, para que un feed sin trenes de Madrid no se confunda con el fin del servicio.
- **Intervalo de publicación:** el tiempo entre dos cambios consecutivos de la marca de tiempo de origen de un feed.
- **Hueco del feed:** intervalo, dentro del horario de servicio y con descargas correctas, en que la marca de tiempo de origen no avanza durante más del doble de la mediana del intervalo de publicación de esa franja.
- **Hueco de Madrid:** periodo, dentro del horario de servicio y con descargas correctas, en que el feed de posiciones avanza con normalidad pero no trae ningún vehículo de Madrid. Va desde la primera instantánea vacía hasta la siguiente con vehículos de Madrid. (Observado el 09/11/2026 a las 9:33: 32 s sin ningún tren de Madrid mientras los demás núcleos seguían en el feed.)
- **Hueco de captura:** intervalo en que no hubo descargas (portátil apagado o suspendido, sin red, script detenido). No dice nada del feed.
- **Instantánea:** el contenido de un feed en una descarga.

## Requisitos funcionales

### Captura

- **RF-1.** CUANDO se lance la captura, EL SISTEMA descargará periódicamente los tres feeds en tiempo real de Renfe (posiciones de vehículos, actualizaciones de viajes y avisos) y guardará cada respuesta íntegra, sin modificar, junto con la hora de descarga en UTC.
- **RF-2.** EL SISTEMA registrará cada intento de descarga, haya ido bien o mal, con: feed, hora de inicio en UTC, duración, resultado (correcto, error de red, error del servidor, respuesta vacía, respuesta ilegible), tamaño en bytes y marca de tiempo de origen del feed si se pudo leer.
- **RF-3.** EL SISTEMA descargará cada feed a intervalo fijo: cada 15 s, o el intervalo mínimo que fijen las condiciones de uso de Renfe si es mayor.
- **RF-4.** SI una descarga falla, ENTONCES EL SISTEMA lo registrará y seguirá con el siguiente ciclo, sin detenerse.
- **RF-5.** SI una descarga devuelve exactamente el mismo contenido que la anterior del mismo feed, ENTONCES EL SISTEMA la registrará como "sin cambios" y no la guardará duplicada.
- **RF-6.** SI el portátil se suspende o pierde la red, ENTONCES EL SISTEMA, al recuperarse, continuará solo, y el periodo sin descargas quedará registrado como hueco de captura.
- **RF-7.** CUANDO Carlos detenga la captura o cierre la terminal, EL SISTEMA terminará sin dejar archivos a medias ni registros corruptos. Ante un corte brusco (apagado, reinicio) se perderá como mucho la descarga en curso, y se detectará al relanzar.
- **RF-8.** CUANDO se relance la captura tras una parada o un reinicio, EL SISTEMA continuará añadiendo datos sin sobrescribir lo ya capturado, y el periodo parado contará como hueco de captura. El relanzamiento es manual.
- **RF-9.** MIENTRAS la captura esté en marcha, EL SISTEMA mostrará cada 10 minutos un resumen breve: descargas correctas, sin cambios y fallidas, y espacio ocupado.
- **RF-10.** CUANDO se lance la captura, EL SISTEMA mostrará una estimación del espacio que ocupará un día completo, calculada a partir de las primeras descargas, y SI el espacio libre no basta, ENTONCES avisará.
- **RF-11.** SI el espacio libre en disco baja de 2 GB durante la captura, ENTONCES EL SISTEMA se detendrá de forma ordenada y lo registrará.

### Pregunta 1: feed de Renfe

- **RF-12.** EL SISTEMA calculará, para cada feed, el tamaño por instantánea (mínimo, mediana, percentil 95 y máximo) del feed completo y de la parte de Madrid.
- **RF-13.** EL SISTEMA dará veredicto "sí" en **tamaño** SI el máximo de lo que descarga un visitante en cada actualización (los feeds de posiciones y de viajes tal cual, comprimidos para la transferencia) no supera 200 KB. Como referencia, se informará también del tamaño que tendría una instantánea solo con Madrid.
- **RF-14.** EL SISTEMA calculará el intervalo de publicación de los feeds de posiciones y de viajes a partir de su marca de tiempo de origen (no de la hora de descarga), con su distribución por franja.
- **RF-15.** EL SISTEMA dará veredicto "sí" en **frecuencia** SI la mediana del intervalo de publicación del feed de posiciones, en horario de servicio, es de 60 s o menos.
- **RF-16.** EL SISTEMA identificará los huecos del feed en los feeds de posiciones y de viajes, y los huecos de Madrid en el de posiciones, e informará de su número, duración, franja y número de veces al día. Fuera del horario de servicio no se cuentan huecos.
- **RF-17.** EL SISTEMA dará veredicto "sí" en **huecos** SI el tiempo total en hueco del feed o en hueco de Madrid del feed de posiciones (sin contar dos veces lo que se solape) no supera el 5 % del horario de servicio capturado.
- **RF-18.** Para el feed de avisos, EL SISTEMA medirá solo el tamaño, el número de avisos de Madrid y cada cuánto cambia su contenido; no se le aplican los requisitos de huecos.
- **RF-19.** EL SISTEMA medirá, por vehículo de Madrid, cuánto tiempo pasa entre actualizaciones de su posición, usando la marca de tiempo del propio vehículo respecto a la de la cabecera, y contará cuántas veces supera 3 minutos (dato dudoso) y 10 minutos (dato que desaparecería). No cuenta como desaparición el fin de servicio: un vehículo que deja de aparecer y no vuelve en 30 minutos. Para los vehículos en marcha (no detenidos en una estación), EL SISTEMA medirá además el tiempo entre cambios reales de sus coordenadas, con los mismos umbrales, porque la marca de tiempo del vehículo se renueva aunque la posición no cambie.
- **RF-20.** EL SISTEMA contará aparte las posiciones con marca de tiempo posterior a la de la cabecera o anterior a ella en más de 10 minutos, y las excluirá del resto de cálculos de posición.
- **RF-21.** EL SISTEMA medirá la distancia de cada posición de Madrid al trazado de referencia. Cada par (vehículo, marca de tiempo de la posición) se cuenta una sola vez. Se considera que una posición **cae en la vía** si está a 50 m o menos de cualquier trazado del núcleo; aparte se informa de la distancia al trazado de su propia línea.
- **RF-22.** EL SISTEMA dará veredicto "sí" en **posiciones** SI al menos el 95 % de las posiciones contadas según RF-21 cae en la vía.
- **RF-23.** SI una posición no se puede asociar a una línea, o está en una cochera, ENTONCES EL SISTEMA la contará aparte y no la incluirá en el porcentaje de RF-22. Las posiciones fuera de la vía se clasificarán, en lo posible, por causa (estación, error evidente, línea mal asignada, desconocida).
- **RF-24.** EL SISTEMA medirá el tiempo de CPU del trabajo de la ingesta en cada ciclo (comprobar la cabecera de cada feed y preparar el guardado de sus bytes sin decodificarlos) sobre al menos 500 ciclos, que incluyan el 1 % más grande de la captura. Lo medirá en caliente y en la primera ejecución de un proceso nuevo (en frío), y dará mediana, percentil 95 y máximo.
- **RF-25.** EL SISTEMA dará veredicto "sí" en **CPU** SI, tanto en caliente como en frío, el percentil 95 es de 7 ms o menos y el máximo no supera 10 ms. `docs/viability.md` explicará en qué se diferencia la máquina de medida del servicio de ingesta y cómo se ha tenido en cuenta.
- **RF-26.** SI el veredicto de CPU es "no", ENTONCES `docs/viability.md` propondrá al menos una alternativa gratuita y estimará si resolvería el problema.

### Pregunta 2: API de la EMT

- **RF-27.** EL SISTEMA determinará, con llamadas reales a la API y su documentación oficial, si la EMT ofrece posiciones de autobuses directamente, si se pueden deducir (por ejemplo, de los datos de llegadas) o si no se pueden obtener.
- **RF-28.** EL SISTEMA determinará cuántas peticiones haría falta para cubrir toda la red de la EMT en cada instantánea de un minuto, y si eso cabe en los límites de la cuenta gratuita.
- **RF-29.** EL SISTEMA recogerá las condiciones de uso de la EMT relevantes: registro, límites, licencia, atribución y si se permite redistribuir los datos en una instantánea pública.
- **RF-30.** SI la API rechaza peticiones por límite de uso o por credenciales, ENTONCES EL SISTEMA lo registrará y se informará en `docs/viability.md`.
- **RF-31.** EL SISTEMA dará veredicto "sí" en **EMT** SI hay posiciones (directas o deducibles), caben en los límites de la cuenta gratuita con una instantánea por minuto y la licencia permite redistribuirlas.

### Pregunta 3: escena 3D en el móvil

- **RF-32.** EL SISTEMA ofrecerá una escena 3D de prueba con los edificios en volumen del interior de la M-30 y unos 100 trenes de prueba moviéndose a la vez, marcados de forma visible como datos de prueba.
- **RF-33.** CUANDO Carlos abra la escena desde su móvil en la misma red Wi-Fi que el portátil, EL SISTEMA la servirá desde el portátil. La escena puede pedir mapa y edificios a servicios gratuitos de internet; no se despliega nada.
- **RF-34.** EL SISTEMA mostrará en la escena los fps actuales y permitirá grabar una sesión de 15 s moviendo la cámara. Al terminar mostrará: fps medio, fps del peor tramo de 1 s, tiempo desde que se abre la dirección con la caché vacía hasta ver el primer tren, peso total descargado y, si el navegador la expone, la memoria usada (si no, "no disponible"). Durante la sesión, la escena decodificará en segundo plano feeds reales de la captura al ritmo de publicación (cada 20 s) y mostrará cuánto tarda cada decodificación.
- **RF-35.** EL SISTEMA dará veredicto "sí" en **3D** SI, en 3 sesiones según RF-34 en el Vivo Y28, sin ahorro de energía, con más del 50 % de batería y con la decodificación de RF-34 en marcha, la mediana de los fps medios es de 30 o más y ninguna sesión tiene un tramo de 1 s por debajo de 24 fps.
- **RF-36.** SI el veredicto de 3D es "no", ENTONCES EL SISTEMA medirá al menos una variante más ligera (menos área de edificios, menos trenes o menos efectos) para saber hasta dónde llega el móvil.

### Resultado

- **RF-37.** EL SISTEMA reproducirá todas las cifras y gráficos de la pregunta 1 a partir de la captura, de principio a fin y con un solo comando.
- **RF-38.** `docs/viability.md` incluirá: el veredicto de cada pieza (tamaño, frecuencia, huecos, posiciones, CPU, EMT y 3D) con las cifras que lo justifican, las limitaciones del análisis (incluida la duración real de la captura), la arquitectura definitiva de la v1 y el plan alternativo para cada "no". Si la EMT no permite redistribuir, el plan alternativo no podrá consistir en que cada visitante consulte la API (principio 2).
- **RF-39.** EL SISTEMA medirá, dentro de un rectángulo que contiene la M-30, la distancia de los trazados de referencia de Renfe a las vías de OpenStreetMap: distribución por línea y tramo peor. Es una medida informativa, sin veredicto, para decidir en la v1 si los trenes deben dibujarse sobre las vías del mapa base. (Añadido tras observar que Renfe ya sitúa los trenes sobre sus propios trazados.)

## Requisitos no funcionales

- **RNF-1. Coste cero.** Nada del análisis requiere pagar.
- **RNF-2. Sin claves en el código.** Las credenciales viven en un archivo local excluido del repositorio. El alta en la EMT la hace Carlos cuando se le indique, con los pasos explicados.
- **RNF-3. Datos fuera del repositorio.** La captura no se sube al repositorio. Solo se guardan, como muestras de prueba, unas pocas instantáneas reales con su fecha de captura, y solo si la licencia de Renfe lo permite (comprobado y citado en `docs/credits.md`).
- **RNF-4. Reproducible.** Con la misma captura, el análisis da las mismas cifras.
- **RNF-5. Tiempo en UTC.** Las marcas de tiempo se guardan en UTC y solo se convierten a hora de Madrid para mostrarlas o asignar franjas.
- **RNF-6. Discreto.** La captura usa de media menos del 5 % de CPU y menos de 200 MB de memoria, para poder usar el portátil con normalidad.
- **RNF-7. Honestidad.** Si una cifra no se puede medir, se dice, en lugar de estimarla sin avisar.
- **RNF-8. Código propio.** No se reutiliza código ni recursos de otros proyectos.
- **RNF-9. Lógica con tests.** El filtro de Madrid, los cálculos de intervalos, huecos, distancia al trazado y la generación de la instantánea son funciones puras con tests sobre instantáneas reales y casos límite.
- **RNF-10. Fuentes citadas.** Cada fuente usada (Renfe, EMT, trazados, edificios, mapa base) aparece en `docs/credits.md` con su licencia y atribución antes de usarse.

## Casos límite

- El feed responde correctamente pero con la misma marca de tiempo durante mucho rato (feed congelado).
- El feed responde vacío, sin vehículos, o con un archivo que no se puede leer.
- Vehículos sin posición, sin viaje o sin línea asignada.
- Posiciones con marca de tiempo antigua o en el futuro respecto a la cabecera (RF-20).
- Viajes que cruzan la medianoche: pertenecen al día de servicio anterior.
- Madrugada sin servicio: un feed casi vacío es normal y no cuenta como hueco.
- Varias descargas seguidas devuelven el mismo contenido (RF-5).
- El portátil se suspende, pierde la Wi-Fi o se reinicia a mitad de captura (RF-6, RF-8).
- El reloj del portátil se ajusta o salta durante la captura: los intervalos se calculan con la marca de tiempo de origen, no con la hora local.
- El disco se llena durante la captura (RF-11).
- La API de la EMT rechaza peticiones por límite o por credenciales (RF-30).
- El navegador del móvil no expone la memoria usada o limita los fps al ahorrar batería (RF-34, RF-35).

## Fuera de alcance

- La v1 y cualquier interfaz definitiva: la escena 3D es desechable.
- Desplegar nada en servicios externos (la ingesta real se diseña, no se monta).
- Metro, aviones, tráfico y tiempo.
- Ajustar posiciones al trazado o interpolarlas: aquí solo se mide cuánto se desvían.
- Captura continuada de la EMT; basta con llamadas puntuales.
- Pruebas en otros móviles distintos del Vivo Y28.
- Relanzar la captura automáticamente tras reiniciar el portátil.

## Criterios de finalización

- La captura cubre al menos las dos franjas punta de un día laborable (7:00–9:30 y 17:00–20:00), aunque sea en días distintos. Lo deseable es un día laborable completo de servicio. La duración real y sus huecos de captura constan en `docs/viability.md`.
- Cada RF tiene su resultado en el análisis o en `docs/viability.md`.
- `docs/viability.md` da un sí o un no para cada una de las siete piezas, con sus cifras, y la arquitectura definitiva.
- La escena se ha medido en el Vivo Y28 y los números están en `docs/viability.md` y `docs/performance.md`.
- `docs/credits.md` incluye todas las fuentes usadas.
- Los tests están en verde.
- MEMORY.md recoge las respuestas a las tres dudas abiertas y la arquitectura definitiva en "Decisiones tomadas".

## Dudas resueltas

- Arquitectura de la ingesta (09/11/2026): el servicio de ingesta no decodifica los feeds; guarda los bytes tal cual tras comprobar su cabecera, y la decodificación se hace en el navegador. Motivo: generar la instantánea de Madrid costaba ~16 ms de CPU en frío frente a un límite de 10 ms, y lo previsible es que cada ejecución programada arranque en frío ([research-cloudflare.md](research-cloudflare.md)).

Ver [research-renfe.md](research-renfe.md).

- RF-3: Renfe no publica límite de peticiones y declara una actualización cada 20 s. Se mantiene el intervalo de 15 s.
- RF-21: el trazado de referencia son los trazados del GTFS estático de Cercanías de Renfe (misma licencia y atribución que el tiempo real). SI alguna línea del núcleo no tiene trazado, ENTONCES se usarán las vías de OpenStreetMap para esa línea, citadas con su licencia ODbL.
