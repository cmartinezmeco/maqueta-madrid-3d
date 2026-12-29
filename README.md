<p align="center"><a href="https://mapa.maquetamadrid3d.workers.dev"><picture><source media="(max-width: 600px)" srcset="docs/images/readme/1-portada-movil.svg"><img align="top" src="docs/images/readme/1-portada-ancha.svg" width="100%" alt="Maqueta Madrid 3D: los trenes de Cercanías de Madrid, en vivo, sobre una maqueta 3D de la ciudad. La portada repite media hora real del 9 de noviembre de 2026, 45 veces más rápida. Pulsa para abrir la maqueta."></picture></a><br><a href="#se-lee"><picture><source media="(max-width: 600px)" srcset="docs/images/readme/2-linea-1-movil.svg"><img align="top" src="docs/images/readme/2-linea-1-ancha.svg" width="20%" alt="Ir a «Cómo se lee»"></picture></a><a href="#se-mueve"><picture><source media="(max-width: 600px)" srcset="docs/images/readme/2-linea-2-movil.svg"><img align="top" src="docs/images/readme/2-linea-2-ancha.svg" width="20%" alt="Ir a «Cómo se mueve»"></picture></a><a href="#se-mide"><picture><source media="(max-width: 600px)" srcset="docs/images/readme/2-linea-3-movil.svg"><img align="top" src="docs/images/readme/2-linea-3-ancha.svg" width="20%" alt="Ir a «Cómo se midió»"></picture></a><a href="#por-dentro"><picture><source media="(max-width: 600px)" srcset="docs/images/readme/2-linea-4-movil.svg"><img align="top" src="docs/images/readme/2-linea-4-ancha.svg" width="20%" alt="Ir a «Por dentro»"></picture></a><a href="#verla-en-tu-ordenador"><picture><source media="(max-width: 600px)" srcset="docs/images/readme/2-linea-5-movil.svg"><img align="top" src="docs/images/readme/2-linea-5-ancha.svg" width="20%" alt="Ir a «En tu ordenador»"></picture></a><br><a name="se-lee"><picture><source media="(max-width: 600px)" srcset="docs/images/readme/3-se-lee-movil.svg"><img align="top" src="docs/images/readme/3-se-lee-ancha.svg" width="100%" alt="Cómo se lee. Cada tren lleva el color de su línea. Blanco con su color: posición real, publicada por Renfe. Medio transparente: posición estimada con su horario, 10 minutos como mucho. Gris y quieto: sin datos recientes. Al tocar un tren se ve adónde va, si llega tarde y su próxima parada."></picture></a><br><a href="https://mapa.maquetamadrid3d.workers.dev"><picture><source media="(prefers-reduced-motion: reduce) and (max-width: 600px)" srcset="docs/images/readme/4-toca-un-tren-movil-quieta.webp"><source media="(prefers-reduced-motion: reduce)" srcset="docs/images/readme/4-toca-un-tren-ancha-quieta.webp"><source media="(max-width: 600px)" srcset="docs/images/readme/4-toca-un-tren-movil.webp"><img align="top" src="docs/images/readme/4-toca-un-tren-ancha.webp" width="100%" alt="La web, vista de cerca junto a Atocha. Al tocar un tren de la C5 se abre su ficha: va a Móstoles-El Soto, a su hora, y su próxima estación es Atocha."></picture></a><br><a name="se-mueve"><picture><source media="(max-width: 600px)" srcset="docs/images/readme/5-se-mueve-movil.svg"><img align="top" src="docs/images/readme/5-se-mueve-ancha.svg" width="100%" alt="Cómo se mueve. Renfe dice dónde está cada tren cada 20 segundos, y ese dato va a saltos y a veces vuelve atrás. En la maqueta el tren avanza seguido y, si el dato retrocede, espera. El ejemplo son cinco minutos reales de un tren de la C2 entre Recoletos y Atocha."></picture></a><br><a name="se-mide"><picture><source media="(max-width: 600px)" srcset="docs/images/readme/6-se-mide-movil.svg"><img align="top" src="docs/images/readme/6-se-mide-ancha.svg" width="100%" alt="Cómo se midió la ciudad. Un avión barrió Madrid con un láser en 2024, y de esos puntos sale la altura de cada edificio. Primero el plano de OpenStreetMap, luego los puntos del láser y al final el edificio a su altura. De sus 52.228 piezas, entre edificios y partes de edificio, 48.314 están medidas con láser y las demás llevan la altura que da OpenStreetMap. El dibujo es AZCA, con la Torre Picasso a 157 metros."></picture></a><br><a name="por-dentro"><picture><source media="(max-width: 600px)" srcset="docs/images/readme/7-por-dentro-movil.svg"><img align="top" src="docs/images/readme/7-por-dentro-ancha.svg" width="100%" alt="Por dentro. Renfe publica sus datos. Tres programas en Cloudflare los recogen por turnos, uno cada 20 segundos. Se guarda una sola copia, la misma para todos los visitantes. Tu navegador coloca cada tren en su vía y lo dibuja. Todo cabe en planes gratuitos."></picture></a><br><a name="que-tal-funciona"><picture><source media="(max-width: 600px)" srcset="docs/images/readme/8-medido-movil.svg"><img align="top" src="docs/images/readme/8-medido-ancha.svg" width="100%" alt="Qué tal funciona. Intentos de descarga en un día: 4.320 de 4.320 el 26 de diciembre de 2026, sin ningún fallo propio y con 32 de Renfe. Antigüedad de los datos: 19 segundos de mediana y 21 como mucho, en 288 comprobaciones de ese día. Primera carga: 3,8 segundos y 1,50 MB, una carga en un Vivo Y28 con wifi. Fluidez: 46,6 imágenes por segundo en el mismo móvil, con la hora punta grabada. Tests: 702. Coste: 0 euros al mes."></picture></a></p>

<p align="center"><sub>Origen de los datos: Renfe Operadora, 9/11/2026 · © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> · Obra derivada de PNOA 2024 CC-BY scne.es</sub></p>

## Verla en tu ordenador

Solo hace falta [Node](https://nodejs.org) 26.

```bash
git clone https://github.com/cmartinezmeco/maqueta-madrid-3d.git
cd maqueta-madrid-3d/web
npm ci
npm run dev
```

Abre http://localhost:5173 y verás los trenes de ahora mismo, con los datos de la web publicada. Con http://localhost:5173/?simular=dia verás una tarde grabada, sin depender de Renfe.

## Dónde está cada cosa

| Carpeta | Qué hay |
|---|---|
| `web/` | La web: la lógica de los trenes (`src/core/`, funciones puras con tests), el mapa y la interfaz |
| `workers/` | La ingesta, el servidor de la web y las migraciones de la base de datos |
| `tools/` | Los programas que preparan los datos: alturas, mapa, vías y horario; también las comprobaciones |
| `docs/` | Principios, diseño, rendimiento, fuentes y las especificaciones de cada parte |
| `analysis/`, `notebooks/`, `ingest/`, `prototype/` | El estudio previo, para saber si la idea era posible |

Para saber más:

- [Los principios](docs/constitution.md) que todo cambio tiene que cumplir.
- [El diseño](docs/design.md), con cada decisión y lo que se descartó.
- [Las medidas](docs/performance.md) de velocidad, con el móvil y el método.
- [Las fuentes](docs/credits.md), con la licencia de cada una.
- [Los cambios](CHANGELOG.md) de cada versión.

<details>
<summary><b>Pasar todos los tests</b></summary>
<br>

Hacen falta también Python 3.12 o posterior, Chrome y las dependencias de cada carpeta: `npm ci` en `workers/ingest`, `workers/web`, `ingest` y `prototype/scene`, y `pip install -r requirements.txt`. Después, desde la raíz:

```bash
tools/verify/verify.sh
```

</details>

<details>
<summary><b>Rehacer los datos de la maqueta desde cero</b></summary>
<br>

El mapa, las vías y los edificios son una base de datos derivada de OpenStreetMap, con licencia [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Se pueden reproducir en este orden, desde la raíz del repositorio y con las dependencias de `requirements.txt`. Lo que se descarga va a `data/`, que no está en el repositorio. Cambia `AAAAMMDD` por la fecha del día en que descargues OpenStreetMap, la misma en todos los pasos.

1. **Contorno de la M-30 y alturas de los edificios.** Sigue la guía de [tools/heights](tools/heights/README.md), que usa los contornos de OpenStreetMap y el LiDAR del PNOA 2024. Es el paso más largo, porque el LiDAR se descarga a mano.
2. **Horario y estaciones**, a partir del horario que publica Renfe. En la web se repite solo cada día.
   ```bash
   mkdir -p data/gtfs/download
   curl -o data/gtfs/download/fomento_transit.zip https://ssl.renfe.com/ftransit/Fichero_CER_FOMENTO/fomento_transit.zip
   python3 tools/schedule/build.py --gtfs data/gtfs/download/fomento_transit.zip --out workers/web/dist/schedule
   ```
3. **Vías y recorridos.** Encaja los trazados de Renfe sobre las vías reales, que descarga de OpenStreetMap la primera vez.
   ```bash
   python3 tools/tracks/build_tracks.py --area data/osm/m30-outline-AAAAMMDD.json --rails data/osm/rails-tracks-AAAAMMDD.json
   ```
4. **Mapa y teselas.** Hace falta [tippecanoe](https://github.com/felt/tippecanoe). Usa el resultado de los tres pasos anteriores.
   ```bash
   python3 tools/basemap/build_basemap.py --area data/osm/m30-outline-AAAAMMDD.json --buildings-osm data/osm/buildings-m30-AAAAMMDD.json --osm data/osm/basemap-AAAAMMDD.json
   ```

El resultado queda en `workers/web/static/`, y el horario, en `workers/web/dist/schedule/`.

</details>

## Licencias y fuentes

El código es [MIT](LICENSE). Los datos conservan su propia licencia:

- Origen de los datos de trenes: Renfe Operadora ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)).
- Mapa, vías y edificios: © OpenStreetMap contributors ([ODbL 1.0](https://www.openstreetmap.org/copyright)).
- Alturas: Obra derivada de PNOA 2024 CC-BY scne.es.

El detalle de cada fuente está en [docs/credits.md](docs/credits.md).

Si copias el repositorio, ten en cuenta que GitHub desactiva las tareas diarias tras 60 días sin actividad. Se reactivan con un clic.

## In English

Madrid's commuter trains (Cercanías), live, on a 3D model of the city that runs in your browser: [open it](https://mapa.maquetamadrid3d.workers.dev). Trains move along the real tracks, from the positions Renfe publishes every 20 seconds. White trains are real positions, see-through ones are estimated from the timetable, and grey ones mean there is no recent data. Building heights come from an aerial laser survey. It has no accounts, no cookies and no tracking, and it runs entirely on free plans. This is a personal project, not affiliated with Renfe. The code is MIT.
