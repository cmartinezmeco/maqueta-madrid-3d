# Investigación: API de la EMT Madrid (MobilityLabs)

Consultado el 09/11/2026. Leyenda: **[V]** documentación oficial de la EMT · **[T]** terceros · **[I]** inferencia.

## Respuesta corta

La API no tiene un endpoint de posiciones de toda la red. Las coordenadas de cada autobús solo aparecen en las llegadas a una parada, consultando parada por parada. Con la cuota diaria que citan terceros, reconstruir la red entera cada minuto no es posible; con unas pocas líneas, sí. La EMT publica posiciones en GTFS-RT para Google Maps, pero no se ha encontrado un feed público.

## 1. Posiciones directas
- **[V]** El OpenAPI oficial tiene 16 rutas bajo `/transport/busemtmad/` (paradas, alrededores, llegadas, calendario, incidencias, líneas, rutas, horarios, viajes, planificador). Ninguna es de vehículos ni de posiciones. ([openapi.json](https://datos.emtmadrid.es/m360-swagger/openapi.json))
- **[T]** La posición de cada autobús viene en la respuesta de llegadas (`Arrive[].geometry`). ([emt-madrid-collector](https://github.com/aiambo08/emt-madrid-collector))

## 2. Llegadas a parada
- **[V]** `POST /v2/transport/busemtmad/stops/{stopId}/arrives/{lineArrive}/` sobre `https://openapi.emtmadrid.es`. La respuesta incluye:
  - `geometry`: "GEOJSON coordinates of busPosition";
  - `DistanceBus`: metros hasta la parada;
  - `bus`: número de vehículo;
  - 999999 significa más de 45 min (90 en las nocturnas).

  Algunas descripciones de campos están cambiadas en el Swagger; hay que comprobarlas con la API real.
- **[V]** La ficha del dataset cita la ruta en v3: `/v3/transport/busemtmad/stops/<stopId>/arrives/all/`. Hay discrepancia entre v2 y v3. ([dataset](https://datos.emtmadrid.es/dataset/tiempo-real-para-autobuses-de-emt))
- **[T]** Cuerpo de la petición: `{"cultureInfo":"ES","Text_StopRequired_YN":"N","Text_EstimationsRequired_YN":"Y","Text_IncidencesRequired_YN":"N"}`.
- Tamaño de la red:
  - **[V]** 229 líneas ([Ayuntamiento, cuentas de 2024](https://diario.madrid.es/blog/notas-de-prensa/emt-madrid-cierra-sus-cuentas-anuales-de-2024-con-record-de-viajeros-y-resultado-positivo/)).
  - **[T]** Unas 11.000 paradas y unos 2.100 autobuses (cartas de servicio; los PDF no se pudieron abrir).
- **[I]** Peticiones necesarias por instantánea:
  - todas las paradas: unas 11.000;
  - unas 5 paradas por sentido y línea: unas 2.300;
  - frente a una cuota de 14 a 104 por minuto (punto 5).
  - Medido después con la cuenta real (líneas 27 y 34): unas 14 peticiones por línea, incluido un margen para el movimiento de los autobuses. Para 229 líneas son unas **3.200**, la cifra que usa [viability.md](../../viability.md). La estimación de 2.300 se queda corta.

## 3. GTFS-RT
- **[V]** La EMT envía posiciones en GTFS-RT a Google Maps desde el 17/03/2025, "para todas las líneas". No se da ninguna URL pública. ([nota de la EMT](https://www.emtmadrid.es/Noticias/Madrid-cuenta-con-la-posicion-de-los-autobuses-de.aspx))
- **[V]** El único GTFS-RT público encontrado es de avisos de servicio, no de posiciones: `https://openapi.emtmadrid.es/v1/bus/servicealerts/proto`. ([dataset](https://datos.emtmadrid.es/dataset/tiempo-real-para-autobuses-de-emt), [Mobility Database](https://mobilitydatabase.org/feeds/gtfs_rt/mdb-3102))
- El CRTM publica el GTFS estático de la EMT. ([CRTM](https://datos.crtm.es/datasets/868df0e58fca47e79b942902dffd7da0))
- Contacto que figura en la ficha oficial: mobilitylabs@emtmadrid.es.

## 4. Autenticación
- **[V]** Login: `GET /v3/mobilitylabs/user/login/` con las cabeceras `email` y `password`, o `X-ClientId` (con guion) y `passKey`. Devuelve `accessToken`, `tokenSecExpiration` (se extiende con cada uso) y `apiCounter`. El resto de llamadas llevan la cabecera `accessToken`.
- **[T]** Duración observada: unas 24 h. Sin token se recibe HTTP 200 con `"code":"80"`, así que hay que mirar `code` y no el estado HTTP. ([spain-api-atlas #38](https://github.com/spain-os/spain-api-atlas/issues/38))
- **[V]** Las condiciones exigen un identificador personal que se debe custodiar en secreto. ([condiciones](https://mobilitylabs.emtmadrid.es/sip/terms-of-use))

## 5. Límites
- **[V]** Sin cifras en la documentación; solo el contador `apiCounter` ("Counter and limit of daily Api uses"). Ante un uso "indebido o abusivo", la EMT puede bloquear el identificador (condiciones, 5.4).
- **[T]** 20.000 peticiones al día con usuario genérico y 150.000 con credenciales de App. La cifra buena es la que devuelve el login: 250.000 con la app del proyecto (ver «Comprobado con la app aprobada»).

## 6. Licencia y condiciones ([condiciones](https://mobilitylabs.emtmadrid.es/sip/terms-of-use))
- **[V]** Uso comercial y no comercial. Se permite la "Copia de la información en servidores o distribuciones del Usuario" y la "Difusión de los datos hacia cualquier otra fuente". Prohibido manipular o falsear los datos y dañar la imagen de la EMT. Vigencia de un año, con renovación automática.
- **[V]** Atribución: **"Powered by EMT de Madrid"**, preferiblemente con enlace a la web de la EMT.
- **[V]** El OpenAPI declara "MIT license" sin aclarar a qué se refiere. **[T]** El catálogo de datos la marcaría como "Other (Not Open)".
- **[I]** Una instantánea pública parece permitida; las condiciones no hablan de caché ni de republicar en tiempo real.

## 7. Alta
- **[V]** Portal de desarrolladores: https://mobilitylabs.emtmadrid.es/en/portal/portaldesarrolladores → "Sign up free". Para la cuota mayor: "Create an EMTing APP" (`/en/doc/new-app`).
- Sin verificar: los campos del formulario, si hay confirmación por correo o aprobación manual, y cómo se obtienen el X-ClientId y el passKey.

## Comprobado con una cuenta real (09/11/2026)

- **Alta:** registro en el portal y creación de la app con el formulario "Nueva Aplicación" (nombre, categoría, enlaces, descripción, idioma). El icono es obligatorio. Al guardar, la app queda "Pendiente de moderación", y en su ficha aparecen el X-ClientId (36 caracteres) y la passKey (128).
- **Login con la cuenta** (`GET /v3/mobilitylabs/user/login/` con las cabeceras `email` y `password`): HTTP 200, `code` "00", `tokenSecExpiration` 86399 s. `apiCounter.dailyUse` es **20.000** peticiones al día.
  - Texto de licencia devuelto: "Please mention EMT Madrid MobilityLabs as data source."
  - El propio servicio indica que, para ampliar la cuota, hay que usar el X-ClientId y la passKey de una app registrada.
- **Login con la app pendiente de moderación** (cabeceras `XClientId`, sin guion, y `passKey`): HTTP 404 con `code` "84" y sin descripción. Con `X-ClientId`, con guion, da 403 y el mismo código. El código 84 no está documentado; lo probable es que la app no esté activa hasta pasar la moderación.
- **Cuidado:** el campo `description` de la respuesta del login incluye el usuario y el token de sesión. No debe imprimirse ni guardarse en registros.

## Comprobado con la app aprobada (24/12/2026)

- La EMT avisó por correo de que la app está "Autorizada para usar la API".
- **Login con la app:** las cabeceras son `X-ClientId`, con guion, y `passKey`. Responde HTTP 200 con `code` "00" y `apiCounter.dailyUse` de **250.000** peticiones al día. Con `XClientId`, sin guion, sigue dando HTTP 404 y el código 84, aunque la app esté aprobada.
- **Sondeo de la línea 27** (`tools/emt/probe.py 27`, a las 13:39): 57 paradas consultadas y 15 autobuses, todos con posición. El contador pasó de 2 a 62.
