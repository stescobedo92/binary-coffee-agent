# Binary Coffee CLI · bncf

Asistente de programación para terminal con interfaz bilingüe, sesiones en pestañas y un motor intercambiable. Esta versión incluye el adaptador de OpenCode y una demo independiente.

## Inicio en Windows

Desde la raíz del proyecto, usa Node.js y npm para instalar la versión fijada de Bun y las demás dependencias. Si ya están en `node_modules`, puedes iniciar directamente la aplicación.

```powershell
npm ci
.\bncf.cmd
```

El lanzador local evita conflictos con otros comandos llamados `bncf`. También puedes ejecutar `npm start` o `npm start -- --demo`. Sobre Node 24, npm puede avisar que OpenTUI pide Node 26.4 para ejecutarse en Node. Este proyecto ejecuta la interfaz con Bun 1.5.0. El lanzador de Node también controla la vista gráfica cuando está disponible.

Al ejecutar `bncf` o `.\bncf.cmd` en Windows Terminal, Binary Coffee abre su propia pestaña en la ventana activa para aprovechar el área de trabajo. Conserva la consola de origen y las demás pestañas. Para usar la pestaña y el perfil actuales, elige `--inline`. En otras terminales interactivas, BNCF usa la pantalla alternativa. Ctrl+C cierra la interfaz cuando está en reposo. `--fullscreen` abre una ventana gráfica independiente.

El idioma inicial es inglés. Cambia con **ES / EN**, Ctrl+L o `--lang es`. La preferencia se guarda por proyecto. Los cambios se aplican a la interfaz y a las siguientes respuestas del agente. Los mensajes reales ya guardados conservan su contenido original. La demo incluye las dos versiones de sus ejemplos.

Para conectar tu cuenta, pulsa **Conectar cuenta** o abre `/connect`. Sin modelo seleccionado, **Enter** con el editor vacío abre **Conexiones**. Si ya escribiste un mensaje, **Enter** abre **Modelos** y deja **Conectar cuenta** seleccionado. Confirma con **Enter** o haz clic en la fila. El borrador se conserva.

Para ChatGPT elige **OpenAI → Iniciar sesión con ChatGPT** con un clic o con Enter. Se abre el navegador predeterminado para autorizar el acceso. Si el navegador no aparece, pulsa Enter para reintentar o usa **Ver enlace de autorización**. Mantén el enlace privado. El modo `--web` permite abrir el enlace desde la propia página. Para una clave API selecciona el proveedor y **Clave API**.

Cuando se inicia desde Windows sin una terminal interactiva, el lanzador puede abrir una ventana maximizada con el perfil **Binary Coffee**. Ese perfil se registra en `%LOCALAPPDATA%\Microsoft\Windows Terminal\Fragments\Binary Coffee\bncf.json` y utiliza celdas de 8 × 20 píxeles, sin relleno ni barra de desplazamiento del host. El perfil predeterminado y las preferencias globales se conservan. El área de la terminal se mide en celdas completas. El sistema controla las fracciones de celda que puedan quedar en el borde al cambiar el tamaño de la ventana.

La vista gráfica dentro de la terminal comparte el diseño de la vista web. Necesita una terminal que informe su resolución en píxeles y admita Sixel o Kitty, y una instalación de Edge o Chrome. El lanzador usa un contexto de navegador aislado y transmite los fotogramas a OpenTUI. El escalado, los colores disponibles y el soporte de imágenes dependen de la terminal. Usa F2 para pasar a texto o `--native` para arrancar directamente en texto. Para abrir el diseño en tu navegador, ejecuta `.\bncf.cmd --web` y abre la URL que imprime.

| Comando | Uso |
| --- | --- |
| `.\bncf.cmd --fullscreen` | Abrir la ventana a pantalla completa. Si falta el navegador, se intenta abrir la terminal interactiva |
| `.\bncf.cmd --terminal` | Usar la terminal con el perfil de Binary Coffee cuando está disponible (opción predeterminada) |
| `.\bncf.cmd --inline` | Mantener la pestaña y el perfil de terminal actuales |
| `.\bncf.cmd login chatgpt` | Iniciar la autorización en el navegador desde la consola |
| `.\bncf.cmd --demo` | Abrir un ejemplo simulado. Para salir de la demo, pulsa **Conectar mi cuenta → Usar OpenCode** |
| `.\bncf.cmd --native` | Vista de texto, compatible con terminales sin imágenes |
| `.\bncf.cmd --web --demo` | Abrir la URL que imprime la CLI para probar la misma demo en un navegador |
| `.\bncf.cmd --web` | Interfaz web local con el motor de OpenCode y permisos reales |
| `.\bncf.cmd --cwd C:\ruta\proyecto` | Trabajar en otro directorio |
| `.\bncf.cmd --trust-project` | Permitir la configuración de OpenCode del proyecto, incluidos sus servidores MCP |
| `.\bncf.cmd --lang en --no-motion` | Interfaz en inglés y taza sin animación |
| `.\bncf.cmd --mode agent` | Reabrir la sesión activa en modo Agente. También acepta `chat` y `plan` |
| `.\bncf.cmd --model proveedor/modelo` | Elegir explícitamente una opción del catálogo |
| `npm run preview` | Generar `dist/bncf.html`, una demo autónoma para abrir sin servidor |

El servidor web escucha solo en `127.0.0.1` y genera una URL privada para cada ejecución. Mantén esa URL en tu equipo. En modo real, quien controle la interfaz podrá enviar mensajes y confirmar operaciones. Cierra el servidor con Ctrl+C.

## Repositorios y actividad

El encabezado muestra el repositorio y la rama actual. En un checkout sin rama muestra `HEAD` y el identificador corto del commit. Abre el encabezado o escribe `/repos` para ver el repositorio principal y los repositorios en las subcarpetas directas de la carpeta abierta. Elige una fila para copiar su ruta. El pie muestra la ruta completa desde la que se inició la sesión, incluida cualquier subcarpeta especificada con `--cwd`. En la interfaz gráfica puedes pulsarla para copiarla.

Elige **Chat**, **Plan** o **Agente** antes de enviar el mensaje. Una sesión nueva sin preferencias empieza en Agente. Las sesiones restauradas conservan su modo y las pestañas nuevas heredan el de la sesión activa. `bncf --mode agent` selecciona Agente en la pestaña restaurada sin enviar ningún mensaje.

**Actividad** intercala las herramientas con la respuesta, indica su duración y muestra el nombre del servidor MCP cuando corresponde. La taza muestra la fase de ejecución. «Pensando» depende de que el proveedor emita el evento correspondiente. El registro omite el contenido del razonamiento. Las herramientas pueden pedir permiso antes de ejecutarse. Las listas de tareas, cambios, MCP, skills y sesiones se desplazan de forma independiente al desbordarse.

## Sesiones y pestañas

La lista **Sesiones** de la derecha contiene todas las conversaciones del proyecto actual. El botón **+** crea una sesión en una pestaña nueva. Hereda el modelo, el modo y el agente elegidos. Su historial y su borrador empiezan vacíos.

En la vista gráfica, pulsa el título **Sessions**, el botón de ampliar o escribe `/sessions` para buscar por nombre, resumen, modelo o número de PR. Las flechas y Enter abren la sesión elegida. Esc vuelve al editor. Los grupos plegables muestran conversaciones que necesitan atención, respuestas listas para revisar, trabajo en curso y borradores. Dentro de cada grupo las más recientes aparecen arriba. Un punto azul indica una respuesta pendiente de leer. La vista de texto ofrece la lista agrupada y la búsqueda con `/sessions`.

El resumen procede de la última respuesta o herramienta en curso. Se genera localmente. Binary Coffee reconoce referencias como `PR #81` y enlaces de PR del mismo repositorio. Con un remoto `origin` de GitHub y [GitHub CLI](https://cli.github.com/manual/gh_pr_view) disponible, consulta el estado de las comprobaciones con las credenciales de `gh`. Solo envía a GitHub el repositorio y número de PR necesarios para la consulta. Se consultan hasta tres referencias por sesión de los últimos cinco intercambios, con un máximo de veinte consultas por actualización cada dos minutos. Si falta acceso, se omite el resultado de CI.

Haz clic en una sesión para abrirla o enfocar su pestaña. La **×** retira la pestaña sin eliminar la conversación. Siempre se mantiene una pestaña abierta. El trabajo en segundo plano continúa al cambiar o cerrar una pestaña. Un **!** indica una decisión pendiente. Los permisos se conceden para una sola petición de esa sesión. Las sesiones comparten el directorio de trabajo y sus archivos.

Al reiniciar, se restauran el orden de las pestañas, la última sesión activa, el historial, los borradores, el modo, el agente y el modelo elegido cuando sigue disponible. Las pestañas cerradas permanecen en la lista. El proyecto se identifica por la raíz del árbol de trabajo de Git o, fuera de Git, por la ruta real de la carpeta. La demo y OpenCode tienen historiales independientes. Las operaciones interrumpidas se marcan al restaurar y las autorizaciones pendientes caducan.

La interfaz guarda el estado local en `~/.bncf/workspaces.sqlite` y OpenCode usa `~/.bncf/sessions.db`. El contenido puede incluir conversaciones, fragmentos de archivos y borradores en texto legible. Protege ese directorio. Puedes elegir una ruta absoluta para esas bases con `BNCF_HOME`. Cuando el sistema deniega la creación de `~/.bncf`, el lanzador avisa y utiliza `.bncf-local` dentro de la instalación, excluida por `.gitignore`. En ese caso también redirige allí los datos de configuración de OpenCode. Evita compartir esa carpeta. Si abres dos instancias del mismo proyecto y una intenta sobrescribir una revisión más reciente, la aplicación avisa y conserva la revisión guardada.

| Acción | Terminal |
| --- | --- |
| Crear una sesión | Ctrl+N, `/new` o **+** |
| Pasar a la siguiente pestaña | Tab |
| Cerrar la pestaña actual | Ctrl+W o `/close` |
| Buscar una sesión y abrirla | `/sessions` |
| Mostrar el panel lateral | Ctrl+B. Con menos de 78 columnas abre la lista de sesiones |
| Abrir la paleta | Ctrl+P o `/` |
| Cambiar el modelo o el agente | `/models` o `/agents` |
| Cambiar entre Chat, Plan y Agente | Shift+Tab, `/mode`, `/chat`, `/plan` o `/agent` |
| Cambiar ES/EN o el tema | Ctrl+L, `/language` o `/theme` |
| Insertar la ruta de un archivo seguido por Git | `@` o `/files` |
| Autorizar una operación | Ctrl+Enter o clic en Permitir una vez |
| Rechazar o interrumpir | Esc |
| Salir de la terminal | Ctrl+C cuando la sesión activa está en reposo |

En la vista web, usa Alt+N para crear una sesión, **×** para cerrar y Tab desde el editor para cambiar de pestaña. El botón del panel permite ver las sesiones en una pantalla pequeña.

## Modelos y acceso

El SDK de OpenCode se incluye en las dependencias de Binary Coffee. Puedes autenticarte y conversar sin instalar el comando `opencode`. El menú `/connect` ofrece OAuth y claves API cuando el proveedor expone estos métodos sin formularios adicionales. Al terminar, se actualiza el catálogo.

Si ChatGPT es la única credencial activa de OpenAI, el pie indica la conexión y el número de modelos de OpenAI disponibles según el motor. Una sesión sin modelo preferido selecciona el primer modelo estándar de ChatGPT disponible. Las sesiones con un modelo elegido conservan su preferencia. Usa `/models` para cambiar de modelo. Solo se envía un mensaje cuando tú lo solicitas.

Una suscripción solo se ofrece cuando el proveedor la admite en este cliente. El control de credenciales queda en OpenCode. Las claves del formulario no forman parte del historial de conversaciones de Binary Coffee.

También puedes consultar los métodos desde la consola.

```powershell
.\bncf.cmd login openai
.\bncf.cmd login anthropic
```

Para OAuth puedes seguir el comando que devuelve `login`. Para usar una variable de entorno, configura la que indique el proveedor antes de arrancar. Las llamadas a una API pueden tener coste. Evita introducir claves en el chat o en el repositorio. El lanzador omite la carga automática de archivos `.env`. Los modelos de la demo son ilustrativos y el HTML autónomo funciona exclusivamente con datos de ejemplo.

Las respuestas admiten Markdown con títulos, negrita, cursiva, listas, citas, tablas y código en línea. Los ejemplos tienen un fondo neutro, números de línea, lenguaje y resaltado de sintaxis. Pulsa el encabezado para plegar o desplegar un bloque. Los colores de adición y eliminación se reservan para diferencias. El texto y las imágenes remotas del modelo se representan sin ejecutar HTML ni cargar recursos externos.

Cada respuesta comienza con un punto y termina con el icono y el identificador del modelo. La taza de Binary Coffee muestra la actividad, el tiempo transcurrido y los tokens de salida cuando el motor los comunica. Puedes copiar la respuesta completa o un bloque individual y alternar el Markdown original con la vista previa. Copiar un bloque de código omite la numeración y los delimitadores. En una edición, el botón copia el parche. Los archivos modificados se comparan en dos columnas cuando hay espacio. Se muestran los tramos omitidos que indican los números de línea del parche. Los logotipos se obtienen de los recursos locales de LobeHub. La vista de texto usa símbolos cuando la terminal carece de soporte para imágenes. Las familias desconocidas usan el icono disponible del proveedor o un icono genérico. La taza animada usa el símbolo de Binary Coffee. El modo web conserva los colores y la distribución de la maqueta.

## Personalización y permisos

Habilita `--trust-project` solo en repositorios de confianza. Revisa la configuración, las herramientas y los servidores antes de hacerlo. Un servidor MCP local puede iniciar procesos durante su conexión.

- Define agentes principales en `.opencode/agents/<nombre>.md` con `mode: primary`. Aparecen en `/agents`.
- Define skills en `.opencode/skills/<nombre>/SKILL.md`. Usa `/skills` para insertarlas en el editor.
- En modo Agente, abre `/mcp` para consultar, conectar o desconectar servidores. El estado del servidor se comparte entre las pestañas del proceso. Cada uso de una herramienta requiere autorización.
- Chat deniega herramientas. Plan permite solicitar lecturas. Agente pide confirmación. Las reglas de OpenCode y la revisión de cambios no sustituyen el aislamiento del sistema operativo.
- Los controles de edición muestran el parche que proporciona OpenCode. Los cambios de archivos se muestran cuando el motor dispone de información de diferencias. El selector de archivos ofrece hasta 5000 rutas seguidas por Git. Insertar una referencia no adjunta automáticamente contenido.

### Servidores MCP

La aplicación lee las definiciones personales de `~/.config/opencode/opencode.json` y `opencode.jsonc`, seguidas de las de `~/.bncf/mcp.json` y `mcp.jsonc`. Si defines `BNCF_HOME`, la búsqueda personal se limita a sus archivos `mcp.json` y `mcp.jsonc`. Se admiten `mcp.servers`, `mcp` y `mcpServers`. Se respetan `enabled: false` y `disabled: true`. Con `--trust-project` se añade `.mcp.json` en la raíz del proyecto y se habilita la configuración de proyecto de OpenCode. Los servidores locales habilitados pueden iniciarse al abrir la aplicación. Guarda únicamente definiciones de confianza.

Ejemplo para `~/.bncf/mcp.json`. Sustituye la ruta y reinicia `bncf`. La opción `disabled` permite conectarlo manualmente en `/mcp`.

```json
{
  "mcpServers": {
    "coffee": {
      "command": "node",
      "args": ["C:/tools/coffee/server.mjs"],
      "disabled": true
    }
  }
}
```

Referencia de OpenCode para [agentes](https://opencode.ai/docs/agents/), [skills](https://opencode.ai/docs/skills/), [MCP](https://opencode.ai/docs/mcp-servers/) y [configuración](https://opencode.ai/docs/config/).

## Desarrollo

- `src/core/engine.ts` define el contrato del motor. Cada conversación tiene su propio adaptador y flujo de eventos.
- `src/core/workspace.ts` mantiene el registro de sesiones, la lista de pestañas abiertas y la selección activa.
- `src/engines/opencode.ts` comparte un host del SDK y separa los mensajes, tareas y permisos por identificador de sesión. El catálogo y las reglas excluyen xAI. La aplicación no requiere cuentas, código de Grok Build ni servicios de xAI.
- `src/ui/terminal.tsx` implementa la TUI en TypeScript, SolidJS y [OpenTUI](https://github.com/anomalyco/opentui). El núcleo nativo de OpenTUI está en Zig. [resvg-js](https://github.com/thx/resvg-js) rasteriza los SVG.
- `bin/window.mjs` abre la ventana a pantalla completa. `bin/browser.mjs` comparte el aislamiento y la comunicación de acceso con el modo gráfico de terminal.
- `src/ui/code.ts` separa los bloques de código de la prosa y adapta los estilos de Highlight.js para ambas vistas.
- `src/ui/surface.tsx` y `bin/surface.mjs` conectan la terminal con la interfaz de `src/web/` mediante IPC y un servidor efímero en el equipo.
- `src/storage/` identifica el proyecto y guarda las sesiones y la selección en una transacción SQLite.
- `assets/LICENSE.icons.txt` reproduce la licencia de los iconos de [LobeHub](https://github.com/lobehub/lobe-icons).

```powershell
npm run check
npm test
npm run test:integration
npm run test:ui
npm run test:window
npm audit
```

La integración usa el SDK real de OpenCode con un proveedor de prueba en la interfaz de bucle local y una carpeta temporal. Comprueba sesiones simultáneas, cambios de modelo e idioma, aislamiento, lectura de configuración, autorización de ediciones y una llamada a un servidor MCP local de prueba por stdio. También prueba una clave ficticia y la recuperación del contexto después de reiniciar el motor. `npm run test:ui` usa Edge en Windows o Chrome en otros sistemas y comprueba el cambio de Chat a Agente, la aprobación y el resultado de una llamada MCP, el reinicio en dos proyectos y el formulario de conexión. La prueba de interfaz pide al SDK un enlace OAuth de ChatGPT y cancela el intento antes de visitar el enlace. `test:window` abre la ventana de BNCF en Windows con un perfil temporal, comprueba las dimensiones de pantalla y simula el lanzamiento del navegador externo para probar reintentos con clic y Enter. Las pruebas unitarias simulan el consentimiento y la recepción del código. Las pruebas automáticas no consumen tu suscripción.

Al actualizar el SDK o la interfaz revisa los `overrides` de npm. Fijan versiones de dependencias indirectas para resolver avisos de la auditoría y algunas están fuera de los rangos originales de los paquetes. Repite las pruebas de la terminal y del motor antes de publicar una distribución.
