# Series: implementación y validación

Implementación local, pendiente de despliegue en Alpine. Incluye migración, subidas, API y pantallas de series/temporadas/capítulos. La reproducción local, reanudación, siguiente capítulo y casting de capítulos están conectados. No se ha conectado al servidor de producción.

## Migración 2

`alpinefilm-backend/src/series-migration.ts` se ejecuta desde `db.ts` dentro de una transacción y registra la versión sólo al terminar. Es idempotente. Conserva películas, usuarios, sesiones, favoritos, progreso, subtítulos y subidas con sus offsets.

- `series`, `seasons`, `episodes`: jerarquía con claves externas, temporada única dentro de la serie y capítulo único dentro de la temporada. Temporada 0 reservada para especiales; capítulos desde 1.
- `media_assets`: metadatos y archivo reproducible compartido. Los videos existentes usan el mismo ID que su película; cada capítulo tiene un `media_id` exclusivo.
- `episode_progress` y `series_favorites`: datos separados por usuario. Las tablas anteriores se conservan.
- `media_subtitles`: índice compartido de subtítulos externos. Los insert/delete de subtítulos de películas se reflejan mediante triggers.
- `uploads`: se reconstruye transaccionalmente para admitir exactamente un propietario (`movie_id` o `episode_id`) y referenciar el medio. No modifica archivos del disco.
- `preparation_jobs`: cola persistente de preparación.

Los campos multimedia de `movies` se conservan para compatibilidad. Las altas/cambios de películas mantienen su medio mediante triggers; el servicio compartido `saveVideo` actualiza ambas representaciones. El nuevo CRUD debe usar ese servicio, no actualizar directamente los metadatos duplicados.

Las cascadas SQL no son una política de eliminación de archivos. El CRUD de series coordina archivos, subidas y trabajos antes de eliminar entidades mediante la cola durable descrita más abajo. No ejecutar borrados SQL manuales como forma de liberar espacio.

## Servicio de subidas

`POST /api/v1/admin/uploads` sigue aceptando el contrato de películas. También acepta `episodeId` en lugar de `movieId`; el capítulo debe existir. Sólo administradores.

Se aceptan nombres terminados en `.mp4`, `.mkv`, `.ts`, `.mts`, `.m2ts`, incluyendo `.mkv.mp4`. MIME es orientativo. `ffprobe` valida el contenedor y duración reales; no basta renombrar un archivo.

- MP4: se conserva sin imponer H.264/AAC.
- MKV o MPEG-TS: se intenta preparar MP4 copiando video y audio, con faststart.
- Subtítulos internos de texto: se convierten a mov_text; no garantiza conservar estilos ASS/SSA.
- Subtítulos gráficos: error explícito, sin descartarlos silenciosamente. No se implementó OCR ni quemado de subtítulos.
- No se transcodifica audio/video. Pistas que no se puedan encapsular en MP4 requieren una estrategia posterior. No se garantiza compatibilidad de todos los códecs en cada Android/TV.
- Se conserva el original cuando falla la preparación, se comprueba duración y cantidad de pistas de audio/subtítulos, y se elimina la salida parcial.
- Sólo se mapea el primer video, todos los audios y subtítulos. Adjuntos y videos adicionales no se trasladan.

La copia de preparación necesita espacio adicional en VIDEO_DIR. Se conservan los controles de offset, checksum opcional y bloqueo por medio.

## Finalización compatible y cola

`POST /admin/uploads/:id/complete` conserva la respuesta síncrona del APK instalado.

El cliente futuro puede solicitar `POST /admin/uploads/:id/complete?async=true`: devuelve 202. `GET /admin/uploads/:id` expone `preparation.status` (`queued`, `running`, `completed`, `failed`) y errores. Al completarse, el contenido queda oculto, pendiente de publicación. Durante preparación se conserva el estado de contenido `uploading` reconocido por el APK anterior.

Un trabajador procesa la cola en serie. El guard de FFmpeg limita también la concurrencia con clientes síncronos: una colisión devuelve un error reintentable, conservando la subida. Cancelar un trabajo en ejecución no está habilitado; un trabajo en espera puede cancelarse junto con la subida.

Al reiniciar: se recuperan subidas `finalizing`, se eliminan salidas parciales, se reencolan trabajos `running` y se reconocen los que ya hicieron commit. Los errores conservan la subida para reintentar o cancelar. El plazo de subida sigue siendo 48 horas: un trabajo vencido no obtiene una prórroga indefinida.

## App

El selector deja ver archivos cuyo proveedor no identifica como video. Envía MIME conocido o `application/octet-stream`; el servidor sigue validando extensión y contenido. La interfaz y los tipos de capítulos están incluidos; los espectadores pueden consultar su ficha y reproducir capítulos publicados.

Desplegar primero el backend: el cliente modificado puede enviar MIME genérico que el backend anterior no acepta. El APK instalado conserva compatibilidad con el backend nuevo.

## Validación local

Node 24; TypeScript en ambos repositorios. Suite backend con `FRONTEND_PATH` para probar el cliente real; pruebas JavaScript de la app.

Casos añadidos: migración desde legacy y v1 repetida sin perder sesiones, favoritos, offsets ni subtítulos; claves externas; MKV real llamado `.mkv.mp4` con dos audios y subtítulo; subida de capítulo; cola/reinicio/fallo/reintento; unicidad de temporadas/capítulos; progreso separado por usuario; rechazo de propietario ambiguo.

Los medios de prueba son sintéticos. Sigue pendiente comprobar un capítulo real del usuario y reproducción en Android/VIDAA.

## Despliegue posterior por SSH

1. Encender Alpine y verificar versión desplegada y datos reales.
2. Usar Node 24+, ffmpeg y ffprobe; comparar cambios locales del servidor antes de reemplazarlos.
3. Respaldar SQLite antes de importar el nuevo `db.ts`, y proteger archivos multimedia. El script `deploy/upgrade.sh` existente detiene el servicio y respalda SQLite antes de ejecutar migraciones.
4. Construir y ejecutar pruebas del candidato, desplegar y verificar health, login, película existente, favoritos, progreso y subida reanudable.
5. Sólo después distribuir la app actualizada por EAS.

Una vuelta a código anterior requiere restaurar una base compatible: no basta revertir archivos de código, porque `uploads` cambió de estructura. No restaurar una base antigua después de nuevas subidas sin reconciliar sus archivos. La limpieza de residuos históricos sigue fuera de estas etapas.


## Etapas 3 y 4: API y pantallas

- `GET /series?search=&page=1&limit=20`: catálogo publicado. `manage=true` sólo amplía resultados para administradores.
- `GET /series/:id`, `/series/:id/seasons`, `/seasons/:id/episodes`, `/episodes/:id`: detalles y jerarquía ordenada. Administradores pueden inspeccionar borradores; espectadores sólo contenido publicado cuyos padres también estén publicados.
- `POST /admin/series`, `/admin/series/:id/seasons`, `/admin/seasons/:id/episodes`: altas.
- `PATCH /admin/{series|seasons|episodes}/:id`: edición; números duplicados devuelven 409.
- `POST /admin/{series|seasons|episodes}/:id/{publish|unpublish}`: publicación independiente. Primero capítulo con video validado; después temporada con capítulo publicado; después serie con temporada publicada y capítulo publicado. Ocultar un padre restringe todos sus descendientes sin modificar sus estados individuales.
- `DELETE /admin/{series|seasons|episodes}/:id`: eliminación con bloqueo si hay subidas pendientes/activas o preparación. Requiere terminar o cancelar primero.
- `POST /admin/series/:id/poster`, `GET /series/:id/poster`: portadas autenticadas JPEG/PNG/WebP.
- `GET /me/series-favorites`, `POST/DELETE /series/:id/favorite`: favoritos independientes por usuario.

Migración 3: `file_deletions` conserva referencias a archivos que deben eliminarse. El borrado del catálogo y el registro de limpieza se confirman en la misma transacción; después se eliminan los archivos. Si falla, se reintenta al iniciar y en la limpieza periódica. Esto aplica al nuevo flujo de series, no a residuos históricos.

App: Inicio → Explorar series; búsqueda, paginación y lista guardada; detalle con portada y selector de temporada; ficha de capítulo. Administración → Administrar series; alta/edición/eliminación y publicación por nivel, portada, subida/reanudación/cancelación por capítulo y seguimiento automático de la preparación. El botón Atrás de Android respeta el nivel actual. Una subida se pausa al salir/desmontar; no trabaja en segundo plano.

Verificación ampliada: prueba HTTP completa de creación/publicación/ocultación, denegación a espectadores, favoritos por cuenta, portadas, eliminación de jerarquía y archivos, limpieza fuera de raíces permitidas y contrato del cliente móvil para las nuevas rutas. Falta revisión visual y de subida en teléfono físico. La exportación Android no es un APK ni sustituye esa prueba.


## Etapas 5 y 6: reproducción y APK

Backend 1.2.0: `POST /episodes/:id/playback-token`, `GET/HEAD /episodes/:id/stream`, `GET/PUT /episodes/:id/progress`, `GET /series/:id/watch`. Tokens con scope específico de capítulo, sesión activa y jerarquía publicada comprobados en cada nueva petición. Streaming con rangos 206, rangos inválidos 416 y Content-Length para el puente DLNA. El progreso usa la duración del servidor y está separado por usuario.

El reproductor existente sirve películas y capítulos. El botón siguiente respeta el orden de temporadas/capítulos publicados y desaparece junto con los controles. No avanza automáticamente sin pulsarlo. Continuar elige el último capítulo visto o el siguiente al completarlo; al completar toda la serie permite empezar de nuevo. El botón siguiente no aparece mientras hay una sesión de casting activa: termina ese envío antes de cambiar de capítulo.

Casting usa el puente DLNA ya existente y permisos de capítulo renovables. Conserva sus límites: comienza desde cero en TV, no sincroniza progreso remoto, necesita app en primer plano y Android/TV en la misma LAN. No se añadió Chromecast/AirPlay ni se garantiza compatibilidad de todos los códecs de una TV.

Validación local: 26 pruebas backend, incluyendo cliente real y permisos/rangos/progreso de capítulos; 12 pruebas JavaScript de la app; TypeScript y exportación Android correctos. Los medios son sintéticos y faltan pruebas físicas con el servidor real, un capítulo del usuario y VIDAA. No se afirma ausencia absoluta de errores.

EAS preview: app 1.2.0, versionCode 4. Build `1163cbc2-1139-42a2-bffc-0a74e84e480b`, misma firma Android existente. URL de API conservada: `http://100.98.115.100:3000/api/v1`. El APK necesita Tailscale y el backend actualizado para las funciones de series. Este documento registra la solicitud de compilación; consultar el enlace de EAS para su resultado final.

## Secuencia de actualización de producción

Descargar primero el APK. Cuando el usuario encienda Alpine, verificar conexión y versión actual por SSH; no ejecutar cambios remotos antes. El paquete de actualización excluye `.env`, SQLite, medios y node_modules. Usar `deploy/upgrade.sh`, que copia el `.env` del servidor al candidato, valida rutas absolutas, ejecuta build/tests, detiene el servicio y crea respaldo SQLite antes de migrar. No usar `install.sh` ni `env:setup` para esta actualización.

Después: comprobar health con versión 1.2.0, acceso de una cuenta existente, reproducción y progreso de una película anterior; luego crear una serie de prueba, publicar capítulo → temporada → serie, comprobar reanudación y siguiente capítulo; por último validar casting físico. No restaurar sólo el código anterior sobre una base migrada. Si falla la actualización, conservar el respaldo y los logs para decidir una restauración consistente.
