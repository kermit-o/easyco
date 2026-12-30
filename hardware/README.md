# Easyco 1.1 · Ensayo con una bandeja

Para una demostración sin material, abre **Hardware** en el panel y sigue el [recorrido de ejemplo](../README.md). Para el ensayo USB, utiliza una nevera de prueba y una bandeja con un único tipo de producto. Las operaciones de este segundo recorrido sí se guardan en el piloto.

El [programa de referencia](easyco_bench/easyco_bench.ino) lee peso y tres señales de entrada. Deja fuera la alimentación y el accionamiento de una cerradura, la lectura de tarjetas y los cobros. Usa interruptores de banco independientes. Mantén desconectados los equipos de pago y las cerraduras reales.

## Preparación

Utiliza un ESP32 con los pines indicados, una célula de carga, un HX711 compatible con la placa y tres interruptores de prueba. Configura Arduino para tu modelo de ESP32 con la biblioteca [bogde/HX711](https://github.com/bogde/HX711). Comprueba la distribución de pines de tu placa y la [documentación GPIO de Espressif](https://docs.espressif.com/projects/arduino-esp32/en/latest/api/gpio.html).

| Función | GPIO de ejemplo | Señal que espera el programa |
| --- | --- | --- |
| Datos HX711 | 32 | DOUT |
| Reloj HX711 | 33 | SCK |
| Puerta | 25 | Contacto a GND cuando está cerrada |
| Pestillo | 26 | Contacto a GND cuando está bloqueado |
| Disponibilidad del lector | 27 | Contacto a GND cuando está disponible |

El programa configura los tres contactos como `INPUT_PULLUP`. La señal del lector solo representa disponibilidad. La autorización de pago la comprueba el servidor por separado.

1. En **Neveras**, registra una nevera con una bandeja. Abre **Sensores en otra pestaña** y copia el UUID que aparece tras `device=` en la dirección. Configura `DEVICE` en el programa y usa en `TRAY` el identificador de bandeja que muestra el ejemplo JSON del panel.
2. Con `COUNTS_PER_GRAM = 0.0f`, carga el programa y abre el monitor serie a 115200 baudios. Promedia varias muestras `RAW` estables con la bandeja vacía para obtener `ZERO`.
3. Coloca una masa conocida sobre la bandeja. Calcula `COUNTS_PER_GRAM = (media_con_masa - ZERO) / masa_en_gramos`. Conserva el signo y usa un valor de coma flotante distinto de cero. Vuelve a cargar el programa y cierra el monitor serie.
4. Registra el peso bruto por unidad y las existencias exactas. Para el ejemplo siguiente, coloca tres productos de 520 g. Prepara los tres interruptores en posición de contacto a GND.
5. Con un navegador compatible con Web Serial, abre **Neveras → Sensores** como administrador. Inicia la reserva de prueba desde **Acercar tarjeta** o desde el terminal de la misma nevera. Cuando aparezca la reserva, pulsa **Controlador con puerta**, elige el puerto y deja abierta la pestaña.
6. Espera la comprobación inicial. Libera el contacto del pestillo, simula la apertura y espera a que el panel muestre la puerta abierta. Retira una unidad. Simula el cierre y después el bloqueo. Verifica una unidad en la cesta antes de revisar y confirmar. Si iniciaste la sesión en el terminal, confírmala allí. Para cancelar, repón antes los productos.

## Protocolo Easyco 1

A 115200 baudios, el navegador escribe una línea terminada en LF con la versión, el identificador de nevera, el identificador de pesaje y la última secuencia aceptada. Puede repetir el saludo tras 1,8 s si la placa se reinicia. Si en 12 s no llega la primera lectura, comprueba los identificadores, la calibración y el puerto.

```text
EASYCO/1 11111111-2222-3333-4444-555555555555 aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee 0
```

El controlador devuelve un objeto JSON por línea con todos los pesos absolutos en gramos enteros. Esta secuencia de ejemplo representa el estado inicial, la apertura, una retirada, el cierre y el bloqueo.

```jsonl
{"protocol":"easyco-1","device":"11111111-2222-3333-4444-555555555555","channel":"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee","seq":1,"grams":{"1":1560},"door":"closed","locked":true,"reader":"ready"}
{"protocol":"easyco-1","device":"11111111-2222-3333-4444-555555555555","channel":"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee","seq":2,"grams":{"1":1560},"door":"open","locked":false,"reader":"ready"}
{"protocol":"easyco-1","device":"11111111-2222-3333-4444-555555555555","channel":"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee","seq":3,"grams":{"1":1040},"door":"open","locked":false,"reader":"ready"}
{"protocol":"easyco-1","device":"11111111-2222-3333-4444-555555555555","channel":"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee","seq":4,"grams":{"1":1040},"door":"closed","locked":false,"reader":"ready"}
{"protocol":"easyco-1","device":"11111111-2222-3333-4444-555555555555","channel":"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee","seq":5,"grams":{"1":1040},"door":"closed","locked":true,"reader":"ready"}
```

- Empieza por una secuencia superior a la recibida. Mantén `channel` durante el pesaje. El identificador separa sesiones, pero por sí solo no autentica el equipo.
- El programa requiere tres muestras con los mismos contactos y una variación máxima de 2 g respecto a la primera. Transmite cambios estables y repite el estado cada cinco segundos si sigue recibiendo muestras estables.
- El servidor conserva la última cesta válida si el lector indica `offline`, si las señales se contradicen o si hay un peso ambiguo. El margen por bandeja es el 10 % del peso de una unidad. Operaciones avisa si faltan muestras durante 15 s, aunque la pestaña mantenga abierto el puerto.
- El cierre con pestillo tras una apertura válida termina el pesaje. La revisión requiere productos y el pago requiere confirmación. Si vuelves desde la revisión, reconecta el controlador y valida el peso de la cesta actual antes de abrir otra vez. Con una cesta vacía, cancela para liberar la reserva.
- **Conectar USB** conserva el formato anterior para básculas simples. Selecciona **Controlador con puerta** para usar este programa.

## Comprobación y límites

Desde la raíz, ejecuta `node --test test/hardware.test.mjs`. Con `g++` disponible se compila el programa en el ordenador con entradas simuladas y se pasan sus mensajes por el código de Web Serial. Sin compilador, esa prueba se omite. Queda pendiente compilar para la placa concreta, comprobar la calibración y medir el comportamiento físico ante vibraciones, desconexiones y rebotes de los contactos.

El [servidor de pagos](../server/payments.mjs) admite simulación local y Stripe de prueba. El adaptador recibe `authorize`, `capture` o `void` y valida importes en céntimos de euro, referencia y resultado. FreedomPay queda pendiente de documentación del proveedor, acceso de prueba, equipo compatible y validación conjunta. El protocolo USB no transporta datos de tarjeta ni instrucciones de cobro.
