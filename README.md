# Easyco · 0.3

Piloto de comercio autónomo para hoteles. Incluye una interfaz en español, un servidor, aislamiento por empresa, compras simuladas, control de existencias y gestión de incidencias. No procesa tarjetas ni abre cerraduras. Usa solo datos de prueba.

## Arranque local

Se necesita Node.js 22.13 o posterior con SQLite integrado. No hay paquetes que instalar.

```sh
npm start
```

Abre [127.0.0.1:8080](http://127.0.0.1:8080). El servidor se limita a la interfaz local y usa la identidad de pruebas local-admin. La base queda en la carpeta ignorada `.local/`. Reinicia tras editar archivos del cliente para volver a generar los recursos.

Para simular un segundo usuario en otra terminal, desde la misma carpeta, en PowerShell puedes ejecutar lo siguiente.

```powershell
$env:EASYCO_DEMO_USER = "recepcion"
node scripts/local.mjs --port 8081
```

En macOS o Linux usa `EASYCO_DEMO_USER=recepcion node scripts/local.mjs --port 8081`. Visita el segundo puerto, copia su código en **Mi empresa** y añádelo como operador desde el primer puerto. Recarga el segundo panel para ver los hoteles compartidos. El servidor de desarrollo utiliza una identidad fija por proceso y no debe exponerse a Internet.

La versión independiente [web/index.html](web/index.html) también se puede abrir como archivo tras descomprimir el repositorio. Usa solo almacenamiento local y no incluye cuentas ni sincronización. Servir esos archivos por HTTP requiere la API. Las operaciones locales de la versión 0.1 no se importan automáticamente a la nube.

## Terminal táctil de cliente

En el panel, selecciona el hotel y pulsa **Terminal** para abrir una pestaña independiente. También puedes visitar [el terminal local](http://127.0.0.1:8080/terminal) para el primer hotel de la cuenta. El terminal necesita el servidor. La copia independiente en archivo conserva el simulador de administración.

Elige español, francés, inglés o neerlandés en el encabezado. El nombre de cada producto nuevo se muestra tal como lo registró el comercio. Pulsa **Acercar tarjeta**, usa los controles de simulación para tomar y devolver productos, revisa la cesta y confirma. El recibo puede imprimirse. **Finalizar** vuelve al inicio y descarta el recibo de la pantalla. También se oculta automáticamente a los 35 segundos.

Para ensayar una incidencia, elige **Solicitar revisión** y selecciona un motivo. La solicitud aparece en **Incidencias** del panel del hotel. El personal puede reabrir la cesta para corregirla o cancelar la sesión. La confirmación del pago de una cesta del terminal solo se acepta desde la sesión de compra. El terminal consulta los cambios cada cinco segundos durante la sesión activa. El panel puede tardar hasta su próxima actualización en mostrar la solicitud.

Cada hotel admite una compra activa. El cliente puede prolongar la sesión antes de que transcurran tres minutos sin operaciones. El plazo durante una incidencia es de diez minutos. Una sesión abandonada se libera al consultar de nuevo el terminal tras su vencimiento. Si se pierde la respuesta de un pago, la pantalla intenta recuperar el recibo una vez dentro de un minuto usando el identificador original, sin emitir otro cobro.

**Alcance de seguridad.** Es una demo privada para uso supervisado. La pantalla de cliente no contiene navegación de administración. La autenticación del sitio sigue siendo la de la cuenta abierta en el navegador. La pantalla completa no bloquea la navegación del dispositivo. Antes de dejar un terminal sin supervisión hacen falta una identidad dedicada con privilegios mínimos y un dispositivo administrado en modo quiosco.

## Recorrido

1. **Mi empresa** permite cambiar el nombre, añadir establecimientos y gestionar operadores. Las dos primeras ubicaciones tienen ventas de ejemplo. Una ubicación nueva comienza sin productos ni ventas.
2. En **Inventario**, añade productos con su precio, formato y stock. Para modificar el catálogo hay que terminar la sesión de compra.
3. En **Simular compra**, acerca la tarjeta de prueba. Usa + y − para simular retiradas y devoluciones. El límite es de 30 €. En el catálogo de Bruselas, un agua y un sándwich suman 9 € y liberan 21 €.
4. En **Revisar compra**, confirma el pago simulado o solicita una revisión. Una incidencia bloquea el pago hasta que se reabra la cesta o se cancele la sesión.
5. Comprueba el recibo, las existencias, las ventas y la actividad del establecimiento en **Mi empresa**.

## Modelo de acceso

En el despliegue privado, la identidad procede de la sesión verificada por la plataforma. El servidor rechaza llamadas sin identidad y comprueba el origen de las operaciones POST. Cada cuenta administra una empresa y puede ser operadora de otras. El código de cuenta es un identificador, no una credencial. Dar de alta un operador dentro de Easyco no modifica la audiencia privada del sitio. El acceso al sitio se concede por separado.

| Capacidad | Administrador | Operador |
| --- | --- | --- |
| Consultar ventas e inventario de la empresa | Sí | Sí |
| Simular compras y gestionar incidencias | Sí | Sí |
| Crear establecimientos y editar productos | Sí | No |
| Gestionar miembros de la empresa | Sí | No |

## Componentes

- [web/store.js](web/store.js) contiene el modelo compartido. El servidor recalcula precios e importes en céntimos a partir del catálogo.
- [web/cloud.js](web/cloud.js) sincroniza el panel activo aproximadamente cada 15 segundos. El directorio y los permisos se recargan al abrir el panel o actualizar Mi empresa. Una pantalla ya abierta puede mostrar datos anteriores hasta su próxima actualización.
- [server/api.mjs](server/api.mjs) implementa la API. El servidor guarda catálogo, cesta e incidencias en un documento versionado por hotel. Las ventas simuladas se conservan como recibos en el registro de eventos.
- [drizzle/0000_easyco.sql](drizzle/0000_easyco.sql) crea las tablas de cuentas, operadores, hoteles y eventos. Las migraciones posteriores deben añadirse en orden.
- [scripts/build.mjs](scripts/build.mjs) empaqueta el Worker con sus recursos. En producción requiere el enlace D1 `DB` y una pasarela que garantice la identidad de las solicitudes. El manifiesto de la instalación privada se mantiene fuera de este repositorio público.
- [scripts/sqlite.mjs](scripts/sqlite.mjs) reproduce localmente las operaciones de D1 con SQLite.

## API del piloto

| Método y ruta | Función |
| --- | --- |
| POST /api/open | Abre la empresa de la sesión y devuelve los hoteles accesibles |
| GET /api/state?hotel=ID | Obtiene estado, últimas 20 operaciones y recibos de los últimos 62 días |
| POST /api/command | Procesa un evento de compra o catálogo con hotel, version, requestId, action y data |
| POST /api/terminal | Abre la vista de cliente, procesa acciones de la cesta y permite recuperar el último pago por su identificador |
| POST /api/manage | Gestiona la empresa propia mediante rename, addHotel, grant y revoke |

La versión del hotel, el identificador de operación y la autorización del usuario se comprueban antes de aplicar cambios. Una escritura en conflicto devuelve 409 y requiere consultar de nuevo el estado. Una actualización y su evento se guardan en la misma transacción. No se repite automáticamente una operación de pago tras perder la conexión.

## Comprobaciones y alcance

```sh
npm test
npm run build
```

Las pruebas usan bases temporales en memoria. Una de ellas fuerza un fallo al guardar un evento para comprobar la reversión de la transacción.

Hay una sesión de compra simulada por hotel. El historial inicial de ejemplo se genera en el cliente y las ventas nuevas se almacenan en el servidor. El panel calcula los períodos según el calendario del dispositivo. El piloto aún requiere integrar un proveedor de pagos en su entorno de pruebas, autenticar dispositivos físicos y asociar las lecturas a sesiones independientes antes de probar una tienda real.
