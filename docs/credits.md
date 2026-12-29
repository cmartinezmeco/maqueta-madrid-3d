# Créditos y fuentes de datos

Cada fuente que usa el proyecto, con su licencia y la atribución que pide. Los datos conservan su propia licencia; la licencia MIT del proyecto cubre solo el código.

## Renfe: Cercanías en tiempo real y horarios

- **Qué:** posiciones de los trenes, actualizaciones de viajes, avisos (GTFS-RT) y horarios de Cercanías (GTFS).
- **Dónde:** [data.renfe.com](https://data.renfe.com/) · [Ubicación de vehículos](https://data.renfe.com/dataset/ubicacion-vehiculos) · [Horarios de viaje](https://data.renfe.com/dataset/horarios-viaje-cercanias) · [Incidencias y avisos](https://data.renfe.com/dataset/incidencias-avisos) · [Horarios de Cercanías](https://data.renfe.com/dataset/horarios-cercanias)
- **Licencia:** [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), según cada dataset, y las [condiciones de reutilización](https://data.renfe.com/legal) del portal.
- **Atribución:** "Origen de los datos: Renfe Operadora", con la fecha de última actualización de los datos cuando se muestren.
- **Condiciones a respetar:** no desnaturalizar la información, no sugerir que Renfe respalda el proyecto y no eliminar los metadatos de fecha y condiciones.
- **En el repositorio:** algunas instantáneas reales en `test/fixtures/renfe/`, con la fecha de captura en el nombre, para los tests.

## OpenStreetMap: vías de tren

- **Qué:** geometría de las vías (`railway=rail`) dentro de un rectángulo que contiene la M-30, para compararla con los trazados de Renfe (spec 001, RF-39).
- **Dónde:** [OpenStreetMap](https://www.openstreetmap.org/), descargado una vez con la API pública [Overpass](https://overpass-api.de/).
- **Licencia:** [ODbL 1.0](https://www.openstreetmap.org/copyright). Una base de datos derivada que se publique debe ir también con ODbL.
- **Atribución:** "© OpenStreetMap contributors", con enlace a https://www.openstreetmap.org/copyright.
- **En el repositorio:** `workers/web/static/tracks.json`, los recorridos de Cercanías sobre las vías reales, obtenidos encajando los trazados de Renfe sobre las vías de OSM (`tools/tracks/build_tracks.py`). Es una base de datos derivada de OpenStreetMap y se publica con [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/); el fichero lo dice en su campo `license`. Las descargas originales se quedan en `data/osm/`.
- **En el repositorio, también:** `workers/web/static/tiles/`, las teselas del mapa de la maqueta (agua, parques, calles, edificios con sus alturas, vías y nombres), generadas con `tools/basemap/build_basemap.py` y recortadas a la M-30. Llevan ODbL por los datos de OpenStreetMap; las alturas son además «Obra derivada de PNOA 2024 CC-BY scne.es» (ver el apartado del IGN). Las dos atribuciones van en los metadatos de las teselas y en la web: en la cartela y en la hoja «Fuentes y privacidad».
- **También:** contornos de edificios, partes de edificio y recintos de estadio (`building`, `building:part`, `leisure=stadium`) dentro de la M-30, para calcular sus alturas con el LiDAR del IGN, y los tramos de la propia M-30 (`ref=M-30`), para trazar su contorno. Una base de datos derivada que se publique (contornos con alturas) irá con ODbL.

## IGN: LiDAR del PNOA (alturas de los edificios)

- **Qué:** nubes de puntos LiDAR de la tercera cobertura del PNOA (vuelo de Madrid de 2024, nivel de clasificación NPC02), para medir la altura de cada edificio dentro de la M-30.
- **Dónde:** [Centro de Descargas del CNIG](https://centrodedescargas.cnig.es/CentroDescargas/lidar-tercera-cobertura), hojas de 1×1 km en LAZ. La descarga es manual (la web tiene reCAPTCHA y un máximo de 20 ficheros por cesta).
- **Licencia:** [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), según la [licencia de productos del IGN](https://www.ign.es/resources/licencia/Condiciones_licenciaUso_IGN.pdf) (Orden FOM/2807/2015).
- **Atribución:** «Obra derivada de PNOA 2024 CC-BY scne.es», visible junto al mapa. Si se publica un conjunto de datos derivado, la misma frase va en sus metadatos.
- **En el repositorio:** nada; los ficheros se quedan en `data/lidar/pnoa-2024/`.

## EMT Madrid: autobuses (MobilityLabs)

- **Qué:** llegadas a parada en tiempo real (con la posición del autobús), paradas y líneas. En la spec 001 solo se usan unas pocas llamadas de prueba.
- **Dónde:** [EMT MobilityLabs](https://mobilitylabs.emtmadrid.es/), API `https://openapi.emtmadrid.es`. Requiere una cuenta personal; las credenciales no se publican.
- **Licencia:** no hay una licencia abierta clara. Lo que rige son las condiciones de uso. El OpenAPI declara "MIT license" sin aclarar a qué se aplica, y según terceros el catálogo de datos la marca como "Other (Not Open)".
- **Condiciones:** [condiciones de uso](https://mobilitylabs.emtmadrid.es/sip/terms-of-use). Permiten el uso comercial y no comercial, copiar los datos en servidores propios y difundirlos; prohíben manipularlos o falsearlos.
- **Atribución:** "Powered by EMT de Madrid", con enlace a https://www.emtmadrid.es/. El servicio pide además mencionar "EMT Madrid MobilityLabs" como fuente.
- **En el repositorio:** una respuesta real de llegadas a parada en `test/fixtures/emt/`, con la fecha en el nombre, para los tests. Contiene solo los campos `code` y `data`, sin datos de la cuenta. El resto de respuestas del sondeo se queda en `data/emt/`, fuera de git.

## OpenFreeMap: mapa base y edificios

- **Qué:** teselas vectoriales y estilo "liberty" (calles, edificios en 3D) para la escena de prueba de la spec 001.
- **Dónde:** [OpenFreeMap](https://openfreemap.org/), sin cuenta ni clave. Las teselas se piden desde el navegador de quien abre la escena.
- **Licencia de los datos:** OpenStreetMap ([ODbL](https://www.openstreetmap.org/copyright)), con esquema de [OpenMapTiles](https://github.com/openmaptiles/openmaptiles) (código BSD, diseño CC BY).
- **Licencia del estilo:** "liberty" es una variante de [osm-liberty](https://github.com/maputnik/osm-liberty), que deriva de OSM Bright. Según [openfreemap-styles](https://github.com/hyperknot/openfreemap-styles), su código es BSD 3-Clause y su diseño CC BY 4.0.
- **Recursos del estilo**, servidos por OpenFreeMap: tipografía Noto Sans (SIL Open Font License 1.1), iconos [Maki](https://github.com/mapbox/maki) (CC0 1.0) y relieve de [Natural Earth](https://www.naturalearthdata.com/) (dominio público).
- **Atribución:** "OpenFreeMap © OpenMapTiles Data from OpenStreetMap", con enlaces a openfreemap.org, openmaptiles.org y openstreetmap.org/copyright. El estilo la añade solo en el control de atribución del mapa, que debe quedar visible también en el móvil.
- **En el repositorio:** nada. El estilo se carga desde su URL al abrir la página y no se copia; si algún día se copia o se modifica dentro del repositorio, habrá que incluir sus avisos de licencia.
- **Condiciones:** [condiciones de uso](https://openfreemap.org/tos/). Sin clave ni registro. Es un servicio sin garantías que puede cerrar sin aviso; la alternativa sería alojar las teselas y el estilo, que tienen licencias abiertas.

## Librerías que viajan con la web

- **Qué:** [MapLibre GL JS](https://maplibre.org/) (BSD de 3 cláusulas), que dibuja el mapa, y [gtfs-realtime-bindings](https://github.com/MobilityData/gtfs-realtime-bindings) (Apache 2.0), con protobufjs y long, que lee los datos de Renfe.
- **Licencias:** los avisos completos, también los de las librerías que MapLibre lleva dentro, se publican con la web en `/licenses.txt`. Los genera `web/scripts/licenses.mjs` en cada compilación.

## Tipografía de las láminas del README

- **Qué:** [Archivo](https://github.com/Omnibus-Type/Archivo), de Omnibus-Type (© 2020 The Archivo Project Authors). Las láminas de `docs/images/readme/` llevan dentro solo las letras que usan. La web no la utiliza.
- **Licencia:** [SIL Open Font License 1.1](https://openfontlicense.org/).
- **El resto de las láminas** sale del propio proyecto: la maqueta de la web, media hora de trenes reales (09/11/2026), los contornos de OpenStreetMap y las alturas del PNOA. Llevan las mismas atribuciones que la web, al pie de las láminas en el README.
