# JirAlert

Aplicación de escritorio para Windows que vigila uno o varios tickets de Jira y avisa cuando aparece una incidencia hija nueva. Pensada para una cuenta compartida donde el correo general recibe incidencias de demasiados proyectos como para distinguirlas a ojo.

Todo el estado vive en tu máquina. La aplicación **solo lee** de Jira.

## Qué hace

- Consulta cada vigilancia con `parent = CLAVE-123` y detecta las claves que no había visto antes.
- Avisa con una notificación nativa de Windows (una por vigilancia; si son varias incidencias, un resumen).
- Muestra las nuevas y todo lo registrado, con color por estado, filtros por estado y por rango de fechas, y un clic para abrir el ticket en el navegador.
- Barra lateral para navegar entre vigilancias, cada una con su nombre editable, su propia línea base y su propio contador de nuevas.
- La primera lectura de cada vigilancia toma línea base y **no** notifica lo que ya existía.

## Qué no hace

- No crea, modifica ni borra nada en Jira. Solo emite `GET`.
- No usa token de API, ni webhooks, ni apps registradas, ni ninguna configuración del lado de Atlassian.
- No marca incidencias como leídas: «visto» es un concepto local, guardado en tu perfil.
- No manda correos ni contacta servicios de terceros.

## Requisitos

- Windows 10 u 11.
- Node.js 22 (solo para instalar y arrancar; no hace falta para usar la app ya instalada).

## Instalación

```bash
npm install
npm start
```

La primera vez, o cuando la sesión venza, hay que iniciar sesión a mano:

1. Pulsá **Iniciar sesión** en la ventana de la app.
2. Se abre una ventana de Jira: iniciá sesión con la cuenta que corresponda.
3. Cerrá esa ventana. La app reutiliza esa sesión y la conserva entre arranques.

Las credenciales nunca pasan por la aplicación: es Chromium guardando la sesión, igual que un navegador.

## Uso

- **Agregar una vigilancia**: botón `+` en la barra lateral, pegá una URL con la forma `https://tu-jira/browse/CLAVE-123` y, si querés, un nombre. Sin nombre, se usa la clave del ticket.
- **Renombrar**: editá el campo *Nombre* y pulsá **Guardar**.
- **Eliminar**: botón **Eliminar** de la vigilancia activa.
- **Frecuencia**: el selector *Revisar cada* aplica a todas las vigilancias.
- **Filtros**: afectan solo a la lista *Todo lo registrado*. La lista *Nuevas* no se filtra, para que no se te esconda una novedad.
- **Probar la notificación**: botón dedicado, para comprobar el canal sin esperar a que aparezca una incidencia.

Cerrar la ventana no detiene la vigilancia: queda en la bandeja del sistema. Para terminar, usá **Salir** desde el menú de la bandeja.

## Dónde queda el estado

`%APPDATA%\JirAlert\`

La carpeta tiene un nombre fijo, independiente del nombre visible de la aplicación: renombrarla no te hace perder la línea base.

- `config.json` — vigilancias y frecuencia.
- `state.json` — por vigilancia: claves ya vistas, incidencias, pendientes y último resultado.
- `config.v1.bak` / `state.v1.bak` — respaldo de una versión anterior del formato, escrito una sola vez al migrar.

Borrar esa carpeta equivale a empezar de cero: la próxima lectura vuelve a tomar línea base.

## Empaquetar para otra PC

```bash
npm install
npm i -D electron-builder
npm run package
```

Sale `dist/win-unpacked/`: una carpeta con `JirAlert.exe` y sus DLLs. No hay nada que instalar y no necesita Node ni Electron en la máquina de destino: el runtime viaja adentro. Tampoco lleva sesión, configuración ni historial; eso vive en el perfil de cada máquina.

Para pasársela a alguien, comprimí esa carpeta en un `.zip`. El `.exe` suelto no funciona: necesita las DLLs y la carpeta `resources/` que lo acompañan.

Quien lo reciba hace, una sola vez:

1. Descomprime el zip y ejecuta `JirAlert.exe`. Windows va a avisar que el archivo no está firmado: *Más información → Ejecutar de todas formas*.
2. Pulsa **Iniciar sesión** y se loguea con su cuenta. La sesión queda en su máquina, no viaja en el binario.
3. Agrega sus URLs con el botón `+` de la barra lateral.

La primera revisión toma línea base y no notifica lo que ya existía.

Las otras dos variantes, cambiando `build.win.target`:

- `portable`: un único `.exe` que se autodescomprime en `%TEMP` en cada arranque. Más cómodo de pasar, más sospechoso para un antivirus corporativo.
- `nsis`: instalador clásico con acceso directo y desinstalador.

## Límites conocidos

- **Latencia mínima = intervalo**. Jira no ofrece notificaciones push sin integraciones del lado del servidor, así que lo más rápido posible es el intervalo configurado.
- **La sesión caduca**. Cuando pase, la app lo dice en pantalla y en el estado de la vigilancia; hay que volver a iniciar sesión. Nunca falla en silencio.
- **Tope de 100 hijas por lectura**. Con más, la lista se recorta a las 100 más recientes (ordenadas por fecha de creación descendente).
- **Windows puede silenciar las notificaciones** si el foco está activado (*Asistente de concentración*). Eso es configuración del sistema, no de la app; el botón *Probar notificación* sirve para verificarlo.
- Sin empaquetado en un instalador: se arranca con `npm start`.

## Estructura

```
src/jira.js       URL -> clave -> JQL, ruta de búsqueda, clasificación de respuestas
src/targets.js    modelo de vigilancias y migración del formato anterior
src/query.js      color por estado y filtros de la lista
src/store.js      persistencia local, con respaldo al migrar
src/main.js       proceso principal: sesión, sondeo, notificaciones, IPC
src/preload.js    puente estrecho al renderer
src/renderer/     interfaz en HTML/CSS/JS plano
test/             pruebas con node:test
```

## Pruebas

```bash
npm test
```
