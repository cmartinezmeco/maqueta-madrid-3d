# Rendimiento

Mediciones en dispositivos reales, con fecha y versión, para comparar entre versiones.

## Spec 001 · Escena 3D de prueba (09/11/2026)

**Dispositivo:** Vivo Y28, Chrome para Android, pantalla de 384×723 px CSS a ×1,875. Ahorro de batería desactivado. Conectado por Wi-Fi a la escena servida desde el portátil.

**Escena:** MapLibre GL 5.24 + deck.gl 9.4. Mapa base y edificios en 3D de OpenFreeMap (estilo "liberty"), 100 trenes de prueba sobre los trazados de Renfe, y un Web Worker que decodifica un ciclo real de feeds de Renfe cada 20 s.

**Sesión:** 15 s moviendo la cámara (arrastrar, girar, acercar y alejar).

### Escena completa (resolución ×1,875, edificios, 100 trenes)

| Sesión | fps medio | Peor tramo de 1 s | Memoria JS | Decodificación (mediana / máx.) | Notas |
|---|---|---|---|---|---|
| 1 (11:17) | 36,2 | 19 | 141 MB | 46 / 49 ms | vista general del centro |
| 2 (11:18) | 31,7 | 20 | 141 MB | 44 / 49 ms | sin recargar; Atocha |
| 3 (11:22) | 42,8 | 20 | 104 MB | 97 / 422 ms | tras recargar; cámara muy cerca, fuera de las vías |

- Mediana del fps medio: **36,2** (objetivo ≥ 30: cumple).
- Peor tramo de 1 s: **19–20** en las tres (objetivo ≥ 24: no cumple). **Veredicto: no.**
- La primera decodificación tras recargar costó 422 ms (JIT en frío); las siguientes, 30–50 ms. Va en un hilo aparte, así que no bloquea el dibujo.
- Tiempo hasta el primer tren: 9,4 s y 31,2 s (tras recargar). Incluye la carga del mapa base desde internet.
- Peso descargado: **no medible** con este método, porque las teselas de OpenFreeMap no exponen su tamaño a la página (cabecera `Timing-Allow-Origin`).

### Variante ligera: resolución ×1 (`?dpr=1`), edificios, 100 trenes (RF-36)

| Sesión | fps medio | Peor tramo de 1 s | Memoria JS | Notas |
|---|---|---|---|---|
| 1 (11:25) | 41,2 | 28 | 125 MB | Puente de Vallecas |
| 2 (11:26) | 44,1 | 31 | 125 MB | sin recargar; Arturo Soria |
| 3 (11:26) | 41,0 | 26 | 125 MB | sin recargar; Pueblo Nuevo |

- Mediana del fps medio: **41,2** (cumple ≥ 30). Peor tramo de 1 s: **26–31** (cumple ≥ 24). **Veredicto: sí.**
- Frente a la escena a resolución nativa: unos +5 fps de media y unos +8 en el peor tramo. Dibujar unas 3,5 veces menos píxeles elimina los tirones.
- Limitaciones: las tres sesiones se hicieron sin recargar la página entre ellas, y la cámara se movió por barrios fuera del centro (también con muchos edificios).

### Variante intermedia: resolución ×1,5 (`?dpr=1.5`), edificios, 100 trenes

| Sesión | fps medio | Peor tramo de 1 s | Memoria JS | Notas |
|---|---|---|---|---|
| 1 (11:30) | 41,7 | 32 | 125 MB | Pirámides |
| 2 (11:31) | 40,5 | 29 | 125 MB | sin recargar; Cementerio Sur, A-42 |
| 3 (11:31) | 45,6 | 29 | 125 MB | sin recargar; Plaza del Carmen (centro) |

- Mediana del fps medio: **41,7**. Peor tramo de 1 s: **29–32**. **Veredicto: sí.** Visualmente, claramente más nítida que ×1.
- **Posible sesgo:** las sesiones a resolución nativa fueron las primeras tras abrir la página (mapa aún cargándose); las de ×1 y ×1,5, posteriores y sin recargar, con buena parte del mapa en caché. Pendiente: repetir la resolución nativa con la caché caliente para separar ambos efectos.

### Conclusión

En un móvil de gama de entrada a media como el Vivo Y28, la escena con edificios en 3D y 100 trenes llega a 30 fps estables **si se dibuja a resolución ×1**. A la resolución nativa (×1,875), la media llega, pero hay tirones de hasta 19 fps al mover la cámara. Para la v1: resolución adaptativa, ×1 en móviles por defecto.
