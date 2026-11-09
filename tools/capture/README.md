# Captura de los feeds de Renfe

Descarga cada 15 s los tres feeds GTFS-RT de Cercanías (posiciones, viajes y avisos) y los guarda tal cual en `data/capture/`, que no se sube al repositorio. Solo usa la biblioteca estándar de Python 3.

## Uso

Desde la raíz del repositorio:

```bash
python3 tools/capture/capture.py
```

- **Parar:** Ctrl+C. Termina el ciclo en curso y sale limpio. Un segundo Ctrl+C sale en el acto.
- **Reanudar:** el mismo comando. Sigue añadiendo datos sin sobrescribir; el rato parado queda como hueco de captura.
- Cada 10 minutos imprime un resumen (nuevas, sin cambios, fallos, espacio ocupado).
- Si quedan menos de 2 GB libres, se detiene solo.

Opciones: `--interval` (segundos entre ciclos), `--root` (carpeta de destino), `--summary-every`, `--min-free-gb`.

## Qué guarda

- `data/capture/AAAA-MM-DD/HH/<feed>-<hora UTC>.pb`: cada respuesta nueva, sin modificar. Las carpetas usan la hora UTC.
- `data/capture/log.jsonl`: una línea por intento, haya ido bien o mal (feed, hora UTC, duración, resultado, código HTTP, bytes, marca de tiempo de origen, hash, si cambió y error), más una línea al arrancar y otra al parar.

Resultados posibles: `ok`, `network_error`, `server_error`, `empty`, `unreadable`. Una respuesta idéntica a la anterior se registra como `ok` con `"changed": false` y no se guarda otra vez.

## Tests

```bash
python3 -m unittest discover -s tools/capture -t tools/capture
```
