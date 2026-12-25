# Diseño visual

Decisiones de diseño aprobadas hasta ahora. Se decidieron sobre maquetas de prueba, de una en una, y cada una se confirma en el móvil de referencia (Vivo Y28) al construir la v1.

## Dirección general

- **Maqueta de estudio con tonos de Madrid** (variante A2): la ciudad se ve como una maqueta física, no como un mapa realista.
- Descartados como estilo por defecto: el aspecto nocturno (quizá más adelante como modo automático cuando sea de noche en Madrid), el realista tipo navegador ("no dice nada") y el horizonte con cielo y sierra.

## Maqueta

- **Recorte:** solo la zona dentro de la M-30, apoyada sobre una superficie neutra (la «mesa», `#cbc4b8`), con un borde marcado y una sombra suave.
- **Canto, una peana gruesa** (opción C, elegida el 25/12/2026): la maqueta tiene grosor en 3D, con una capa clara de yeso sobre una base de madera, y una línea marrón fina en el borde. En pantalla mide lo mismo a cualquier distancia y cae hacia la mesa, así que no tapa nada. Descartados: borde plano y tablero fino.
- **Suelo y agua:** arena (`#e4d6c1`, `#ddcdb4`) y agua gris azulada (`#a8bfc7`).
- **Parques:** verde musgo oscuro y plano, sin volúmenes extra (`#7a8a58`; bosques `#66764a`).

## Vista general

- **Inclinada 38° y girada −10°, ajustada a la forma de la maqueta** (opción A, elegida el 24/12/2026): ocupa todo el hueco libre entre la línea de estado y la atribución, un 34 % más de superficie que antes en el Vivo Y28. Descartados: más desde arriba (25°), que llena más pero parece un mapa plano, y más tumbada (50°), que aprieta el norte.

## Edificios

- **Alturas medidas**, sacadas de OpenStreetMap y del LiDAR del PNOA 2024 ([tools/heights](../tools/heights/README.md)).
- **Tonos terracota y ocre**, distintos de un edificio a otro, elegidos por su posición para que no cambien entre visitas: `#efd9b6`, `#e7c49b`, `#ddb084`, `#e9cba6`, `#d39d72` y `#f2e2c6`.
- **De lejos, tonos apagados** (opción A, elegida el 25/12/2026): en la vista general los mismos tonos se acercan al del suelo y las sombras se suavizan, para que destaquen las vías y los trenes. Entre los zooms 12,3 y 13,6 recuperan poco a poco sus colores. Descartados: un solo color de arcilla y ocultar los edificios de lejos.
- **De lejos, menos detalle** (25/12/2026): hasta el zoom 13 no se dibujan los edificios de menos de 60 m² y los contornos se simplifican 6 m, para que el móvil vaya fluido ([medidas](performance.md)). Las alturas y los tonos no cambian, y los monumentos se quedan como están.
- **Monumentos históricos en piedra blanca** (`#f7f2e8`), con moderación: solo nueve.
  - Palacio Real
  - Catedral de la Almudena
  - Palacio de Cibeles
  - Edificio Metrópolis
  - Antigua estación de Atocha
  - Museo del Prado
  - Real Casa de Correos
  - Banco de España
  - San Francisco el Grande

  El Bernabéu y las Torres KIO no van en blanco, porque la piedra no encaja con el cristal y el hormigón, pero conservan su nombre.

## Nombres

- **Jerarquía:**
  - **Siempre visibles:**
    - Cinco nodos ferroviarios: Atocha, Chamartín, Príncipe Pío, Nuevos Ministerios y Méndez Álvaro.
    - Tres anclajes: Retiro, Madrid Río y Sol.
    - Lugares conocidos: el Santiago Bernabéu, el Palacio Real, la Puerta de Alcalá y las Torres KIO.
  - **Solo al acercarse:** el resto de estaciones, como Recoletos, Delicias o Pirámides.
- **Estilo** (confirmado en el Vivo Y28 el 11/11/2026): «placa invertida», con texto crema (`#fbf4e6`) sobre un halo sepia oscuro (`#3b2a1c`), nítido, sin cajas y con los lugares en negrita. Los nombres de los parques van en crema sobre un halo verde (`#f3ead6` sobre `#55633d`). Descartados al confirmarlo: tinta sepia sobre halo crema y placas sepia (en la vista general tapaban la maqueta).
- **A la derecha de su punto**, menos Chamartín, que va a la izquierda (opción A, elegida el 24/12/2026): a la derecha se cortaba en el móvil. Descartados: encima del punto y encoger la maqueta.
- **De pie**, mirando a la cámara. Más adelante se probará que se tumben al mirar desde arriba.

## Botón «Volver a la vista general»

- **Pastilla sepia arriba a la derecha** (opción B3, elegida el 11/11/2026): fondo `#3b2a1c`, texto crema `#fbf4e6` «Vista general» y un icono propio (la mesa de la maqueta en perspectiva). **Solo aparece cuando el visitante se ha movido** de la vista general, con un fundido corto, y lleva la cámara de vuelta en ~1 s (RF-37). Descartados: botón redondo solo con icono y pastilla crema abajo.

## Tejadillos

- **Losa flotante translúcida** (opción R3, elegida el 11/11/2026): las construcciones que en OSM son solo tejado (`building=roof`: marquesinas de andén, la estación de autobuses de Plaza de Castilla, gasolineras) se dibujan como una losa semitransparente a la altura medida de su techo, con el hueco libre debajo. Así se ven las vías, los andenes y los trenes también desde arriba. El grosor de la losa (1 m) es una convención de dibujo, no una medida. Descartados: bloque macizo hasta el suelo y losa opaca.

## Vías

- **Vía neutra de maqueta** (opción A, elegida el 11/11/2026 en el Vivo Y28): una línea marrón oscuro (`#4a3a2c`) con un borde claro (`#f4ecdf`). Las líneas que pasan por cada tramo se escriben a lo largo de la vía al acercarse, por ejemplo «C3 · C4» (RF-8). Descartados: hilos de colores en paralelo y lecho de balasto con hilos.
- **Túneles «fantasma»** (opción T2, elegida el 11/11/2026): la misma vía, continua y semitransparente, dibujada por encima de los edificios, como si se viera a través de ellos. Así los túneles no quedan cortados por las manzanas. Los nombres de las líneas también van por encima. Descartados: vía discontinua y línea de puntos.
- Para el metro, más adelante, sí se usará el color de cada línea y su logotipo con el número, porque es como la gente lo reconoce.

## Trenes

- **Forma: un Civia dibujado a tinta** (opción C, elegida el 25/12/2026): cinco coches que se doblan con la vía, con las medidas y el aspecto del Civia de Cercanías, en papel crema (`#fbf4e6`) y con las aristas en tinta sepia (`#2e2016`). Las líneas salen del propio modelo 3D. Las medidas son las de la serie 465 en el [Anuario del Ferrocarril 2010](https://vialibre-ffe.com/pdf/06Anuario2010_MR06.pdf), y la forma es un dibujo propio. Sin logo de Renfe. Todos los trenes llevan esta forma, aunque circulen otros modelos: el feed no dice cuál es cada uno. Descartados: el Civia y el 446 pintados con sus colores reales.
- **Tamaño:** un 35 % mayor que el real de cerca, y desde lejos al menos 30 × 7 píxeles, para que siempre se vean.
- **Color: el de su línea en el borde** (opción B, elegida el 25/12/2026): el tren es blanco (`#fffdf7`), y llevan el color oficial de su línea los morros, una franja lateral y un borde alrededor, con un hilo de tinta por fuera. El borde mide lo mismo en pantalla a cualquier distancia, y de lejos el color cubre medio vagón en cada punta. Así destacan sobre los edificios y se sabe de qué línea es cada uno. Descartados: todos en rojo, enteros del color de su línea, contorno grueso solo de tinta y franja en el techo.
- **En los túneles, igual que fuera** (opción A, elegida el 25/12/2026): el mismo tren, dibujado por encima de los edificios. Dentro de la M-30 van en túnel unos 20 de cada 23, y la vía «fantasma» ya indica que ese tramo es un túnel. Descartados: tren semitransparente y tren hueco.
- **Trenes que coinciden, cada uno a su lado** (opción B, elegida el 25/12/2026): de lejos cada tren va por la derecha de su vía, y al acercarse vuelve a su sitio. Es una convención de dibujo, no un dato de Renfe. Si aun así se solapan, uno va siempre por encima del otro. Van sobre las vías, los nombres de las líneas y los puntos de las estaciones, y debajo de los nombres de los lugares. Los semitransparentes que van por la superficie quedan debajo de los nombres de las líneas, porque dibujarlos dos veces los volvería opacos. Descartados: uno sobre otro, centrados en la vía, y por encima de los nombres.
- **Estimados, semitransparentes** (opción A, elegida el 25/12/2026): el mismo tren al 50 % de opacidad, con su color de línea. Se nota a cualquier distancia y dice lo que es: una posición menos segura. Descartados: borde a trozos y tren hueco.
- **Parados, enteros en gris** (25/12/2026): sin conexión o con datos con retraso, todos los trenes se quedan quietos y pierden el color, también el cuerpo blanco. No se confunden con la C8, que solo tiene gris el borde y las puntas. Los estimados siguen semitransparentes también en gris, para que no parezcan posiciones reales (RF-16).

## Hora de los datos y fuentes

- **Cartela de museo** (opción B, elegida el 25/12/2026): una tarjeta crema (`#fbf4e6`) apoyada en la mesa, abajo a la izquierda, con el título «Cercanías de Madrid», la hora y la antigüedad de los datos, «Origen de los datos: Renfe Operadora» y las fuentes del mapa. Sustituye a la caja blanca de atribución. Al acercarse se encoge, y las fuentes del mapa pasan a un botón «Fuentes» (ver «Fuentes y privacidad»). Descartados: texto escrito en la mesa, que cuesta leer sobre los edificios, y placa sepia.
- **Avisos de estado, en una franja sepia sobre la cartela** (opción B, elegida el 25/12/2026): fondo `#3b2a1c` y texto crema, con el título de la spec (RF-26) y una segunda línea que explica qué pasa. Mientras hay un aviso, las fuentes del mapa pasan al botón «Fuentes», para no tapar la maqueta. Descartados: dentro de la cartela, demasiado discreto, y placa aparte arriba.
- **Dos avisos más** (25/12/2026), en la misma franja: «No se han podido cargar las vías» y «Ahora no hay trenes dentro de la maqueta», con cuántos hay en marcha fuera de la M-30.
- **El número de la C8, en tinta** (opción A, elegida el 25/12/2026): sobre su gris, la letra oscura contrasta más (4,3:1) que la crema (3,6:1). Descartado: oscurecer el gris, porque dejaría de ser el color de Renfe.

## Ficha del tren

- **Una cartela propia encima de la de los datos** (opción A, elegida el 25/12/2026): el mismo papel crema, con el lado izquierdo del color de la línea. Lleva la línea y el destino en grande, el retraso en negrita, la próxima estación y, más pequeño, si la posición es real o estimada y su antigüedad. Mientras está abierta, las fuentes del mapa pasan al botón «Fuentes», y si tapa al tren elegido, la maqueta sube. Descartados: etiqueta que acompaña al tren, que tapa la maqueta, y ficha unida a la cartela, que oculta su título.
- **Un alfiler marca el tren elegido:** bola del color de su línea y aguja de tinta sepia. Acompaña al tren mientras la ficha está abierta.
- **Varios trenes juntos: se abre la ficha del más cercano, con los demás debajo** (opción C, elegida el 25/12/2026): una línea «También aquí:» con el número de cada una de las otras líneas en su color; al tocar uno, la ficha y el alfiler pasan a ese tren. Si dos trenes son de la misma línea, se añade su destino. Descartados: una lista previa para elegir, que siempre pide un toque más, y un menú junto al dedo, que tapa la maqueta.
- **Resumen al pasar el cursor, una etiqueta crema junto a él** (opción A, elegida el 25/12/2026): la ficha en pequeño, con el lado del color de la línea, la línea y el destino, y si la posición es real o estimada con su antigüedad. Solo en ordenador: en el móvil, tocar un tren abre directamente la ficha. Descartados: etiqueta sepia, que se confunde con los avisos y los nombres, y fijo sobre la cartela, que obliga a apartar la vista del tren.

## Avisos de Renfe

- **Señal, una pastilla sepia arriba a la izquierda** (opción B, elegida el 25/12/2026): «4 avisos», a juego con «Vista general», que sale a la derecha. Cuenta los de las líneas y los de las estaciones de la maqueta. Sin avisos no aparece; si Renfe deja de darlos, dice solo «Avisos» y el panel lo explica. Descartados: una línea dentro de la cartela, que la hace más alta, y una lengüeta sobre la cartela, que roza la maqueta.
- **Panel:** una hoja crema bajo la pastilla, con la hora y la antigüedad de los avisos; primero los de las líneas, con su número en su color, y después los de las estaciones, con su nombre. El texto es el de Renfe, sin retocar. Ocupa como mucho media pantalla y se desplaza por dentro. Abrirlo cierra la ficha del tren, y al revés.

## Fuentes y privacidad

- **Los créditos del mapa, a la vista en la vista general y plegados al moverse** (opción A, elegida el 25/12/2026): en la cartela, con un botón «Más»; al acercarse, con un aviso de estado o con la ficha de un tren abierta, pasan al botón «Fuentes». «Origen de los datos: Renfe Operadora» no se pliega nunca. Descartados: plegarlos también solos a los 8 segundos, porque la cartela cambiaba sin tocar nada, y dejarlos siempre a la vista, que tapa más de cerca.
- **Hoja «Fuentes y privacidad»:** los dos botones abren la misma hoja crema que los avisos, encima de la cartela, con cada fuente, su licencia y qué pasa con la privacidad. Solo hay una cosa abierta a la vez: la ficha, los avisos o las fuentes.

## Para el futuro

- Rótulos con estilo de azulejo.
- Árboles de maqueta.
