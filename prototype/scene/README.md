# Escena 3D de prueba (spec 001)

Escena desechable para medir el rendimiento en el móvil: mapa con edificios en 3D, 100 trenes de prueba y la decodificación real de los feeds de Renfe en un Web Worker. Resultados en [docs/performance.md](../../docs/performance.md).

## Arrancar

Desde esta carpeta:

```bash
npm install
npm run prepare-data
npm run dev
```

`prepare-data` copia a `public/data/` (fuera de git) los trazados del GTFS estático y los últimos ciclos capturados de Renfe, así que necesita `data/gtfs/` y `data/capture/` en la raíz del repositorio. Solo lee de ahí; no afecta a una captura en marcha.

La escena queda en http://localhost:5173/. Variantes por la dirección: `?dpr=1.5`, `?edificios=no`, `?trenes=50`.

## Abrirla desde el móvil (WSL)

Las direcciones "Network" que muestra Vite son internas de WSL y el móvil no llega a ellas. Hay que reenviar el puerto desde Windows:

1. En WSL, la IP de WSL: `hostname -I` (la primera). Cambia al reiniciar WSL.
2. En PowerShell **como administrador**, reenviar el puerto 5173 de Windows a WSL:

   ```powershell
   netsh interface portproxy add v4tov4 listenport=5173 listenaddress=0.0.0.0 connectport=5173 connectaddress=<IP de WSL>
   ```

3. Permitir el puerto 5173 de entrada en el cortafuegos de Windows.
4. En el móvil, conectado a la misma Wi-Fi: `http://<IP del portátil en la red del router>:5173/` (la IP de Windows, con `ipconfig`).

Para deshacerlo: `netsh interface portproxy delete v4tov4 listenport=5173 listenaddress=0.0.0.0` y quitar la regla del cortafuegos.
