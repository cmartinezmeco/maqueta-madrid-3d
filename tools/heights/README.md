# Alturas de los edificios (M-30)

Calcula la altura de cada edificio de OpenStreetMap dentro de la M-30 a partir del LiDAR del PNOA de 2024. Todo lo que descarga y genera va a `data/`, que no se sube al repositorio.

## Pasos

Desde la raíz del repositorio, con el entorno `.venv` (las dependencias están en `requirements.txt`):

1. **Hojas LiDAR (a mano).** Las 78 hojas de [tiles-m30.txt](tiles-m30.txt) se descargan del [Centro de Descargas del CNIG](https://centrodedescargas.cnig.es/) (LiDAR del PNOA, tercera cobertura, vuelo de Madrid de 2024; ficheros `PNOA_2024_MAD_<hoja>_H30_NPC02.LAZ`) a `data/lidar/pnoa-2024/`. Hay que hacerlo a mano: la web tiene un reCAPTCHA y deja como mucho 20 ficheros por cesta. Ocupan unos 5,5 GB. Para saber cuáles faltan:
   ```bash
   .venv/bin/python tools/heights/lidar_grids.py check data/lidar/pnoa-2024
   ```
2. **Rejillas.** Convierte las nubes de puntos en dos rejillas (techos a 1 m y suelo a 2 m), unos 540 MB en `data/heights/grid/`. Solo hay que repetirlo si cambian las hojas.
   ```bash
   .venv/bin/python tools/heights/lidar_grids.py build data/lidar/pnoa-2024 data/heights/grid
   ```
3. **Contorno de la M-30 y edificios de OpenStreetMap** (Overpass; pon la fecha del día en los nombres):
   ```bash
   .venv/bin/python tools/heights/m30_outline.py fetch data/osm/m30-ways-AAAAMMDD.json
   .venv/bin/python tools/heights/m30_outline.py build data/osm/m30-ways-AAAAMMDD.json data/osm/m30-outline-AAAAMMDD.json
   .venv/bin/python tools/heights/osm_footprints.py fetch data/osm/m30-outline-AAAAMMDD.json data/osm/buildings-m30-AAAAMMDD.json
   ```
   Overpass falla a menudo con errores 502 o 504: la descarga va en 9 trozos y reintenta cada uno con esperas crecientes. Si no lo consigue, no deja ningún archivo a medias.
4. **Alturas:**
   ```bash
   .venv/bin/python tools/heights/build_heights.py --osm data/osm/buildings-m30-AAAAMMDD.json --outline data/osm/m30-outline-AAAAMMDD.json --grid data/heights/grid --out data/heights/heights-m30.geojson
   ```
   Con los mismos datos de entrada y las mismas versiones de las librerías (el resumen guarda las dos cosas), el resultado sale idéntico byte a byte.

## Resultado

`data/heights/heights-m30.geojson`, en longitud y latitud, con un elemento por contorno medido:

| Campo | Qué es |
|---|---|
| `osm_id` | El elemento de OpenStreetMap del que sale (`way/123`, `relation/45`). |
| `kind` | `building` (edificio), `part` (parte de edificio), `rest` (lo que queda de un edificio sin cubrir por sus partes) o `stadium` (recinto de estadio sin edificios dentro). |
| `h` | Altura en metros sobre el suelo: percentil 90 del techo. |
| `h_max` | El punto de techo más alto (remates, antenas, a veces una grúa). Vacío (`null`) si la altura viene de OSM. |
| `min_h` | Altura de la cara inferior en las partes que flotan (voladizos, pasarelas); 0 en el resto. |
| `source` | `lidar` si se ha medido, `osm` si sale de la etiqueta `height` o de las plantas × 3 m. |

Al lado se escribe `heights-m30.summary.json`, con los datos de entrada y su huella SHA-256 (también la de las rejillas), las versiones de las librerías, las reglas aplicadas y los recuentos.

## Cómo se mide

- **Altura** = percentil 90 de las celdas de techo (clase 6) cuyo centro cae dentro del contorno − mediana del suelo (clase 2) en un rectángulo 40 m más grande que el contorno por cada lado (mediana de las celdas de 2 m, que ya son medias de sus puntos). El percentil 90 evita que una antena o una grúa estiren todo el edificio; para eso está `h_max`.
- **Sin LiDAR suficiente** (menos de 8 celdas, o menos de 1,5 m de altura), se usa la altura que trae OSM, marcada como `osm`. Si OSM tampoco la trae, el contorno se descarta y se cuenta en el resumen. Nada se inventa.
- **LiDAR imposible:** si una parte mide por debajo de su propia base (`min_height`), la medida no es suya y se usa la altura de OSM. Pasa en las torres inclinadas dibujadas planta a planta, como las Torres KIO: de cada planta solo se ve desde arriba una franja estrecha, y por ella el LiDAR ve las plantas de abajo. Corregido el 11/11/2026; antes esas plantas se descartaban.
- **Partes de edificio:** si las partes cubren al menos la mitad de un edificio, se usan ellas en su lugar. Lo que quede sin cubrir (a menudo una torre que nadie dibujó como parte) se mide aparte si pasa de 30 m². Si ese resto no se puede medir con LiDAR, se descarta: la altura de OSM del edificio suele ser la de la torre entera y daría un bloque inventado. Si las partes cubren menos de la mitad, salen el edificio y sus partes, que se solapan.
- **Lo que hay dibujado encima:** el LiDAR solo ve el techo más alto. Por eso cada contorno se mide solo en la zona que no tapan otros dibujados encima de él:
  - una forma más pequeña que cae dentro (la torre de un podio, las partes de un edificio);
  - una forma que, según OSM, empieza por encima de donde termina esta (`min_height` mayor o igual que su altura), como en las torres dibujadas planta a planta.

  Si queda muy poco por medir, se usa la altura de OSM. Así, cuando las partes están bien dibujadas, un podio no sale a la altura de su torre. En la Torre Emperador Castellana, dibujada planta a planta, se mide el remate y cada planta lleva su altura de OSM.
- **Estadios:** el recinto se usa solo si menos del 30 % tiene edificios dibujados dentro. Con los datos de 2026 no aporta ningún elemento: el Bernabéu sale de su propio contorno de edificio, y el único recinto vacío (Estadio Nacional Complutense) no tiene gradas que medir ni altura en OSM. Se mantiene por si el mapa crece.
- **Borde de la M-30:** un contorno entra si su punto interior cae dentro.

## Comprobación (OSM del 09/11/2026)

52.228 contornos: 48.314 medidos con LiDAR, 3.914 con la altura de OSM y 589 descartados. 1.253 se han medido quitando lo que tienen encima. El cálculo tarda menos de 1 min, y las rejillas, unos 3 min.

| Edificio | `h` | `h_max` | Oficial |
|---|---|---|---|
| Torre Picasso | 157,1 m | 163,2 m | 157 m |
| Puerta de Europa Este (KIO) | 114,9 m | 115,5 m | 114 m |
| Edificio Telefónica | 87,3 m | 88,5 m | 89 m |
| Edificio España | 108,8 m | 108,9 m | 117 m |
| Torre de Madrid | 127,5 m | 134,9 m | 142 m |
| Torre Emperador Castellana (remate) | 224,0 m | 226,9 m | 230 m |

`tools/heights/tests/test_known_buildings.py` comprueba esta tabla.

## Limitaciones conocidas

- **Torres con remate:** el percentil 90 da algo menos que la altura oficial. `h_max` se acerca más, pero las antenas finas apenas dejan puntos en el LiDAR y tampoco llegan del todo (Torre de Madrid: 134,9 m frente a 142). Y al revés: una grúa o una antena sobre la azotea suben `h_max` por encima de la altura oficial (Torre Picasso: 163,2 m frente a 157).
- **Tejadillos sueltos** (`building=roof`: marquesinas, andenes, gasolineras) salen aquí como un bloque macizo hasta su techo. La maqueta los dibuja como una losa translúcida a esa altura, con el hueco libre debajo (ver `docs/design.md`).
- **Edificios subterráneos** (`location=underground`) se dejan fuera: el LiDAR no los ve, y dibujarlos sobre el suelo sería inventar un volumen.
- **Torres inclinadas** (las KIO): la extrusión es vertical, así que la forma es aproximada.
- **Podios cuyas partes no coinciden con la torre real:** si en OSM la torre está dibujada más pequeña o desplazada respecto a la real, la zona del podio que queda visible incluye techo de la torre, y el podio sale demasiado alto. Con los datos de 2026 pasa en unos 15 de los contornos medidos así. El peor es el podio de las Torres de Colón (`way/336921969`, 9 m en OSM), que sale con 111,6 m.
- **Edificios bajo tierra sin `location=underground`:** algunos solo llevan `layer=-1` (por ejemplo, un supermercado bajo otros edificios) y salen como un bloque sobre el suelo. `layer=-1` no siempre significa subterráneo en OSM, así que no se filtra por esa etiqueta.
- **Etiquetas de OSM que no cuadran con el LiDAR:** a veces una parte dice tener 1 planta pero el LiDAR ve 20 m, porque es un ático sobre otro edificio sin `min_height`. Gana el LiDAR, que mide el techo real, aunque el volumen llegue hasta el suelo.
- **El LiDAR es de 2024:** lo construido o derribado después no aparece, o aparece con la altura de OSM.

## Licencias y atribución

- **Contornos:** © OpenStreetMap contributors, [ODbL 1.0](https://www.openstreetmap.org/copyright). El resultado es una base de datos derivada: si se publica, va con ODbL.
- **Alturas:** LiDAR del PNOA, © Instituto Geográfico Nacional, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Atribución: «Obra derivada de PNOA 2024 CC-BY scne.es».

Detalle en [docs/credits.md](../../docs/credits.md).

## Tests

```bash
.venv/bin/python -m pytest tools/heights
```

Usan datos sintéticos. `test_known_buildings.py` compara con alturas oficiales y se salta solo si no existe `data/heights/heights-m30.geojson`.
