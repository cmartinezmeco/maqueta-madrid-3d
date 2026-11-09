# Investigación: límite de CPU de Cloudflare Workers (plan gratuito)

Consultado el 09/11/2026. Leyenda: **[V]** documentación oficial de Cloudflare · **[T]** terceros · **[I]** inferencia.

Contexto: en Node (i7-13620H), un ciclo de ingesta cuesta ~1 ms de CPU en caliente y ~16 ms en la primera llamada de un proceso nuevo.

## Conclusión

El límite es de 10 ms de CPU por invocación, igual para cron que para HTTP. Cloudflare tolera excesos ocasionales, pero no dice cuánto margen da. No está documentado si el JIT de la primera ejecución cuenta dentro de esos 10 ms. Con ~16 ms en frío, el diseño solo es seguro si el trabajo pesado no cae dentro de la invocación, y eso solo se confirma desplegando.

## 1. Límite por invocación
- **[V]** Plan gratuito: 10 ms de CPU por petición HTTP y por Cron Trigger. Duración máxima de un cron: 15 min. La espera de red (fetch, KV, R2) no cuenta como CPU. ([limits](https://developers.cloudflare.com/workers/platform/limits/))

## 2. Qué cuenta como CPU
- **[V]** "CPU time measures how long the CPU spends executing your Worker code." ([limits](https://developers.cloudflare.com/workers/platform/limits/))
- **[V]** El arranque (global scope) tiene un límite propio de 1 s; antes eran 400 ms y se subió en octubre de 2025. ([changelog](https://developers.cloudflare.com/changelog/2025-10-10-increased-startup-time/))
- No documentado: si el JIT o la compilación de la primera ejecución se cobra dentro de los 10 ms, ni si el arranque descuenta de la invocación.
- **[I]** Una mitigación es forzar la inicialización perezosa (protobufjs) en el global scope, que tiene el límite de 1 s, y comprobar con métricas reales si así sale de la invocación.

## 3. Qué pasa al superarlo
- **[V]** Los isolates tienen "some built-in flexibility to allow for cases where your Worker infrequently runs over the configured limit"; si se supera "consistently", la ejecución se corta (Error 1102). ([limits](https://developers.cloudflare.com/workers/platform/limits/), [1102](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-1xxx-errors/error-1102/))
- **[V]** En las métricas, los percentiles altos "may appear to exceed CPU time limits without generating invocation errors". ([metrics](https://developers.cloudflare.com/workers/observability/metrics-and-analytics/))
- No documentado: cuánto margen hay.

## 4. Reutilización de isolates
- **[V]** "isolates are not necessarily long-lived"; no hay garantía de que dos ejecuciones caigan en la misma instancia. ([how-workers-works](https://developers.cloudflare.com/workers/reference/how-workers-works/))
- **[V]** "Workers scheduled by Cron Triggers will run on underutilized machines." ([cron-triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/))
- **[V]** Blog oficial (26/09/2025): con 1 petición por minuto repartida entre muchos servidores, la tasa de arranques en frío puede llegar al 100 % (tráfico HTTP). ([blog](https://blog.cloudflare.com/eliminating-cold-starts-2-shard-and-conquer/))
- **[I]** Lo prudente es suponer que muchas ejecuciones de cron arrancarán en frío.

## 5. Cómo medir
- **[V] En local:** `wrangler dev` con DevTools (Profiler); el cron se dispara con `curl http://localhost:8787/cdn-cgi/local/scheduled`; `wrangler check startup` perfila el arranque. Cloudflare avisa de que no reproduce exactamente producción. ([cpu-usage](https://developers.cloudflare.com/workers/observability/dev-tools/cpu-usage/), [cron-triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/), [changelog](https://developers.cloudflare.com/changelog/post/2026-07-31-wrangler-startup-profile-summary/))
- **[V] Desplegado:** Workers Logs incluye CPU time y wall time por invocación en el plan gratuito (200.000 eventos al día, 3 días de retención; `[observability] enabled = true`). Los Tail Workers son solo de pago. ([workers-logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/), [timing](https://developers.cloudflare.com/changelog/2025-04-09-workers-timing))

## 6. Límites del plan gratuito para el diseño
- **[V] Workers:** 5 Cron Triggers por cuenta, 100.000 peticiones al día (reinicio a las 00:00 UTC), 50 subrequests por invocación y 128 MB por isolate. ([limits](https://developers.cloudflare.com/workers/platform/limits/))
- **[I]** Si el cron cuenta como petición (lo sugiere un ejemplo de [precios](https://developers.cloudflare.com/workers/platform/pricing/)), serían 1.440 al día.
- **[V] R2:** al mes, 10 GB-mes de almacenamiento, 1 millón de operaciones de clase A (PUT) y 10 millones de clase B (GET), sin coste de salida. ([r2 pricing](https://developers.cloudflare.com/r2/pricing/))
- **[I]** Una escritura por minuto son unos 43.200 PUT al mes (4,3 % del gratuito). Las lecturas de visitantes caben en 10 millones de GET al mes, unos 3,8 por segundo de media. Si se sirven a través de un Worker, también gastan las 100.000 peticiones diarias. Falta verificar si una caché delante de R2 evita operaciones de clase B.
