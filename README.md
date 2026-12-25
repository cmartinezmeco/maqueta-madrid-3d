# Maqueta Madrid 3D

Los trenes de Cercanías de Madrid, en vivo, sobre una maqueta 3D de la ciudad: **[mapa.maquetamadrid3d.workers.dev](https://mapa.maquetamadrid3d.workers.dev)**

La maqueta es lo que hay dentro de la M-30, con sus edificios a su altura real. Los trenes circulan por las vías de verdad, con las posiciones que publica Renfe cada 20 segundos. Toca uno y verás su línea, su destino, su retraso y su próxima estación.

Es un proyecto personal. Renfe no participa en él ni lo respalda.

## Qué intenta hacer bien

- **No inventar nada.** Si un tren desaparece de los datos, se sigue por su horario y se marca como estimado. La hora y la antigüedad de los datos están siempre a la vista.
- **No saber nada de ti.** Sin cuentas, sin cookies y sin rastreo.
- **Costar cero.** Todo cabe en planes gratuitos, y los visitantes comparten una sola copia de los datos: la web nunca les hace preguntar a Renfe.
- **Ir bien en un móvil normal.** Las medidas están en [docs/performance.md](docs/performance.md).

## Cómo funciona

Tres Workers de Cloudflare descargan los datos de Renfe cada 20 segundos y los guardan en una base de datos D1. Otro sirve la web y esa copia. El navegador hace el resto: lee los datos, coloca cada tren sobre su vía y lo dibuja con MapLibre y WebGL. Cada día, GitHub Actions actualiza el horario y comprueba que todo sigue sano.

| Carpeta | Qué hay |
|---|---|
| `web/` | La web: la lógica de los trenes (`src/core/`, funciones puras con tests), el mapa y la interfaz |
| `workers/` | La ingesta, el servidor de la web y las migraciones de la base de datos |
| `tools/` | Los programas que preparan los datos: alturas, mapa, vías y horario; también las comprobaciones |
| `docs/` | Principios, diseño, rendimiento, fuentes y las especificaciones de cada parte |
| `analysis/`, `notebooks/`, `ingest/`, `prototype/` | El estudio previo, para saber si la idea era posible |

## Verla en tu ordenador

Hace falta Node 26.

```bash
cd web
npm ci
npm run dev
```

Abre http://localhost:5173. Usa los datos en vivo de la web publicada. Con `?simular=dia` verás una tarde grabada, sin depender de Renfe.

Para pasar todos los tests hacen falta también Python 3.12 o posterior, Chrome y las dependencias de cada carpeta (`npm ci` en `workers/ingest`, `workers/web`, `ingest` y `prototype/scene`, y `pip install -r requirements.txt`). Después:

```bash
tools/verify/verify.sh
```

## Cómo se hicieron los datos de la maqueta

El mapa, las vías y los edificios son una base de datos derivada de OpenStreetMap, con licencia [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Se pueden reproducir en este orden; cada programa explica al principio qué necesita:

1. **Alturas de los edificios:** [tools/heights](tools/heights/README.md), con los contornos de OpenStreetMap y el LiDAR del PNOA 2024.
2. **Vías y recorridos:** `tools/tracks/build_tracks.py`, que encaja los trazados de Renfe sobre las vías reales.
3. **Mapa y teselas:** `tools/basemap/build_basemap.py`, con [tippecanoe](https://github.com/felt/tippecanoe).
4. **Horario:** `tools/schedule/build.py`, con el horario que publica Renfe. Se repite solo cada día.

El resultado está en `workers/web/static/`.

## Licencias y fuentes

El código es [MIT](LICENSE). Los datos conservan su propia licencia:

- Origen de los datos de trenes: Renfe Operadora ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)).
- Mapa, vías y edificios: © OpenStreetMap contributors ([ODbL 1.0](https://www.openstreetmap.org/copyright)).
- Alturas: Obra derivada de PNOA 2024 CC-BY scne.es.

El detalle de cada fuente está en [docs/credits.md](docs/credits.md).

Si copias el repositorio, ten en cuenta que GitHub desactiva las tareas diarias tras 60 días sin actividad. Se reactivan con un clic.
