# Easyco

Prototipo interactivo de compra autónoma para hoteles. Incluye la experiencia del huésped y el panel de gestión de dos establecimientos ficticios. La demo simula sensores, preautorización y cobro. No se conecta a terminales ni pide datos de tarjeta.

## Abrir la demo

Descarga y descomprime el repositorio. Abre [dist/index.html](dist/index.html) en un navegador moderno. No hay dependencias ni compilación. Para probar con almacenamiento persistente en un origen local estable, desde la raíz del proyecto ejecuta lo siguiente con Python 3.

```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory dist
```

Entra en [localhost:8080](http://localhost:8080). En Windows también puedes usar `py -m http.server 8080 --bind 127.0.0.1 --directory dist`.

## Recorrido de prueba

1. En Hotel Central, pulsa **Simular compra** y **Acercar tarjeta**. El límite ficticio es de 30 €.
2. Usa **+** para tomar un agua y un sándwich. Prueba **−** para devolver productos.
3. Pulsa **Revisar compra**. Con ambos productos, el total inicial es de 9 € y se liberan 21 € al confirmar. Puedes imprimir el recibo.
4. Comprueba el movimiento en **Ventas** y el cambio en **Inventario**. Cambia de hotel para ver sus datos independientes.
5. En una segunda compra, pulsa **Solicitar revisión** y explica el problema con datos ficticios. El pago queda bloqueado. En **Incidencias**, reabre la cesta, corrígela y vuelve a revisarla.
6. Finaliza o cancela la sesión antes de editar el catálogo. En Inventario puedes filtrar las referencias con tres unidades o menos, modificar precios, reponer y crear productos.

## Arquitectura

- [store.js](dist/store.js) contiene las reglas de sesión, validación de stock y cálculo de indicadores. Los importes se expresan en céntimos. La venta conserva una copia del precio y nombre de cada artículo.
- [app.js](dist/app.js) conecta la interfaz a esas reglas y guarda las modificaciones en localStorage por hotel. Las ventas de ejemplo se generan a partir de una semilla y una fecha de referencia. El inventario inicial representa el saldo disponible tras el historial ficticio.
- [visuals.js](dist/visuals.js) genera iconos, ilustraciones y trazados SVG. [style.css](dist/style.css) incluye estilos adaptativos y de impresión.

## Pruebas

Con Node.js 20 o posterior, ejecuta desde la raíz del repositorio lo siguiente.

```sh
node --test
```

## Límites del piloto

Una sesión por hotel y navegador. Los datos se guardan en el dispositivo y se pierden al borrar los datos del sitio. El modo de archivo local depende de la política de almacenamiento del navegador. Evita editar desde varias pestañas a la vez. No introduzcas datos personales.

Para un piloto físico se necesitan autenticación, permisos por establecimiento, persistencia transaccional en servidor, eventos de sensores con identificación de sesión y deduplicación, e integración con un proveedor de pagos en entorno de pruebas. La simulación actual no autoriza cargos ni controla cerraduras.
