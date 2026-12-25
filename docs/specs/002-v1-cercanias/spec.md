# 002 · v1: Cercanías de Madrid en vivo

Estado: aprobada · v10 (25/12/2026: RF-26, avisos de vías no cargadas y de trenes solo fuera de la maqueta; la v9, del mismo día: RNF-2, los fps se miden con una hora punta grabada; la v8, del mismo día: RF-19, los trenes no se dibujan hasta que salen; RF-20, retraso calculado con la hora prevista; RF-26, aviso de horario no cargado, y RF-31, avisos de estación; la v7, del mismo día: RF-19, trenes que aún no han salido, y RF-40, posiciones recientes al abrir la web; la v6, del 24/12/2026: RF-11, tope de 120 km/h; RF-12, espera de hasta 3 min, y RF-19, viajes fuera de su trazado y posiciones imposibles; la v5, del 11/11/2026, cambió la RF-1)

## Contexto y objetivo

La [spec 001](../001-viabilidad/spec.md) indica que la idea es viable sin coste:
- El feed de Renfe es pequeño, se publica cada 20 s y sitúa cada tren sobre su trazado.
- La ingesta cabe en un plan gratuito si guarda los feeds sin decodificarlos.
- Un móvil de gama de entrada a media (el Vivo Y28 de Carlos) mueve la escena si se limita la resolución.

Las conclusiones y la arquitectura están en [docs/viability.md](../../viability.md). Sus cifras de Renfe son aún provisionales: falta la punta de la mañana, que no se llegó a capturar el 13/11/2026 como estaba previsto y sigue pendiente. Si cambian de forma relevante, esta spec se revisará.

La v1 es la primera versión pública: **una maqueta 3D de Madrid dentro de la M-30 por la que circulan los trenes de Cercanías en tiempo real**. Debe:
- Verse como una maqueta física, con el estilo de [docs/design.md](../../design.md).
- Ser honesta con lo que sabe y lo que no.
- Ir fluida en el móvil.
- Funcionar sola, sin depender del portátil de Carlos, y sin coste.

## Historias de usuario

- **HU-1.** Como visitante, quiero abrir la web en el móvil y ver al momento los trenes de Cercanías moviéndose por una maqueta de Madrid.
- **HU-2.** Como visitante, quiero tocar un tren y saber qué línea es, a dónde va, si lleva retraso, cuál es su próxima estación y si lo que veo es un dato real o una estimación.
- **HU-3.** Como visitante, quiero saber si lo que veo está al día, y entender por qué no hay trenes cuando no los hay: de noche, en una huelga, porque no llegan datos o porque me he quedado sin conexión.
- **HU-4.** Como visitante, quiero girar, inclinar y acercarme a la maqueta, y volver a la vista general con un toque.
- **HU-5.** Como visitante, quiero leer los avisos de Renfe que afectan a Cercanías Madrid.
- **HU-6.** Como autor, quiero que la web funcione sola, sin mi portátil, con coste cero, y poder comprobar que la ingesta sigue sana.

## Definiciones

- **Maqueta:** la zona dentro de la M-30, recortada y apoyada sobre una superficie neutra (la «mesa»). Fuera de ella no se dibuja nada del mapa.
- **Tren de Madrid:** un tren del núcleo de Cercanías Madrid, reconocible en el feed por su identificador de viaje o de línea (prefijo `10`), como en la spec 001.
- **Feed:** cada uno de los tres de Renfe: posiciones, viajes y avisos.
- **Instantánea:** lo que trae un feed en una publicación de Renfe, identificada por su marca de tiempo de origen.
- **Instantánea válida:** una instantánea que se ha podido leer, cuya marca de tiempo es posterior a la de la última válida de ese feed y no está más de 60 s por delante de la hora de descarga. Una instantánea de posiciones válida puede no traer ningún tren de Madrid (ver RF-27).
- **Descarga sin cambios:** una descarga que trae la misma marca de tiempo que la última instantánea válida. Es normal, porque la ingesta descarga con la misma frecuencia con la que Renfe publica, y no es un fallo.
- **Hora y antigüedad de un feed:** la marca de tiempo de origen de su última instantánea válida, y el tiempo que ha pasado desde ella.
- **Tren real:** un tren de Madrid que aparece en alguna de las 3 últimas instantáneas válidas de posiciones, o que RF-27 mantiene durante un hueco de Madrid. Su posición es siempre la última real que se conoce.
- **Tren estimado:** un tren que ha desaparecido del feed a mitad de su viaje y que la web mantiene en la maqueta, avanzándolo por su recorrido según su horario (RF-13).
- **Antigüedad de la posición:** el tiempo desde la última vez que cambiaron las coordenadas de un tren, no desde la marca de tiempo del feed. En la captura, las coordenadas cambian cada 40 s de mediana aunque la marca avance cada 20 s.
- **Posición dudosa:** la de un tren real cuyas coordenadas llevan más de 3 min sin cambiar, salvo si el feed lo da como detenido en una estación.
- **Día de servicio:** el día al que pertenece un viaje según el horario. Los viajes que pasan de medianoche siguen siendo del día anterior.
- **Horario de servicio:** los tramos en los que, según el horario, circula algún tren de Madrid. Normalmente va del primer tren de la mañana a la llegada del último pasada la medianoche, pero Renfe apunta algunos trenes nocturnos en el día siguiente (a las 00:04, por ejemplo), así que puede haber un tramo corto de noche seguido de un hueco sin trenes hasta la mañana (aclarado el 11/11/2026).
- **Retraso:** la diferencia entre la hora real y la del horario, positiva si va tarde y negativa si va adelantado.
- **Sentido de marcha:** el del viaje del tren según el horario, de su origen a su destino.
- **Llegada prevista:** la hora del horario a la que el tren llega a su destino, más su último retraso conocido.

## Requisitos funcionales

### Ingesta

- **RF-1.** MIENTRAS la web esté publicada, EL SISTEMA descargará los feeds de posiciones y de viajes de Cercanías de Renfe cada 20 s, y el de avisos una vez por minuto, y guardará cada instantánea válida sin modificarla, junto con su hora de descarga en UTC, para que sea la que leen todos los visitantes.
- **RF-2.** SI un feed no responde o trae una instantánea no válida que no es una descarga sin cambios, ENTONCES EL SISTEMA conservará la última instantánea válida de ese feed y registrará el motivo.
- **RF-3.** EL SISTEMA guardará, durante al menos 7 días, un registro de cada intento de ingesta, con la hora, el resultado por feed y el tamaño. Cada intento acabará en uno de estos resultados:
  - correcto;
  - sin cambios;
  - fallo de Renfe (no responde o envía algo no válido);
  - fallo propio (no pudo guardar).

  Los intentos que no llegan a ejecutarse se contarán por diferencia con los esperados. Carlos podrá consultar desde su navegador un resumen de las últimas 24 h: intentos esperados, hechos y cuántos hay de cada resultado.
- **RF-4.** EL SISTEMA servirá a los visitantes siempre la instantánea compartida, sin que ningún visitante consulte a Renfe, y el número de descargas a Renfe no dependerá del número de visitantes (principio 2).

### Maqueta

- **RF-5.** CUANDO se abra la web, EL SISTEMA mostrará la maqueta en la vista general: toda la zona dentro de la M-30, inclinada, sobre la mesa.
- **RF-6.** EL SISTEMA dibujará los edificios en 3D con las alturas propias del proyecto, sacadas de OpenStreetMap y del LiDAR del PNOA 2024. No usará ninguna altura inventada: cada edificio tiene una altura medida o la que trae OpenStreetMap (su etiqueta de altura o sus plantas × 3 m). Los errores conocidos de esas alturas (podios cuyas partes no coinciden con la torre real, edificios bajo tierra mal etiquetados) están documentados en `tools/heights/README.md`, y se dejan como están en la v1. Cómo se dibujan los tejadillos sueltos se decide en el diseño.
- **RF-7.** EL SISTEMA aplicará el estilo de [docs/design.md](../../design.md):
  - tonos de edificio;
  - parques;
  - los nueve monumentos en piedra blanca;
  - la jerarquía y el estilo de los nombres.

  Lo que ese documento deja pendiente se decidirá con Carlos durante la v1 (RNF-11), y el documento se irá actualizando.
- **RF-8.** EL SISTEMA dibujará las vías de las líneas de Cercanías dentro de la maqueta, cortadas en el borde de la mesa. Cada tramo indicará qué líneas pasan por él, también donde varias comparten vía, y los tramos en túnel se verán distintos de los que van en superficie. Cómo se ven se decide en el diseño.
- **RF-9.** EL SISTEMA dibujará el mapa de la maqueta (suelo, calles, agua, parques y nombres) sin depender en cada visita de un servicio de mapas de terceros.

### Trenes

- **RF-10.** EL SISTEMA mostrará en la maqueta los trenes de Madrid, colocados sobre las vías reales y no sobre los trazados de Renfe.

  > Nota: en la spec 001, los trazados de Renfe se apartaban de las vías hasta 258 m.
- **RF-11.** CUANDO cambien las coordenadas de un tren, EL SISTEMA lo moverá de forma continua por la vía, desde la posición en que se dibuja en ese momento hasta la nueva posición real, durante un tiempo igual al que pasó entre los dos últimos cambios de coordenadas, o más si así tuviera que pasar de 120 km/h, con un máximo de 60 s. El tren nunca irá hacia atrás en su sentido de marcha ni se dibujará más allá de su última posición real, salvo los estimados (RF-13) y los que acaban de volver al feed (RF-14).
- **RF-12.** SI la nueva posición real de un tren queda detrás de la que se dibuja en su sentido de marcha, ENTONCES EL SISTEMA lo dejará quieto hasta que la posición real lo alcance, durante un máximo de 3 min. Pasado ese tiempo, lo colocará en su posición real con un fundido de alrededor de 1 s.

  > Nota (24/12/2026): antes eran 60 s. Renfe devuelve a ratos las coordenadas de la última estación en vez de la posición, y el 20 % de los cambios de coordenadas dentro de la M-30 van hacia atrás. El 75 % de esos retrocesos dura menos de 60 s y el 95 %, menos de 3 min. Con 60 s se vería un salto cada 2–3 min en la maqueta; con 3 min, uno cada 14.
- **RF-13.** SI un tren de Madrid falta en 3 instantáneas válidas seguidas de posiciones que sí traen otros trenes de Madrid, y aún no ha llegado su llegada prevista, ENTONCES EL SISTEMA lo pasará a **estimado** y lo avanzará por su recorrido según el horario y su último retraso conocido. CUANDO llegue su llegada prevista, EL SISTEMA lo dará por llegado y lo desvanecerá, sin contarlo como dejado de seguir. SI falta así pero ya ha pasado su llegada prevista, ENTONCES EL SISTEMA lo desvanecerá como llegado.
- **RF-14.** CUANDO un tren estimado vuelva a aparecer en el feed, EL SISTEMA lo pasará a real y lo llevará a su posición real según RF-11 y RF-12, sin saltos.
- **RF-15.** SI un tren lleva 10 min como estimado sin volver al feed, ENTONCES EL SISTEMA lo desvanecerá y lo contará como dejado de seguir. SI vuelve después, ENTONCES EL SISTEMA lo tratará como un tren que aparece (RF-17).

  > Nota: en la captura del 09/11/2026, el 96,6 % de las desapariciones duran menos de 10 min.
- **RF-16.** EL SISTEMA distinguirá a simple vista los trenes reales de los estimados (principio 3). Cómo se ven se decide en el diseño.
- **RF-17.** CUANDO un tren aparezca o desaparezca de la maqueta, EL SISTEMA lo hará con un fundido de alrededor de 1 s. Vale para cualquier caso:
  - al cruzar el borde;
  - al empezar o terminar su viaje;
  - al dejar de seguirlo;
  - al volver los datos tras un corte.

  Un tren que se quede en el borde no parpadeará.
- **RF-18.** SI un retraso llega con un día de desfase, ENTONCES EL SISTEMA lo corregirá al valor equivalente dentro del mismo día, como se observó en la spec 001.
- **RF-19.** SI un tren no se puede asociar a una línea o a un viaje del horario, ENTONCES EL SISTEMA no lo dibujará. Además (24/12/2026):
  - si su viaje va más allá del recorrido de su línea, lo colocará por el de otra línea que pare en las mismas estaciones, y solo dejará de dibujarlo donde no haya ninguno;
  - si su posición está a más de 150 m de donde dice su propio mensaje (la estación y el estado), la ignorará y mantendrá la última buena. Si dura más de 3 min, la posición es dudosa;
  - si aún no ha salido de su estación de origen, no lo dibujará hasta que Renfe diga que ha salido (25/12/2026). Mientras tanto no cuenta como tren de Madrid para RF-13, RF-26 y RF-27.

  > Nota (25/12/2026): Renfe anuncia los viajes hasta una hora antes, parados en su origen, a veces varios en el mismo andén. Eran el 25 % de los trenes dibujados el 09/11/2026 y la mitad el 25/12/2026 a mediodía. Primero se dejaron ver desde 2 min antes de su salida prevista, pero algunos no salen nunca: el 09/11/2026, 58 de los 747 que seguían en su origen a su hora. Renfe les va sumando retraso y los quita al rato, y la web hizo circular a 13 de ellos como estimados.

### Ficha del tren

- **RF-20.** CUANDO el visitante toque un tren, EL SISTEMA mostrará su ficha:
  - la línea;
  - el destino;
  - el retraso, con el texto «va con X min de retraso», «va X min adelantado» o «va a su hora», o «sin retraso comunicado» si no se puede saber. SI el feed no trae el retraso, pero sí la hora a la que Renfe espera el tren en su próxima parada, ENTONCES el retraso es la diferencia entre esa hora y la del horario;
  - la próxima estación;
  - si es real o estimado;
  - la antigüedad de su posición, por ejemplo «posición de hace 35 s».

  En un tren estimado, la antigüedad será la de su última posición real, y la ficha dirá que su posición actual es una estimación. Si la posición es dudosa, la ficha lo dirá, por ejemplo «posición sin renovar desde hace 4 min». Una posición dudosa no se marca en el mapa.

  > Nota (25/12/2026): en noviembre el feed traía el retraso de cada viaje; el 25/12/2026, el de ninguno, solo la hora prevista en la próxima parada. En la captura del 09/11/2026 esa hora se aparta de la llegada real 72–83 s de media, algo menos que la del horario más el retraso (101–106 s).
- **RF-21.** SI varios trenes quedan bajo el dedo del visitante, ENTONCES EL SISTEMA dejará elegir entre ellos.
- **RF-22.** CUANDO el visitante pase el cursor por encima de un tren, en escritorio, EL SISTEMA mostrará un resumen breve: línea, destino, si es real o estimado y la antigüedad de su posición.
- **RF-23.** MIENTRAS la ficha esté abierta, EL SISTEMA la mantendrá al día, también si el tren pasa de real a estimado o al revés.
- **RF-24.** SI el tren de la ficha sale de la maqueta o se deja de seguir (RF-15), ENTONCES EL SISTEMA cerrará la ficha con un aviso breve que explique por qué.

### Estado de los datos

- **RF-25.** EL SISTEMA mostrará siempre la hora y la antigüedad del feed de posiciones, por ejemplo «Renfe · 10:42:20 · hace 40 s», sin tapar la maqueta. Esa línea acompaña a la atribución de Renfe (RF-34).
- **RF-26.** EL SISTEMA mostrará como mucho un aviso de estado a la vez. Si se dan varios casos, gana el primero de esta lista:
  1. **«Sin conexión»:** el dispositivo del visitante no tiene red. Los trenes se quedan quietos en gris, y dejan de dibujarse cuando los datos que tenía tienen más de 10 min.
  2. **«Conexión perdida con Renfe»:** el feed de posiciones tiene más de 10 min de antigüedad. Los trenes dejan de dibujarse.
  3. **«Datos con retraso»:** el feed de posiciones tiene más de 3 min de antigüedad. Los trenes, también los estimados, se quedan quietos en gris en su última posición dibujada.
  4. **«No se han podido cargar las vías»** o **«No se ha podido cargar el horario»:** hay datos de Renfe, pero no las vías o el horario, y sin ellos no se puede colocar ningún tren. Explica: «Sin ellas (o Sin él) no se pueden colocar los trenes. Se está volviendo a intentar». Se muestra tras dos intentos fallidos seguidos, y solo si no hay ninguno cargado (25/12/2026). Si faltan los dos, se nombran las vías.
  5. **«No hay servicio»:** está fuera del horario de servicio y no hay trenes de Madrid en el feed. Indica la hora del próximo primer tren de Madrid según el horario y su estación de origen, por ejemplo «Según el horario, el primero sale a las 5:32 de Atocha».
  6. **«No hay trenes en circulación»:** está dentro del horario de servicio y las instantáneas válidas llevan más de 3 min sin trenes de Madrid que hayan salido de su origen. Si hay avisos de Renfe, el aviso de estado remite al panel.
  7. **«Ahora no hay trenes dentro de la maqueta»:** hay trenes de Madrid en marcha, pero desde hace 3 min o más ninguno está dentro de la M-30. Dice cuántos: «Hay 4 en marcha fuera de la M-30» (25/12/2026).
  8. **«N trenes se han dejado de seguir por falta de datos»:** N son los trenes dejados de seguir (RF-15) en los últimos 5 min.
- **RF-27.** SI una instantánea válida llega sin ningún tren de Madrid durante el horario de servicio, ENTONCES EL SISTEMA seguirá mostrando los trenes de la anterior, moviéndolos según RF-11, durante un máximo de 3 min, y no contará a nadie como desaparecido a efectos de RF-13. SI se cumplen los 3 min, ENTONCES los desvanecerá (RF-17) y se aplicará el caso 6 de RF-26.

  > Nota: en la captura, estos huecos duran 10–33 s.
- **RF-28.** CUANDO lleguen datos frescos tras un aviso de los casos 1 a 3 de RF-26, EL SISTEMA colocará los trenes directamente en su posición, como en RF-38, sin recorrer a toda velocidad el camino perdido.
- **RF-29.** SI el feed trae trenes de Madrid fuera del horario de servicio, ENTONCES EL SISTEMA los mostrará como cualquier otro tren.
- **RF-30.** EL SISTEMA calculará todas las antigüedades con la hora del servidor, para que no dependan de que el dispositivo del visitante tenga bien la hora.

### Avisos de Renfe

- **RF-31.** EL SISTEMA mostrará en un panel los avisos del feed de Renfe que afectan a Cercanías Madrid y están vigentes, con su texto sin espacios de relleno y la hora del feed de avisos. Una señal indicará que hay avisos, sin tapar la maqueta. Afectan a Cercanías Madrid (25/12/2026):
  - los que nombran alguna de sus líneas;
  - en un grupo aparte, los que solo nombran estaciones, como un ascensor averiado, si alguna está dentro de la maqueta.

  Un aviso que Renfe publica por adelantado no está vigente hasta que empieza.
- **RF-32.** SI no hay avisos vigentes, ENTONCES EL SISTEMA no mostrará ni el panel ni la señal.
- **RF-33.** SI el feed de avisos tiene más de 10 min de antigüedad, ENTONCES EL SISTEMA dirá en el panel que los avisos no están disponibles, en vez de ocultarlo.

### Atribución y licencias

- **RF-34.** EL SISTEMA mostrará siempre accesible, también en el móvil, la atribución de cada fuente según [docs/credits.md](../../credits.md):
  - «Origen de los datos: Renfe Operadora», junto a la hora de la última actualización (RF-25);
  - «© OpenStreetMap contributors»;
  - «Obra derivada de PNOA 2024 CC-BY scne.es».

  No mostrará logos de operadores ni nada que sugiera que Renfe respalda el proyecto (principio 7).
- **RF-35.** EL SISTEMA servirá los datos derivados de OpenStreetMap (edificios con alturas, vías, mapa) con licencia ODbL, y lo indicará junto a la atribución, con un enlace a la forma de reproducirlos: el código y los pasos del repositorio público, como `tools/heights/`.

  > Nota (25/12/2026): el repositorio aún es privado y el enlace daría error, así que falta. Se añadirá al publicarlo. Mientras tanto, la web enlaza la licencia y la descarga de las vías.

### Cámara

- **RF-36.** EL SISTEMA permitirá girar, inclinar y acercar la maqueta con los gestos habituales del móvil y con el ratón. Lo hará dentro de estos límites:
  - el centro de la vista no sale de la maqueta;
  - el zoom tiene un máximo fijado en el plan, en el que los edificios aún se ven bien;
  - la inclinación tiene un tope que no deja ver el horizonte.
- **RF-37.** CUANDO el visitante pulse «Volver a la vista general», EL SISTEMA llevará la cámara a la vista inicial en una transición de alrededor de 1 s.

### Segundo plano y errores

- **RF-38.** CUANDO el visitante vuelva a la web tras tenerla en segundo plano, EL SISTEMA colocará los trenes directamente en su posición actual, sin recorrer a toda velocidad el camino perdido.
- **RF-40.** CUANDO se abra la web, o vuelva del segundo plano o de un corte, EL SISTEMA usará también las posiciones de los 2 min anteriores, para que los trenes ya estén en marcha, según RF-11, en vez de esperar quietos a que Renfe las renueve (25/12/2026). SI esas posiciones no se pueden cargar, ENTONCES los trenes aparecerán igualmente en su última posición.

  > Nota: Renfe renueva las coordenadas de cada tren cada 40 s de mediana. Sin las anteriores, al abrir la web no se movía nada durante 20–50 s.
- **RF-39.** SI el dispositivo no puede dibujar 3D, ENTONCES EL SISTEMA lo dirá con un mensaje claro en vez de quedarse en blanco.

## Requisitos no funcionales

- **RNF-1. Coste cero.** Todo funciona en planes gratuitos. Abrir una cuenta en un servicio externo se decide con Carlos en el plan. Si el uso pasa del 80 % del límite gratuito de un servicio, Carlos recibe un aviso. La web nunca pasa a un plan de pago sola. El uso previsto de cada servicio (CPU por ejecución, escrituras y lecturas al mes) se calcula en el plan y se comprueba con los primeros días reales.
- **RNF-2. Fluidez en el Vivo Y28.** Se mide con la hora punta grabada del lunes 09/11/2026 (de 17:00 a 20:00), en su tramo con más trenes dentro de la maqueta, y con un recorrido de cámara automático y fijo de 15 s. Son trenes reales de Renfe, y el código es el mismo que el de la web publicada.
  - **Condiciones:** batería por encima del 50 %, sin ahorro de energía, el navegador recién abierto y la caché llena (salvo en RNF-3).
  - **Objetivo:** la mediana de 3 sesiones da 30 fps de media o más, y ninguna sesión baja de 24 fps en su peor segundo.
  - Se permite la resolución adaptativa, entre ×1 y ×1,5, decidida en la spec 001.

  > Nota (25/12/2026): antes había que medir en directo, en la hora punta de un laborable. Con la grabación la medida se repite igual en cada versión. La grabación no se publica.
- **RNF-3. Carga.** En el Vivo Y28, por wifi y con la caché vacía:
  - la maqueta con sus trenes (en horario de servicio) aparece en 5 s o menos;
  - lo descargado hasta ese momento no pasa de 5 MB, contando todo lo que se descarga.
- **RNF-4. Frescura.** Durante 24 h, comprobando cada 5 min lo que recibiría un visitante, el feed de posiciones tiene menos de 60 s de antigüedad en el 95 % de las comprobaciones en las que Renfe publicaba con normalidad.
- **RNF-5. Privacidad.** Sin cuentas de visitante, sin cookies, sin analítica y sin rastreo. No se envía al servidor nada del visitante ni nada que haga en la web (principio 4).
- **RNF-6. Honestidad.** Nada se inventa. Lo estimado se marca como estimado. La antigüedad del feed está siempre a la vista, y la de cada tren al tocarlo o al pasar el cursor por encima, sin cifras permanentes sobre cada vehículo (principio 3).
- **RNF-7. Lógica con tests.** Son funciones puras con tests, sobre instantáneas reales y casos construidos (principio 5):
  - la validez de una instantánea;
  - el filtro de Madrid;
  - la corrección de retrasos;
  - la colocación sobre las vías;
  - el movimiento entre posiciones;
  - la estimación de trenes desaparecidos;
  - la prioridad de los avisos de estado;
  - el horario de servicio.
- **RNF-8. Idioma y hora.** Interfaz en español. Las horas se muestran en hora de Madrid, también en los cambios de hora de octubre y marzo.
- **RNF-9. Navegadores.** Funciona en las dos últimas versiones de Chrome para Android, Safari para iOS y Chrome, Firefox y Safari de escritorio.
- **RNF-10. Código y recursos propios.** No se copia código ni recursos de otros proyectos (principio 8).
- **RNF-11. Diseño aprobado.** Ningún aspecto visual se da por cerrado sin la aprobación de Carlos, decidido de uno en uno y visto en su móvil. Cada decisión se apunta en [docs/design.md](../../design.md).
- **RNF-12. Horario al día.** El horario estático de Renfe se actualiza solo cuando Renfe publica uno nuevo, sin que Carlos tenga que hacer nada. Un horario nuevo se aplica a partir del siguiente día de servicio. Si no se puede procesar, se sigue usando el anterior y Carlos recibe un aviso. Si el vigente caduca sin que haya uno nuevo, se sigue usando, y los trenes que no casen con él se cuentan en el aviso a Carlos en vez de dejar la maqueta vacía.

## Casos límite

- **De madrugada:** el feed llega vacío y es normal (RF-26, caso 5).
- **Huelga:** el feed llega bien, pero sin trenes o con muchos menos, y los avisos lo explican (RF-26, casos 6 y 7, y RF-31). La hora del primer tren sale del horario y puede no cumplirse, y por eso se dice «según el horario».
- **Huecos de Madrid de 10–33 s**, con la cabecera avanzando y ningún tren de Madrid (RF-27).
- **El feed no se puede leer, no avanza o trae una fecha en el futuro** (RF-2).
- **Las posiciones al día pero los viajes viejos:** el retraso de la ficha es el último conocido, y la ficha no lo presenta como actual. Se resuelve en el plan con la hora de cada feed.
- **Un tren desaparece y vuelve** con el mismo viaje, sobre todo en la C3 y la C4 entre Atocha y Villaverde Bajo (RF-13, RF-14).
- **Coordenadas congeladas** en un tren en marcha (posición dudosa, RF-20). Al renovarse, el tren puede tener mucho camino que recorrer. Se mueve como mucho durante 60 s (RF-11).
- **Un tren sobre su trazado en sentido inverso** (documentado por terceros): el sentido de marcha sale de su viaje, no del trazado, así que no se queda bloqueado (RF-12).
- **Retrasos con 24 h de desfase** (RF-18).
- **Viajes que cruzan la medianoche** (definición de día de servicio).
- **Un tren sin línea o sin viaje en el horario** (RF-19).
- **Un tren anunciado que no llega a salir** de su origen (RF-19).
- **Las vías o el horario no se pueden cargar** (RF-26, caso 4).
- **Un tren parado en una estación del borde** (RF-17).
- **Varios trenes juntos** en un andén o un tramo compartido (RF-21).
- **La pestaña en segundo plano** (RF-38).
- **El cambio de hora** del último domingo de octubre y de marzo (RNF-8).
- **El móvil del visitante pierde la conexión** (RF-26, caso 1) o **tiene la hora mal** (RF-30).
- **Vuelven los datos tras un corte** (RF-28).
- **Un estimado cuyo destino está dentro de la maqueta**, como Atocha o Chamartín: se da por llegado a su llegada prevista (RF-13).
- **El dispositivo no puede dibujar 3D** (RF-39).
- **El uso se acerca al límite gratuito** de un servicio (RNF-1).
- **Renfe cambia el formato del feed o su dirección:** la ingesta lo registra como fallo de Renfe (RF-3), y la web muestra los estados de RF-26.

## Fuera de alcance

- Metro, autobuses (EMT e interurbanos), aviones, tráfico y tiempo. Cada uno irá en su versión.
- Zona más allá de la M-30.
- Seguir un tren con la cámara, rebobinar el día, el panel «circulando ahora», la luz y el tiempo reales, y el modo noche.
- Tocar una estación para ver sus próximos trenes.
- Colocar los avisos sobre las líneas afectadas.
- Recuento de los trenes que circulan fuera de la maqueta.
- Accesos rápidos de cámara a sitios concretos.
- «Mi trayecto» y cualquier dato guardado en el navegador del visitante.
- Otros idiomas.
- Publicar por separado el informe de calidad de los datos o el conjunto de alturas como descarga.

## Criterios de finalización

- Todos los RF implementados, con los tests en verde.
- La web está publicada, y la ingesta lleva al menos 24 h seguidas funcionando sola, sin el portátil de Carlos. Su resumen (RF-3) da:
  - al menos un 99 % de los intentos esperados (4.320 en 24 h) hechos; los que no llegan a ejecutarse se toleran dentro de ese 1 %;
  - ningún fallo propio (ningún intento hecho que no pudiera guardar);
  - los fallos de Renfe y las descargas sin cambios contados aparte, que no cuentan para este criterio.
- RNF-4 comprobado en esas 24 h, y el uso real de cada servicio comparado con lo previsto en el plan (RNF-1).
- RNF-2 y RNF-3 medidos en el Vivo Y28 y apuntados en `docs/performance.md`.
- RNF-9 comprobado al menos en el Vivo Y28 (Chrome para Android) y en un navegador de escritorio. El resto, si se tiene a mano. Lo que no se pruebe se dice.
- Cada aspecto visual aprobado por Carlos en su móvil y apuntado en `docs/design.md` (RNF-11).
- `docs/credits.md` al día con todas las fuentes usadas, y la atribución y la licencia visibles en la web (RF-34, RF-35).
- La revisión de QA valida la versión RF por RF.
- El push, la publicación final y el anuncio los hace Carlos.

## Dudas

- Las cifras de carga (RNF-3), 5 s y 5 MB, son una propuesta razonable para una primera visita por wifi. Se medirán pronto en la v1, y si resultan imposibles o demasiado holgadas se ajustarán aquí con Carlos.

## Dudas resueltas

- **Trenes que no salen en el feed de viajes** (25/12/2026): no los hay. En la captura, los 953 trenes con posición salen siempre también en el de viajes, y los únicos viajes sin posición son los cancelados. Lo de que Renfe solo publica los que se desvían del horario no es cierto. Si algún día faltara uno, la ficha diría «sin retraso comunicado».
- **Interacción:** tocar un tren y ver su ficha. Las estaciones quedan para más adelante.
- **Movimiento:** continuo, siempre entre posiciones reales.
- **Retraso respecto a la realidad:** la ingesta descarga cada 20 s para acercarlo a 1 min, en vez de 1–2,5 min con una descarga por minuto.
- **Avisos una vez por minuto** (11/11/2026): cambian poco y pueden tener hasta 10 min (RF-33). Descargarlos cada 20 s gastaba CPU sin mejorar nada visible.
- **Borde de la maqueta:** los trenes entran y salen con un fundido, y no hay recuento de los de fuera.
- **Sin trenes:** un aviso de estado puesto por la web y los avisos de Renfe en un panel, sin colocarlos sobre el mapa.
- **Posición dudosa:** solo se indica en la ficha, para no cargar el diseño del mapa.
- **Antigüedad de los datos:** la del feed, siempre visible; la de cada tren, al tocarlo o pasar el cursor. Nada de cifras permanentes sobre cada vehículo. El principio 3 de la constitución se reescribe para decirlo así.
- **Trenes estimados:** como mucho 10 min. Después se desvanecen con aviso. Si les llega su llegada prevista, se dan por llegados.
- **Aparecer y desaparecer:** siempre con un fundido de alrededor de 1 s, en el borde y dentro de la maqueta.
- **Alturas con errores conocidos:** se dejan como están y documentadas.
- **Mapa base:** propio, recortado a la M-30, sin depender de un servicio de terceros en cada visita (necesario para el recorte de la maqueta).
- **Alcance:** la v1 termina publicada y funcionando sola.
- **Cámara:** libre dentro de la mesa, con «Volver a la vista general».
