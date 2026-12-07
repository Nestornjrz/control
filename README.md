# Control de Servicios

App web instalable (PWA) para llevar los clientes, sus autos y los servicios que se les hacen. Funciona sin internet y guarda los datos en una base **SQLite** dentro del celular. La base de datos se comparte por WhatsApp (o cualquier app) y la app se comparte con un enlace o un código QR.

App publicada: https://nestornjrz.github.io/control/

Hecha por **Nestor** · +595 984 263 723. En la sección **Acerca de** de la app están los botones para escribirle por WhatsApp, llamarlo o enviarle un SMS.

## Datos

| Tabla | Campos | Reglas |
|---|---|---|
| `cliente` | cédula, nombre | La cédula no se repite. Si el nombre se repite, la app avisa y deja guardar igual. |
| `auto` | cliente, marca, modelo, año, chapa | La chapa no se repite. |
| `servicio` | cliente, auto, fecha, descripción, monto (Gs., sin decimales), pagado/pendiente | El auto tiene que ser del cliente. |

- La cédula y la chapa se guardan sin puntos, espacios ni guiones (`1.234.567` → `1234567`, `abc-123` → `ABC123`), así `ABC 123` y `abc-123` cuentan como la misma chapa.
- Si se carga un auto con una chapa que ya es de otro cliente, la app ofrece **pasar el auto** al cliente nuevo (por si lo vendió). Los servicios anteriores siguen a nombre de quien los pidió.
- Borrar un cliente borra sus autos y sus servicios. Borrar un auto borra sus servicios. La app pide confirmación y dice cuántos se borran.
- Las búsquedas no distinguen mayúsculas ni acentos: `perez` encuentra a “Juan Pérez”.

## Compartir la base de datos

En **Ajustes → Compartir base de datos** (o el botón de compartir arriba a la derecha) se abre el menú Compartir del celular con el archivo `control-servicios-AAAA-MM-DD.txt`.

- Por dentro es el archivo SQLite completo. Lleva la extensión `.txt` porque Android y iPhone solo dejan compartir ciertos tipos de archivo con WhatsApp, y `.sqlite` no está entre ellos.
- Si se renombra a `.sqlite`, se abre en la computadora con cualquier programa de SQLite (por ejemplo DB Browser for SQLite). En Ajustes también está **Descargar archivo SQLite**, que ya lo baja con esa extensión.

### Recibir una base de datos

- **Android (app instalada):** en WhatsApp mantén presionado el archivo, toca **Compartir** y elige **Control**. La app se abre y pregunta qué hacer.
- **iPhone:** en WhatsApp abre el archivo, toca Compartir → **Guardar en Archivos**. Luego, en la app: Ajustes → **Importar archivo**.

Al importar se elige:

- **Combinar con mis datos:** agrega lo que falta. Si un mismo registro se cambió en los dos celulares, queda el cambio más reciente. Un cliente con la misma cédula o un auto con la misma chapa se toman como el mismo, aunque se hayan cargado por separado. No borra nada.
- **Reemplazar todo:** borra los datos del celular y deja solo los del archivo (para restaurar un respaldo o pasar todo a un celular nuevo).

### Respaldo

Los datos viven solo en el celular. Si hay cambios y pasaron 7 días sin compartir la base, la app muestra un aviso para respaldar. En iPhone, Safari puede borrar los datos de una app que no se abre por varias semanas, así que conviene respaldar seguido (por ejemplo, enviándose la base a uno mismo por WhatsApp).

## Exportar a Excel

**Ajustes → Exportar CSV** crea `servicios-AAAA-MM-DD.csv` con una fila por servicio: fecha, cliente, cédula, marca, modelo, año, chapa, descripción, monto y estado. Si el celular está en español usa `;` entre columnas, que es lo que espera Excel en español.

## Compartir la aplicación

**Ajustes → Compartir la aplicación**: enlace por WhatsApp u otras apps con las instrucciones para instalarla, o **Mostrar código QR** para que la escaneen con la cámara. El QR también se puede compartir como imagen.

## Instalar en el celular

Mientras la app no está instalada, arriba aparece el aviso **Instala la app**. Cuando Chrome o Edge ofrecen instalarla, también aparece el botón **Instalar** en la barra azul y en Ajustes, y con un toque se instala. Si el navegador todavía no lo ofrece, el aviso dice **Cómo instalar** y muestra los pasos según el equipo:

- **Android (Chrome):** si la abriste desde WhatsApp, primero ⋮ → *Abrir en Chrome*. Luego ⋮ → *Instalar app* (o *Agregar a la pantalla principal*).
- **iPhone (Safari):** abre el enlace en Safari, toca **Compartir** y luego **Agregar a inicio**.
- **Computadora (Chrome o Edge):** el ícono de instalar a la derecha de la barra de direcciones.

Chrome ofrece el botón **Instalar** recién cuando la página se usó un momento; antes de eso valen los pasos de arriba.

## Publicar una versión nueva

La app se publica con GitHub Pages desde la rama `main`, carpeta raíz.

1. Cada vez que cambies archivos de la app, sube el número de `VERSION` en [sw.js](sw.js) (por ejemplo de `v1` a `v2`). Así los celulares descargan la versión nueva; la app avisa con el botón **Actualizar**.
2. Si agregas un archivo nuevo (JS, CSS o un ícono), agrégalo también a la lista `SHELL` de `sw.js`.
3. Si cambias las tablas, sube `SCHEMA_VERSION` en [js/store.js](js/store.js) y agrega la migración en `migrate()`. Las bases viejas que lleguen por WhatsApp se actualizan solas al abrirlas.

## Probar en la computadora

```sh
python -m http.server 8000
# abrir http://localhost:8000
node --test tests/*.test.mjs
```

## Archivos

- `js/store.js`: tablas, reglas, consultas y la combinación de bases (SQLite con sql.js).
- `js/data.js`: formatos (guaraníes, fechas, cédula, chapa) y CSV.
- `js/persist.js`: guarda el archivo SQLite en IndexedDB.
- `js/app.js`: pantallas y formularios.
- `sw.js`: funcionamiento sin internet y recepción de archivos compartidos (Android).

## Estilo y bibliotecas

- El diseño sigue **Fluent 2** de Microsoft: sus colores, tipografía (Segoe UI), bordes, sombras y componentes, con los íconos oficiales *Fluent UI System Icons* (licencia MIT) incluidos en `index.html`.
- **sql.js 1.17.0** (SQLite 3.54 compilado a WebAssembly, licencia MIT) en `vendor/sqljs`.
- **qrcode-generator 1.4.4** (licencia MIT) en `vendor/qrcode`.

Todo va incluido en el repositorio para que la app funcione sin conexión.
