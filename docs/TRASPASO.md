# JirAlert — traspaso del proyecto

Documento para retomar este desarrollo en otra máquina, sin haber visto la conversación original. Cuenta qué se hizo, por qué, qué se descartó y cómo seguir.

---

## 1. Qué es y por qué existe

Aplicación de escritorio para Windows que vigila uno o varios tickets de Jira y avisa con una notificación nativa cuando aparece una incidencia **hija** nueva.

El problema que resuelve: en el trabajo la cuenta de Jira es **compartida**, y el correo general recibe incidencias de todos los proyectos a la vez. Distinguir las propias obligaba a entrar a mano a revisar varias veces por día. La aplicación reemplaza esa ronda manual por una notificación.

Restricciones que gobiernan absolutamente todo el diseño:

| Restricción | Origen | Consecuencia en el código |
|---|---|---|
| **Solo lectura contra Jira** | pedido explícito | únicamente `GET`; no hay ninguna ruta de escritura |
| **Nada visible para la empresa** | pedido explícito | sin token de API, sin webhooks, sin apps registradas, sin configuración del lado de Atlassian |
| **Sin costo** | pedido explícito | la API REST de Jira Cloud ya viene incluida; no se usan addons |
| **「Visto」 es local** | deriva de lo anterior | el estado de "ya lo vi" vive en un JSON en tu perfil, nunca en Jira |

---

## 2. Estado actual

Funciona y está verificado:

- Observa el ticket configurado y detecta sus hijas nuevas.
- Notificación nativa de Windows por cada vigilancia (resumen si son varias).
- Barra lateral con una entrada por vigilancia, con nombre editable, contador de nuevas e indicador de estado.
- Colores por estado, filtros por estado y por rango de fechas.
- Ventana sin barra del sistema (controles propios), sin menú nativo, configuración plegable.
- Arranque con Windows opcional, que entra directo en la bandeja.
- **52 tests** con `node:test`, todos en verde.
- Paquete generado con electron-builder (target `dir`), verificado arrancando.

Lo que falta está en la sección 12.

---

## 3. Qué se hizo, iteración por iteración

### Iteración 1 — descubrir si era posible

Se investigó la instancia real usando la sesión del navegador (ego lite), **sin crear nada**. Hallazgos que definieron el proyecto:

- Jira Cloud, pero el intake no es un proyecto de software: es un **service desk** (`DSI`, "Ayúd@me+"), rebanado por `grupo` y `area` mediante funciones de Assets (`aqlFunction`).
- Existen además 11 proyectos por proveedor (`ATOS`, `INETUM`, `SEIDOR`…) donde se registra el trabajo. `Automation for Jira` crea las tareas.
- La cuenta tiene 23 filtros guardados, legibles por API.

**Descartado en esta etapa, con motivo:**

- **El correo como fuente.** Es un buzón compartido en Exchange Online: Microsoft Graph exige registrar una app en Azure (visible en el directorio) e IMAP con autenticación básica está deshabilitado desde 2022. Además es más ruidoso y más pobre que consultar Jira directo.
- **Token de API de la cuenta compartida.** Aparece listado en el perfil de esa cuenta: visible para todos los que la usan.
- **Webhooks / Automation / esquemas de notificación.** Los configura un administrador: visible.
- **Tiempo real.** Atlassian no expone push sin integraciones. La latencia mínima es el intervalo de polling.

### Iteración 2 — el objetivo real

El humano aclaró que no quería todo el service desk, sino **las hijas de un ticket concreto**: `ATOS-1142` (tipo `Registro de Pruebas`), que tiene **76 subtareas** de tipo `Prueba`.

Con eso el JQL quedó en una sola línea, sin depender de filtros ajenos ni convenciones de resumen:

```
parent = ATOS-1142 ORDER BY created DESC
```

Se construyó la app: Electron 33 + Node 22, interfaz en HTML/CSS/JS plano, `contextIsolation` activo, sin dependencias de UI. La autenticación se resolvió con una **partición persistente de Chromium** (`persist:jira-vigia`) donde el humano se loguea a mano una vez; el poller usa `session.fetch`, que hereda esas cookies. Sin token, sin secretos en el binario.

### Iteración 3 — de una URL a muchas

Pedidos: colores por estado, filtros por estado y fechas, **varias URLs**, barra lateral para navegar entre instancias con nombre editable, y botón para marcar todas las nuevas como vistas.

Cambio estructural: la configuración pasó de `{ targetUrl }` a una lista de vigilancias, cada una con su propio estado (línea base, claves conocidas, pendientes). Se agregó migración desde el formato anterior con respaldo `*.v1.bak`.

### Iteración 4 — aspecto y distribución

Pedidos: quitar el menú nativo y la barra del sistema, botón de arranque con Windows, plegar la configuración, interfaz más moderna y minimalista, usar `assets/jira.png` como logo, y elegir nombre.

- Ventana `frame: false` con controles propios (minimizar, maximizar, ocultar a bandeja).
- `Menu.setApplicationMenu(null)`.
- Arranque con Windows vía `app.setLoginItemSettings`, con `--hidden` para no abrir ventana al iniciar sesión en Windows. Verificado en el registro: `false → true → false`, sin dejar entrada residual.
- Nombre elegido por el humano: **JirAlert**.
- La carpeta de datos se fijó con `app.setPath("userData", …)` para que renombrar la app no la orfande.

---

## 4. Hechos medidos de la instancia

Todo verificado contra `mc-mutual.atlassian.net`. **No son supuestos.**

| Hecho | Valor |
|---|---|
| Intake de trabajo | service desk `DSI` ("Ayúd@me+") |
| Registro de trabajo | proyecto `ATOS` ("Proyectos ATOS") |
| Ticket por defecto | `ATOS-1142`, tipo `Registro de Pruebas` |
| Hijas de ese ticket | **76** subtareas tipo `Prueba`, 2026-03-19 .. 2026-11-04 |
| JQL | `parent = ATOS-1142 ORDER BY created DESC` |
| Endpoint | `GET /rest/api/3/search/jql?jql=…&fields=…&maxResults=…` |
| Autenticación | cookie de sesión del navegador, sin token |
| Campos útiles de la hija | `summary`, `status.name`, `issuetype.name`, `created` |

### La trampa central del proyecto

```
GET /rest/api/3/search/jql        sin sesión → 200 {"issues":[],"isLast":true}
GET /rest/api/2/myself            sin sesión → 401
```

Una lista vacía **no distingue** "no estás logueado" de "el ticket no tiene hijas". Si se confía en ella, la app fija una línea base en 0 y después reporta **todas** las incidencias existentes como nuevas.

Por eso cada ciclo consulta `/myself` una vez antes de sondear. Cuesta un `GET` extra y elimina la ambigüedad. **No borrar esa compuerta.**

---

## 5. Arquitectura

```
src/jira.js      URL → clave → JQL, ruta de búsqueda, clasificación de respuestas, extractIssues, normalización
src/targets.js   modelo de vigilancias (varias URLs) y migración desde la forma v1
src/query.js     tono de color por estado, opciones de estado, filtros de fecha
src/store.js     persistencia local (config.json / state.json) con respaldos
src/migrate.js   mudanza de archivos de datos entre carpetas, sin sobrescribir
src/main.js      proceso principal: sesión, compuerta, sondeo, notificaciones, IPC, bandeja
src/preload.js   puente estrecho al renderer (contextIsolation, sin node)
src/renderer/    HTML/CSS/JS plano, sin frameworks
test/            52 tests con node:test
assets/jira.png  logo (barra, icono de ventana, bandeja redimensionado)
docs/            este documento
odd/tasks/       especificación de la feature: specs S#, tareas T#, log L# con la evidencia
```

Regla de diseño que conviene mantener: **la lógica pura no toca Electron**. `jira`, `targets`, `query`, `store` y `migrate` no importan nada de Electron y por eso se testean sin arrancar la app.

---

## 6. Ciclo de una revisión

```
1. Compuerta      GET /rest/api/2/myself          → si falla, todas las vigilancias quedan "no disponibles"
2. Por vigilancia GET /rest/api/3/search/jql?jql=parent = CLAVE-N
3. Primera vez    línea base: guarda las claves, NO notifica
4. Siguientes     diffNewIssues() contra knownKeys → las nuevas van a `fresh` y notifican
```

El paso 3 es lo que evita que la primera ejecución dispare 76 notificaciones.

---

## 7. Tres defectos reales, y por qué no se vieron leyendo

Los tres aparecieron **ejecutando el paquete**, no en revisión:

1. **La migración de carpeta no corría.** Electron crea el directorio `userData` *antes* de `app.whenReady()`, así que la condición "si la carpeta destino no existe" era siempre falsa y la app arrancaba vacía. Arreglo: `carryOverData` decide **archivo por archivo** y jamás pisa uno existente. 5 tests.
2. **`200` con lista vacía se leía como cero incidencias**, fijando línea base en 0. Arreglo: `extractIssues` devuelve `null` si el cuerpo no trae el arreglo. 2 tests.
3. **Ese arreglo no alcanzaba**, porque el cuerpo *sí* trae la forma esperada. Arreglo definitivo: la compuerta `/myself`.

Lección transferible: para verificar comportamiento real, correr el artefacto empaquetado y mirar los archivos de estado, no solo los tests.

---

## 8. Cómo seguir desarrollando

Recetas concretas, para no re-descubrir la estructura.

**Agregar otro dato de la incidencia a la lista**
1. Añadir el campo a `ISSUE_FIELDS` en `src/jira.js`.
2. Mapearlo en `normalizeIssue`.
3. Pintarlo en `issueRow` de `src/renderer/renderer.js`.
4. Test en `test/jira.test.js` sobre `normalizeIssue`.

**Agregar otro filtro a la lista**
1. Extender `applyFilters` en `src/query.js` (función pura).
2. Tests en `test/query.test.js`.
3. Agregar el control en `index.html` y pasarlo desde `renderer.js` a `setFilters`.
4. No hace falta tocar `main.js`: el snapshot ya devuelve `visible` filtrado.

**Agregar un canal de notificación (por ejemplo tray con contador)**
1. Ir a `notifyFresh` en `src/main.js`.
2. Todo lo que no sea `Notification` de Electron debe seguir siendo local, para no romper la restricción de invisibilidad.

**Cambiar cómo se identifica lo nuevo de un ticket**
- Único lugar: `buildChildrenJql` en `src/jira.js`. Hoy es `parent = CLAVE-N`. Si algún día quisieran enlaces o epics, se cambia ahí y se ajusta el test de `parseTargetUrl`.

**Versionar el proyecto**
- La carpeta **no es un repositorio git**. `git init` + primer commit es el paso pendiente más útil: habilita diffs y revisión de código.

---

## 9. Convenciones del proyecto

- Código, identificadores y comentarios en **inglés**. Interfaz, README y documentación en **español** (convención heredada del proyecto original del humano).
- Sin dependencias de runtime: el `package.json` solo tiene `electron` y `electron-builder` como `devDependencies`. Mantenerlo así.
- Tests primero: cada comportamiento nuevo se escribe como test que falla, después se implementa.
- `node --test` sin argumentos (Node 22 no acepta el directorio como argumento).
- Contra Jira, **solo `GET`**. Si una funcionalidad parece necesitar `POST`, está mal planteada.

---

## 10. Estado local y migraciones

`%APPDATA%\JirAlert\` — nombre de carpeta **fijo**, independiente del nombre visible.

| Archivo | Contenido |
|---|---|
| `config.json` | intervalo, vigilancia activa, lista de vigilancias |
| `state.json` | por vigilancia: `baselineDone`, `knownKeys`, `issues`, `fresh`, `lastCheckAt`, `lastError`, `lastStatus`, `lastMessage` |
| `config.v1.bak`, `state.v1.bak` | respaldo del formato anterior, escrito una sola vez |
| `Partitions/`, `Local State` | **la sesión de Jira**, cifrada con DPAPI |

Dos cosas importantes:

- **La sesión no se migra entre carpetas** ni se comparte: cada máquina se loguea una vez desde el botón. Copiar perfiles de Chromium entre carpetas deja las cookies ilegibles.
- `carryOverData` trae archivos faltantes desde la carpeta anterior (`jira-vigia`). Si alguna vez se vuelve a cambiar la ubicación, extender `DATA_FILES` en `src/migrate.js`.

---

## 11. Descartado, para no re-proponerlo

- Correo / Exchange / IMAP / Graph — ver sección 3.
- Tokens de API y cualquier credencial embebida.
- Webhooks, automatizaciones, filtros compartidos, suscripciones: todo eso lo ve un administrador.
- Frameworks de UI: la interfaz es DOM plano a propósito.
- Empaquetado `portable`: se autodescomprime en `%TEMP` en cada arranque y levanta más sospecha en antivirus corporativos. Se eligió `dir` (carpeta).

---

## 12. Pendientes

1. **Verificación visual del humano**: colores, filtros, barra lateral y notificación de prueba. Nada de esto lo puede confirmar quien escribe código.
2. **`git init` + primer commit**: hoy no hay versionado ni revisión de código nativa.
3. **Login en la máquina nueva**: la sesión no viaja, hay que loguearse una vez.
4. Sin firma de código (SmartScreen avisa) y sin auto-update. Ambas cosas son decisiones, no olvidos.

---

## 13. Cómo retomar en otra PC

Con el código:

```bash
npm install
npm test        # deben pasar 52
npm start
```

Con el artefacto ya compilado: `dist/win-unpacked/` se copia entero (269 MB, 72 archivos) y no requiere Node. Ver `README.md`.

En cualquiera de los dos casos, lo primero después de abrir es **Iniciar sesión**.

### Lo que viaja y lo que no

| Viaja | No viaja |
|---|---|
| el código (`src/`, `test/`) | la sesión de Jira (`Partitions`, `Local State`) |
| `assets/jira.png` | el historial local (`state.json`, `fresh`) |
| `docs/`, `odd/tasks/` | `node_modules/`, `dist/` (se regeneran) |
