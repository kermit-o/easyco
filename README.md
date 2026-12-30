# Easyco · 1.1

Piloto de comercio autónomo para hoteles. Incluye una interfaz en español, un servidor, aislamiento por empresa, compras simuladas, control de existencias y gestión de incidencias. No procesa tarjetas ni abre cerraduras. Usa solo datos de prueba.

## Banco de pruebas y controlador con puerta

Desde el panel de administración, entra en **Hardware** (`/#hardware`). Puedes usar la nevera de ejemplo o una copia local de una nevera del hotel. La simulación se ejecuta en memoria y deja intactos el inventario, las ventas y la pasarela de pago.

1. Pulsa **Simular rechazo** y verifica que la puerta sigue cerrada. Después elige **Aprobar tarjeta de prueba** y **Simular apertura**.
2. En la nevera de ejemplo retira un agua y un sándwich. Devuelve el agua y retírala de nuevo. La cesta debe pasar de 9 € a 6,50 € y volver a 9 €.
3. Prueba el fallo del lector y restablece la lectura. Cierra la puerta y comprueba que la revisión permanece bloqueada hasta **Confirmar bloqueo**.
4. Revisa y confirma la cesta. El resultado simulado es una compra de 9 € y la liberación de los 21 € restantes.

Para ensayar con un controlador USB, abre **Neveras → Sensores**, inicia una reserva de prueba y selecciona **Controlador con puerta**. Este recorrido usa una sesión del piloto y puede modificar existencias de prueba. Utiliza una nevera de ensayo. La [guía técnica](hardware/README.md) incluye el protocolo, las instrucciones de calibración y un programa de referencia para ESP32 con una bandeja.

## Suscripciones comerciales de prueba

Abre **Suscripciones** o entra en `/#suscripciones` desde un establecimiento propio. Cada administrador gestiona sus fichas comerciales en todos sus establecimientos. La cantidad de neveras contratadas se introduce manualmente. Registrar una ficha no crea usuarios, no da acceso a un hotel y no cambia los pagos de los huéspedes. Las tarifas mensuales de ejemplo por nevera son 29 € para Esencial, 49 € para Plus y 79 € para Pro. Por ahora los planes solo cambian la tarifa.

1. Elige un plan, indica una empresa ficticia y guarda el borrador. El servidor valida la tarifa y la cantidad. El borrador queda fuera de las previsiones de ingresos.
2. Pulsa **Activar prueba**. La opción predeterminada es **Simulación en Easyco**. Se crea la primera factura y se calculan los períodos mensuales en UTC. Al volver a consultar el panel, el servidor genera los meses vencidos. **Avanzar un mes** permite ensayar la siguiente renovación sin esperar.
3. En **Cambiar cuota**, pasa de tres a cuatro neveras Plus. La cuota pasa de 147 € a 196 € en el siguiente período, sin prorrateo. Puedes imprimir las últimas 12 facturas de prueba. Carecen de validez fiscal.
4. **Cancelar renovación** programa el fin para el cierre del período y excluye la cuota de los ingresos previstos. **Mantener renovación** revierte la baja antes del vencimiento.

Cuando el servidor dispone de una clave de prueba, el alta permite elegir **Stripe Test**. Solo al confirmar esa opción se intenta crear un cliente anónimo, un producto y una suscripción mensual con una tarjeta de prueba. No se envían nombres ni correos a Stripe. **Sincronizar** consulta el estado y las facturas de esa suscripción. No hay webhooks y la previsión utiliza el último estado consultado. Ante una respuesta incierta, **Comprobar operación** reutiliza la misma solicitud durante un máximo de 23 horas. Después se necesita revisión manual en Stripe Test. No se admiten pagos en producción.

Los registros de `POST /api/billing` se guardan mediante `drizzle/0004_subscriptions.sql`. Las escrituras comprueban el propietario y la revisión de la ficha. Las pruebas en `test/billing.test.mjs` usan una base temporal y respuestas simuladas del proveedor. Para la integración se utilizan las rutas de [alta](https://docs.stripe.com/api/subscriptions/create), [modificación](https://docs.stripe.com/api/subscriptions/update) y [facturas](https://docs.stripe.com/api/invoices/list).

## Inventario inteligente

Entra en **Reposición** o abre `/#reposicion`. **Ver ejemplo** muestra tres neveras ficticias y no modifica las existencias. Puedes filtrar por ubicación, analizar 7 o 30 días de ventas y planificar 3, 7 o 14 días de cobertura.

1. En **Inventario**, el administrador puede guardar el coste unitario de cada producto. Deja el campo en blanco cuando lo desconozcas. El cero es un coste válido. El servidor excluye los costes de las respuestas para operadores y terminales, incluidos los recibos recuperados.
2. **Cobertura por bandeja** ordena las bandejas activas por tiempo estimado hasta el agotamiento. Divide las existencias por la media diaria de unidades vendidas en el período móvil. Solo incluye recibos confirmados del piloto. Para nuevas asignaciones y cambios de ubicación desde la versión 0.9, acorta el período al tiempo observado, con un mínimo de un día. Sin ventas no calcula una fecha y sugiere un mínimo de 4 unidades para superar el aviso de stock bajo.
3. El objetivo redondea al alza el consumo previsto. El plan reparte el stock libre del hotel una sola vez, antes de filtrar por ubicación. Las unidades de neveras en pausa siguen asignadas. La **Lista de compra** suma por producto lo que falta. No se envían pedidos. Revisa capacidad y caducidad. La demanda puede estar infravalorada si hubo roturas de stock o pausas.
4. Una vez terminadas las compras y pagos pendientes, pulsa **Trasladar** y confirma solo las unidades colocadas. El sistema incrementa la bandeja y reduce el stock libre sin alterar el total del hotel. Una modificación simultánea invalida la confirmación. Verifica los pesos tras la reposición.
5. **Margen por ubicación** agrupa las ventas por producto y ubicación, con el terminal general separado. Muestra el margen bruto en euros y como porcentaje del importe vendido. Resta los costes de los productos sin ajustar impuestos, comisiones u otros gastos. Cada nueva venta conserva su precio, ubicación y coste conocido. Para recibos sin coste guardado usa el coste actual y marca el resultado como estimado. Si tampoco existe coste actual, ofrece añadirlo. La ubicación de recibos antiguos se identifica como actual.

## Centro de operaciones

Abre **Operaciones** en la aplicación web o entra en `/#operaciones`. El panel consulta el hotel seleccionado cada 3 segundos cuando está visible, sin cuadros de diálogo ni ediciones en curso. Si pierde la conexión, muestra la hora de la última actualización. **Ver ejemplo** presenta tres neveras ficticias sin guardar cambios. Pulsa **Volver a mis datos** para recuperar el panel del hotel.

- Las compras activas y los avisos reflejan el estado actual. **Urgentes** incluye incidencias abiertas, pagos pendientes y problemas de conexión. **Stock** muestra las bandejas activas con 3 unidades o menos, incluidas las agotadas.
- Elige hoy, los últimos 7 días o los últimos 30 días según el calendario local del navegador. Las ventas se agrupan por identificador de nevera y el terminal general aparece por separado. Solo se suman recibos confirmados del piloto. Se excluyen reservas, cestas abiertas y datos históricos de ejemplo. **Ver detalle** permite consultar cada recibo.
- Durante una compra con pesaje USB, mantén abierta la pestaña de sensores de cada nevera. Informa del puerto cada 10 segundos aunque el peso no cambie. **Sin señal** indica al menos 35 segundos sin comunicación y puede deberse a una pestaña suspendida. **USB desconectado** requiere un evento de desconexión del navegador. **Lectura interrumpida** indica que terminó la lectura sin ese evento. Fuera de una sesión USB activa no se supervisa la conexión física.

La migración `drizzle/0003_usb_presence.sql` guarda la última señal por hotel y nevera. El administrador la envía a `POST /api/usb` durante el pesaje. El personal con acceso al hotel puede consultar el estado en `GET /api/state?hotel=…&ops=1`. Las señales no modifican la versión de las compras.

## Compras simultáneas

Cada nevera acepta una compra activa. El terminal general puede operar a la vez con las unidades sin asignar. Las reservas de 30 €, lecturas, incidencias, vencimientos y recibos se gestionan por separado. Los números de recibo se asignan por hotel. La configuración de inventario y los diagnósticos de mantenimiento requieren que no queden compras ni pagos pendientes en el hotel.

### Probar dos neveras

1. En **Neveras**, registra dos equipos en el mismo hotel. Puedes asignar agua a ambos repartiendo las unidades disponibles.
2. En la tarjeta de cada equipo, abre **Sensores en otra pestaña**. Pulsa **Probar recorrido** en ambas pestañas y mantén abiertas las dos compras.
3. Vuelve a **Neveras** para comparar las cestas. En **Pagos de prueba** verás una reserva por sesión. Cancela una y confirma la otra para verificar que solo se descuenta el stock de la compra confirmada.
4. Si prefieres probar los terminales de cliente, abre el enlace **Terminal** de cada tarjeta e inicia allí las reservas. En su pestaña de sensores correspondiente, pulsa **Reproducir recorrido**. Cada cliente confirma su propia cesta. Para hardware USB, conserva una pestaña abierta por controlador.

Si se interrumpe una respuesta de Stripe, **Comprobar operación** actúa sobre el pago seleccionado. Las demás neveras siguen disponibles. La prueba automatizada en [test/concurrent.test.mjs](test/concurrent.test.mjs) utiliza respuestas simuladas de Stripe. La identificación del hardware en tienda necesita validación física.

## Neveras por hotel

1. Abre **Neveras** o entra en `/#neveras`. Pulsa **Registrar nevera**, indica su nombre y ubicación y selecciona los productos. Cada bandeja usa el identificador de un producto. Introduce el peso con envase en gramos y el número de unidades colocadas.
2. En la tarjeta de la nevera, pulsa **Sensores** y **Probar recorrido** para simular una compra. Para probar con dos pantallas, abre **Terminal** desde la tarjeta de esa nevera, inicia allí la compra y en el panel abre los sensores del mismo equipo. El cliente confirma el cobro desde su propio terminal.
3. En **Configurar** puedes copiar el ejemplo de lectura para el controlador. Debe incluir el campo `device` con el identificador completo de la nevera, además de `seq` y `grams`. Los identificadores distinguen equipos dentro de la sesión de administrador. No autentican el hardware.
4. **Verificar USB** espera una muestra estable durante un máximo de 12 segundos y compara los pesos con las existencias sin abrir una compra. Funciona también durante una pausa de mantenimiento. El servidor guarda la hora de recepción de la última muestra. La etiqueta de lectura reciente dura un minuto. La última simulación se muestra aparte y no borra avisos del controlador.
5. Pulsa **Pausar** para bloquear compras de esa nevera. Para reponer productos, actualiza primero el stock total del hotel en **Inventario** y después las cantidades de cada bandeja en **Configurar**. Cambiar las bandejas restablece las lecturas anteriores. Cambiar el nombre conserva el identificador del equipo y el nombre anterior en los recibos ya emitidos.

El inventario total incluye las unidades de las neveras en pausa. El terminal general y el simulador general solo pueden vender unidades sin asignar. Una compra confirmada descuenta las unidades del hotel y de la nevera seleccionada en la misma operación. Cancelar conserva ambas cantidades. Durante una compra se bloquean los cambios de configuración. No hay supervisión USB en segundo plano.

## Sensores de peso

En el panel, abre **Sensores** o usa el enlace `/#sensores`. Pulsa **Probar recorrido · 30 €** para abrir una sesión de prueba y reproducir un recorrido en el catálogo inicial. Se retiran dos aguas y un sándwich y se devuelve un agua. El saldo final es 9 €. Revisa y confirma el cobro o cancela. Las reservas se procesan con la pasarela de pruebas configurada.

Para usar dos pantallas, abre **Terminal** desde el mismo establecimiento. Inicia allí la compra con una tarjeta de prueba. En el panel, abre **Sensores**, actualiza y elige **Reproducir recorrido** o **Simular pesos**. La cesta de la pantalla del cliente se actualiza al consultar el servidor. Solo el terminal que inició la sesión puede aprobar esa compra.

### Controlador USB experimental

1. Como administrador, edita cada producto en **Inventario**. Registra el peso bruto de una unidad con envase en gramos enteros y el stock exacto. Los artículos sin peso quedan fuera del modo USB. Los pesos sugeridos en la simulación son ficticios.
2. Usa una bandeja tarada por referencia. Conecta un controlador que entregue pesos estables por puerto serie a 115200 baudios. Abre una cesta vacía, pulsa **Conectar USB** en un navegador con Web Serial y selecciona el puerto. Mantén abierto el panel. El primer pesaje válido debe coincidir con el inventario completo.
3. Envía un objeto JSON por línea terminada en LF. Incluye todos los canales configurados, con el número de bandeja como clave. Usa pesos absolutos en gramos enteros y una secuencia positiva creciente durante toda la sesión, incluso tras reconectar. Emite una lectura estable al cambiar el peso y al cerrar la puerta. Evita transmitir muestras crudas continuas. El cuerpo de la petición completa admite 4096 caracteres.

Ejemplo del modo general sin nevera asignada para 22 aguas de 520 g y 8 sándwiches de 200 g.

```jsonl
{"seq":1,"grams":{"1":11440,"2":1600}}
{"seq":2,"grams":{"1":10400,"2":1600}}
{"seq":3,"grams":{"1":10400,"2":1400}}
{"seq":4,"grams":{"1":10920,"2":1400},"closed":true}
```

El controlador debe estabilizar las medidas. El servidor admite una desviación de hasta el 10 % del peso de una unidad por bandeja. Si el peso es ambiguo, supera el stock o la cesta rebasa 30 €, se mantiene la última cesta válida y se bloquea la revisión. El pago requiere una lectura válida, el cierre del pesaje y la confirmación del cliente. El campo opcional `closed` indica el cierre de puerta. También puedes pulsar **Cerrar pesaje** dentro de los 15 segundos siguientes a una lectura válida. Si vuelves a abrir la cesta, reconecta el controlador y envía una nueva lectura. Antes de cancelar, devuelve los productos físicos.

El prototipo utiliza la sesión del administrador para transmitir lecturas. Requiere un controlador que implemente este formato. El firmware de referencia usa el modo con puerta. Quedan fuera el reconocimiento visual, la autenticación individual de lectores y la identificación de productos colocados en otra bandeja. Cada equipo atiende a un comprador a la vez. La conexión física queda pendiente de validación.

## Pagos de prueba

Abre **Pagos de prueba** en el panel o pulsa **Acercar tarjeta** en el terminal. Elige un resultado de prueba. El servidor solo permite tres perfiles predefinidos y calcula el importe con su propio catálogo. No introduzcas números de tarjeta.

| Prueba | Resultado esperado |
| --- | --- |
| Pago aprobado con agua y sándwich del catálogo inicial | Reserva de 30 €, captura de 9 €, liberación de 21 € y un recibo |
| Cancelar la compra antes de confirmar | Liberación de 30 €, sin venta ni descuento de existencias |
| Tarjeta rechazada o fondos insuficientes | Registro de rechazo sin cesta, reserva ni venta |

El panel muestra hasta 100 movimientos por hotel. Una reserva y su cobro comparten la misma referencia. La columna de reserva inicial identifica el importe de origen en cada fila. No se debe sumar esa columna. Las ventas de ejemplo anteriores a esta versión no generan movimientos bancarios.

### Configuración del servidor

Sin `STRIPE_TEST_SECRET_KEY`, Easyco utiliza su simulador local. Con una clave secreta de pruebas de Stripe y acceso a la API, [el adaptador](server/payments.mjs) utiliza PaymentIntents en EUR con captura manual y tarjetas de prueba. Una credencial no compatible bloquea nuevas operaciones. El proveedor queda fijado al abrir la cesta. Un error de Stripe nunca convierte el cobro en una simulación local.

Configura la variable exclusivamente como secreto del servidor en el entorno de despliegue. En desarrollo puedes usar un archivo local ignorado `.env` con esa variable y ejecutar `node --env-file=.env scripts/local.mjs`. No publiques la clave en GitHub ni la compartas por chat. Las operaciones de prueba necesitan permisos de lectura y escritura sobre PaymentIntents.

La comprobación opcional `npm run check:stripe` requiere la variable en el entorno del proceso. También puedes ejecutar `node --env-file=.env scripts/stripe-check.mjs`. Crea operaciones en el entorno de pruebas de Stripe para verificar los dos rechazos, una cancelación y una captura parcial. No se ejecuta durante las pruebas normales ni durante el despliegue. Estas últimas usan respuestas de Stripe simuladas.

### Operaciones pendientes

El servidor reserva la versión de la cesta antes de contactar con Stripe. Si pierde la respuesta, conserva la operación bloqueada. En **Pagos de prueba**, el administrador puede pulsar **Comprobar operación**. Para una captura o cancelación, el servidor consulta primero el estado de la autorización. Si aún requiere la operación, la reenvía con la misma clave de idempotencia. Una autorización sin confirmar solo se puede reintentar durante 23 horas. Después se necesita revisión manual en el entorno de pruebas. Si la credencial falla, restablece el acceso a la misma cuenta antes de comprobar la operación.

Es una integración de pruebas de tarjetas en línea. No controla un lector NFC, no tiene webhooks ni realiza cobros reales. La clave configurada es común al despliegue privado. Antes de un uso comercial deben separarse las cuentas de comercio y añadirse la conciliación automática y la gestión de dispositivos.

Referencias de Stripe [tarjetas de prueba](https://docs.stripe.com/testing), [reserva y captura parcial](https://docs.stripe.com/payments/place-a-hold-on-a-payment-method), [cancelación](https://docs.stripe.com/api/payment_intents/cancel) e [idempotencia](https://docs.stripe.com/api/idempotent_requests).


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

Elige español, francés, inglés o neerlandés en el encabezado. El nombre de cada producto nuevo se muestra tal como lo registró el comercio. Pulsa **Acercar tarjeta**, elige **Pago aprobado** y usa los controles de simulación para tomar y devolver productos, revisa la cesta y confirma. El recibo puede imprimirse. **Finalizar** vuelve al inicio y descarta el recibo de la pantalla. También se oculta automáticamente a los 35 segundos.

Para ensayar una incidencia, elige **Solicitar revisión** y selecciona un motivo. La solicitud aparece en **Incidencias** del panel del hotel. El personal puede reabrir la cesta para corregirla o cancelar la sesión. La confirmación del pago de una cesta del terminal solo se acepta desde la sesión de compra. El terminal consulta los cambios cada dos segundos durante la sesión activa. El panel puede tardar hasta su próxima actualización en mostrar la solicitud.

Cada nevera admite una compra activa. El cliente puede prolongar la sesión antes de que transcurran tres minutos sin operaciones. El plazo durante una incidencia es de diez minutos. Una sesión abandonada se libera al consultar de nuevo el terminal tras su vencimiento. Si se pierde la respuesta de un pago, la pantalla intenta recuperar el recibo una vez dentro de un minuto usando el identificador original, sin emitir otro cobro.

**Alcance de seguridad.** Es una demo privada para uso supervisado. La pantalla de cliente no contiene navegación de administración. La autenticación del sitio sigue siendo la de la cuenta abierta en el navegador. La pantalla completa no bloquea la navegación del dispositivo. Antes de dejar un terminal sin supervisión hacen falta una identidad dedicada con privilegios mínimos y un dispositivo administrado en modo quiosco.

## Recorrido

1. **Mi empresa** permite cambiar el nombre, añadir establecimientos y gestionar operadores. Las dos primeras ubicaciones tienen ventas de ejemplo. Una ubicación nueva comienza sin productos ni ventas.
2. En **Inventario**, añade productos con su precio, formato y stock. Para modificar el catálogo hay que terminar todas las compras.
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
| Consultar neveras y últimas lecturas | Sí | Sí |
| Registrar, configurar, verificar y pausar neveras | Sí | No |
| Gestionar miembros de la empresa | Sí | No |

## Componentes

- [web/store.js](web/store.js) contiene el modelo compartido. El servidor recalcula precios e importes en céntimos a partir del catálogo.
- [web/cloud.js](web/cloud.js) sincroniza el panel activo aproximadamente cada 15 segundos. El directorio y los permisos se recargan al abrir el panel o actualizar Mi empresa. Una pantalla ya abierta puede mostrar datos anteriores hasta su próxima actualización.
- [server/api.mjs](server/api.mjs) implementa la API. El servidor guarda catálogo, cestas e incidencias en un documento versionado por hotel. Las ventas simuladas se conservan como recibos en el registro de eventos.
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
| POST /api/reconcile | Comprueba una operación pendiente como administrador del hotel |
| POST /api/manage | Gestiona la empresa propia mediante rename, addHotel, grant y revoke |

Envía `device` en la raíz de la solicitud para identificar la nevera o `null` para el terminal general. Los comandos de peso incluyen también el identificador en `data.device`. El mapa `state.checkouts` contiene las cestas por identificador de nevera y la clave `general`. Una sesión anterior a la actualización se convierte al leerla y se conserva en la siguiente escritura. La migración `0002_payment_device.sql` añade el identificador de equipo a los nuevos movimientos. Los anteriores se conservan sin atribución.

Una escritura en otra nevera puede cambiar la versión del hotel sin invalidar la cesta seleccionada. El servidor reintenta guardar el cambio sobre las últimas existencias y reutiliza cualquier respuesta ya recibida de la pasarela. Un cambio en la misma cesta o en el catálogo obliga a actualizar la vista.

La versión del hotel, el identificador de operación y la autorización del usuario se comprueban antes de aplicar cambios. Una escritura en conflicto devuelve 409 y requiere consultar de nuevo el estado. Una actualización y su evento se guardan en la misma transacción. No se repite automáticamente una operación de pago tras perder la conexión.

## Comprobaciones y alcance

```sh
npm test
npm run build
```

Las pruebas usan bases temporales en memoria. Una de ellas fuerza un fallo al guardar un evento para comprobar la reversión de la transacción.

El historial inicial de ejemplo se genera en el cliente y las ventas nuevas se almacenan en el servidor. El panel calcula los períodos según el calendario del dispositivo. Antes del uso en tienda se debe validar y autenticar el hardware y comprobar la identificación de compras simultáneas.
