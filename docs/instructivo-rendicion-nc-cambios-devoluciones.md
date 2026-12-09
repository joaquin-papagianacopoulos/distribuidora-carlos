# Instructivo: notas de crédito, cambios y devoluciones

Todo se hace en la pestaña **Rendición** (↩️). Es solo para administradores y se usa siempre sobre un **pedido ya facturado**.

## Cuál elegir

| Situación | Qué cargar | Qué pasa con el stock | Qué pasa con la plata |
|---|---|---|---|
| El cliente devuelve mercadería | **Devolución** | Vuelve al stock (salvo lo roto/vencido) | Se descuenta de su deuda; si no debe nada, queda saldo a favor |
| El cliente cambia un producto por otro | **Cambio** | Vuelve el producto que entra y sale el nuevo | Se calcula la diferencia de precio: si es a favor del cliente se acredita, si debe pagar se suma a su deuda |
| Hay que compensar un monto sin mover mercadería (error de precio, descuento, bonificación) | **Nota de crédito** | No se mueve | Se descuenta de su deuda o queda saldo a favor |

## Antes de empezar

1. Tené a mano tu **PIN de administrador**.
2. Verificá que el equipo tenga conexión cuando quieras subir la rendición (se puede cargar sin conexión, pero no impacta en la cuenta del cliente hasta subirla).

## Paso a paso

### 1. Buscar el pedido
1. Entrá a **Rendición**.
2. En "Buscar pedido facturado" elegí la **fecha del pedido** y escribí el cliente o el n.º de pedido.
3. Tocá el pedido en la lista. Para elegir otro, usá **Cambiar**.

### 2. Cargar la operación
Elegí el tipo con los botones **Devolución / Cambio / Nota de crédito**.

**Devolución**
- En "Productos devueltos" escribí la cantidad de cada producto. No podés devolver más de lo facturado menos lo que ya se devolvió antes.
- Si la mercadería no sirve (rota, vencida), tildá **No vuelve al stock (roto/vencido)** en ese renglón: no suma stock y queda registrada como merma.

**Cambio**
- En "Entra (vuelve del cliente)" cargá las cantidades que devuelve el cliente.
- Buscá el producto nuevo en "Buscar producto" y poné la cantidad que **sale**. Podés sacar uno con **Quitar**.
- La app muestra la diferencia de precio antes de registrar.

**Nota de crédito**
- **Monto de la nota de crédito**: el importe a acreditar.
- **Factura**: tipo A o B, si corresponde.
- **N.º de NC (opcional)**: el número de la nota emitida.

### 3. Motivo y registro
1. Completá **Motivo** (mínimo 3 caracteres). Es obligatorio.
2. Tocá **Registrar rendición**.
3. Si hay errores, aparecen en rojo debajo del campo. Corregilos y volvé a registrar.

Al registrar, el mensaje dice: *"Rendición registrada en este dispositivo. Subila con tu PIN para que impacte en la cuenta del cliente."*

### 4. Subirla (importante)
1. Arriba, escribí tu PIN en **Tu PIN**.
2. Tocá **Subir y bajar rendiciones**.
3. Mientras falte subir, se ve el aviso "N pendiente(s) de subir" y en la lista figura como **Sin subir**. Una vez subida pasa a **Vigente**.

> Si el servidor rechaza la rendición, aparece como **RECHAZADA por el servidor (stock revertido)**. Revisá el motivo y volvé a cargarla.

## Revisar el día y descargar el PDF
- Abajo, elegí la fecha de la rendición: se listan todas las del día con tipo, cliente, importe y detalle, más los totales (devuelto, notas de crédito, cambios, mermas).
- **Descargar PDF** genera el reporte del día.

## Si te equivocaste: anular
1. En la rendición del día tocá **Anular**.
2. Escribí el motivo de la anulación.
3. Se revierten los movimientos de stock y el efecto en la cuenta del cliente. No se borra nada: queda como **ANULADA** con su motivo.

## Qué tener en cuenta
- **Saldo a favor:** si el cliente no tiene deuda, el crédito se guarda y aparece en su próxima boleta.
- **Comisiones:** si el pedido ya estaba cerrado en comisiones, la devolución o NC aparece como ajuste pendiente; si no, baja la comisión del período.
- **Panel:** las ventas y la ganancia del Panel se muestran netas de devoluciones y notas de crédito.
- **Vendedores y armadores no ven esta pestaña.** Si necesitan una devolución, tiene que cargarla un administrador.
- La nota de crédito de la app es un registro interno: el campo "N.º de NC" sirve para anotar el comprobante fiscal si lo emitís aparte.

## Ejemplos rápidos

- **Devolvió 2 cajas rotas de un pedido facturado:** Rendición → pedido → Devolución → cantidad 2 → tildar "No vuelve al stock" → motivo "Llegaron rotas" → Registrar → subir con PIN.
- **Cambió un sabor por otro del mismo precio:** Cambio → entra 1 del sabor viejo → sale 1 del nuevo → diferencia $0 → motivo "Cambio de sabor" → Registrar → subir.
- **Se cobró de más $1.500 por error de precio:** Nota de crédito → monto 1500 → motivo "Error de precio" → Registrar → subir.
