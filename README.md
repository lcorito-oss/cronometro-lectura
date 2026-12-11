# Cronómetro de Lectura

PWA para registrar sesiones, tiempo, avance y páginas de los libros. Se puede instalar en teléfono o computadora y guardar sesiones sin conexión.

## Componentes

| Componente | Función |
| --- | --- |
| GitHub Pages | Publica la interfaz. |
| `index.html` | Biblioteca, cronómetro, metas y sincronización. |
| `sw.js`, `manifest.json`, iconos | Instalación y uso sin conexión. |
| [`apps-script/Code.gs`](apps-script/Code.gs) | API de Google Apps Script. |
| Google Sheets | Guarda sesiones y datos de libros. |
| Dispositivo | Conserva la configuración, las metas y las sesiones pendientes. |

La dirección de Apps Script se configura en cada dispositivo; no se incluye en el repositorio.

## Hojas de cálculo

La pestaña `Sesiones` contiene: A Fecha, B Libro, C Minutos, D Avance, E KindleFalta y F ID sesión. El ID permite reintentar una sincronización sin duplicar la sesión.

La pestaña `Libros` contiene: A Título, B Formato, C Páginas totales y D Autor. Apps Script puede crearla al guardar datos del libro. Para copiar títulos de sesiones existentes, ejecuta una vez `crearPestanaLibros()` en el editor de Apps Script.

## Métricas

- **Hoy:** minutos registrados más el tiempo de la sesión en curso. Meta predeterminada: 30 minutos.
- **Gráfica:** minutos y páginas estimadas de los últimos siete días móviles.
- **Reto semanal de páginas:** suma páginas estimadas de lunes a domingo; muestra cuántas faltan y el ritmo diario necesario. Meta predeterminada: 200 páginas.
- **Terminados:** libros que alcanzaron 100 % durante el año actual, más los libros previos definidos en `LIBROS_PREVIOS`. Meta predeterminada: 24 libros.
- **Días de lectura:** reto semanal opcional para leer al menos un minuto en los días elegidos. Meta predeterminada: 4 días; se puede cambiar de 1 a 7. Un día cuenta al registrar al menos 1 minuto.
- Las metas se pueden cambiar y se guardan en cada dispositivo.

Las páginas se estiman multiplicando el aumento del avance porcentual por las páginas totales. Una corrección descendente no resta páginas ni hace que una subida posterior vuelva a contarlas. Si el primer avance registrado ya es mayor que 0 %, se toma como progreso desde 0; el historial previo a la app no se puede reconstruir.

## Sin conexión

La app guarda su interfaz en el navegador. Las sesiones nuevas quedan pendientes en el dispositivo hasta que vuelve la conexión; luego se envían a Sheets. Los datos del servidor se actualizan al sincronizar.

## Configuración

1. Crea una hoja y una pestaña llamada `Sesiones` con los encabezados `Fecha | Libro | Minutos | Avance | KindleFalta | ID sesión`.
2. En *Extensiones → Apps Script*, copia [`apps-script/Code.gs`](apps-script/Code.gs) y guarda.
3. En Apps Script, abre *Implementar → Nueva implementación → Aplicación web*. Elige *Ejecutar como: Yo* y *Quién tiene acceso: Cualquier persona*. Implementa y copia la URL terminada en `/exec`.
4. En GitHub, publica la rama `main`, carpeta raíz, desde *Settings → Pages*.
5. Abre la web con internet y configura la URL `/exec` en cada dispositivo. Instala la PWA desde el menú del navegador, si quieres.

### Clave opcional

Para activarla, agrega la propiedad `CLAVE` en *Configuración del proyecto → Propiedades de la secuencia de comandos* y escribe ese mismo valor en cada dispositivo. El código solo lee la propiedad: **el valor de la clave no va en este repositorio**. Si la propiedad no existe, la API no exige clave. Es una clave compartida, no una cuenta individual; cámbiala en Apps Script y en los dispositivos si se expone.

### Publicar cambios

Tras modificar `apps-script/Code.gs`, guarda y actualiza la implementación web existente en *Implementar → Administrar implementaciones*, seleccionando **Nueva versión**. Así se conserva la URL `/exec`.

Al cambiar la interfaz, incrementa el nombre de caché en `sw.js` (por ejemplo, `cronometro-v42` a `cronometro-v43`). Si un dispositivo instalado sigue mostrando una versión anterior, ciérralo y vuelve a abrirlo.

## Uso y ayuda

- Añade `?libro=Título` a la URL para abrir con un libro seleccionado.
- Usa `?reset=1` para borrar la URL de Apps Script y la clave guardadas en ese dispositivo.
- Si una sesión queda pendiente, abre la app con internet y espera a que sincronice. No borres los datos del navegador si hay pendientes.
- Si no cargan los libros, verifica URL, clave y acceso de la implementación. Tras cambiar Apps Script, publica una nueva versión.
- Para uso sin conexión, abre primero la app con internet.

## Archivos

```text
.
├── README.md
├── apps-script/
│   └── Code.gs
├── index.html
├── sw.js
├── manifest.json
├── apple-touch-icon.png
├── icon-192.png
├── icon-512.png
└── icon-maskable-512.png
```
