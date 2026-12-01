# Guía de campo para diagnosticar acumulación en conveyors

Para líneas de empaque con acumulación en una sola fila. La cola se forma en la entrada de la máquina aguas abajo y crece hacia la descarga de la máquina aguas arriba. Las direcciones indicadas suponen esa geometría. *Backup* solicita el paro de la máquina anterior. *Prime* indica que hay reserva para alimentar a la siguiente. Verificar en el PLC qué permisos gobierna cada señal durante el arranque y la marcha.

## Cómo observar un episodio

Registrar con una base de tiempo común el estado físico del haz, la entrada del PLC, la orden de paro o marcha y la respuesta física (última descarga o primer consumo). Anotar formato, velocidad, unidades en tránsito, cola disponible, espacio libre utilizable y estado de ambas máquinas. Medir tanto la formación como la desaparición de la cola.

- **Retardo**. La ubicación representa la reserva buscada, pero el control acepta pulsos pasajeros o espera demasiado ante una condición sostenida.
- **Posición**. Cuando cambia físicamente la señal, ya hay exceso o déficit de reserva. Cambiar la posición modifica el inventario al que se solicita la acción.
- **Ambos**. Se observan por separado una reserva inadecuada y un problema de discriminación temporal.
- **Capacidad**. Con señal y respuesta adecuadas, el espacio útil sigue siendo insuficiente para interrupciones que interesa absorber.

## Backup — paro y liberación de la máquina anterior

| Qué se observa | Ajuste a investigar | Qué medir y cómo distinguirlo |
|---|---|---|
| Una caja larga o un grupo en movimiento provoca paro por backup. | Aumentar el retardo de bloqueo si hay reserva. | Medir la duración de los pulsos normales, incluso a velocidad baja, y el máximo tiempo disponible ante una cola real. Debe existir una ventana entre ambos. |
| Al cubrirse el sensor hay espacio suficiente, pero se agota antes de que salga la orden de paro. | Reducir el retardo de bloqueo. | Contar las unidades que entran entre sensor cubierto y orden del PLC. Verificar que aún se distinguen los pulsos normales. |
| Al cubrirse el sensor ya falta espacio para recibir la descarga residual. | Mover el backup hacia la máquina de salida para detectar antes la cola. | Contar unidades adicionales hasta la última descarga y descontar las retiradas en ese intervalo. Incluir la fase de ciclo con mayor descarga residual. |
| La máquina se detiene por paros cortos y siempre sobra espacio después de la última descarga. | Evaluar mover el backup hacia la máquina de entrada. | Medir reserva sobrante en varios episodios y formatos. Conservar espacio para la variación de la respuesta al paro. |
| Un hueco entre cajas libera la máquina y a los pocos segundos vuelve a bloquearse. | Aumentar el retardo de liberación. | Comparar huecos pasajeros con despejes reales. Contar rearranques seguidos de un nuevo bloqueo. |
| Se despejó la zona y ya cabe producto, pero la máquina anterior sigue esperando. | Reducir el retardo de liberación si retiene el permiso. | Separar sensor libre → permiso de marcha → primera descarga. Identificar qué intervalo concentra la espera. |
| Un retardo corto produce falsos paros y uno suficientemente largo consume la reserva ante una cola real. | Ajustar posición y retardo de bloqueo. | Buscar un punto que detecte antes la cola, medir allí el paso normal y comprobar el espacio restante después de parar. |
| Con idéntica orden de paro, la máquina entrega cantidades residuales muy diferentes. | Revisar secuencia de paro y dimensionar la reserva por fase del ciclo. | Registrar producto interno, movimientos pendientes y última descarga. Repetir en varias fases y formatos. |

## Prime — permiso de alimentación de la máquina siguiente

| Qué se observa | Ajuste a investigar | Qué medir y cómo distinguirlo |
|---|---|---|
| Un producto aislado autoriza el arranque y la máquina vuelve a quedarse sin alimentación. | Aumentar el retardo de presencia si permite distinguir paso de reserva. | Comparar la duración de la señal en tránsito con la de una cola estable. |
| La señal permanece cubierta, pero se agota la reserva durante el arranque. | Alejar el prime de la entrada de la máquina siguiente para exigir más cola. | Medir consumo menos llegadas desde la orden de marcha hasta estabilizarse. Verificar que el producto pueda alcanzar la alimentación a tiempo. |
| Hay inventario suficiente y la máquina está lista, pero la cola tarda en alcanzar el sensor. | Acercar el prime a la entrada de esa máquina. | Contar la reserva aprovechable y comprobar que mantiene la alimentación al arrancar. |
| La cola ya cubrió el prime de forma estable, pero el permiso llega tarde. | Revisar retardo de presencia y demás permisos. | Medir sensor cubierto → permiso. Identificar temporizador activo, estado de equipo listo, alarmas y dependencias. |
| Un hueco fugaz durante marcha provoca paro aunque la entrada sigue alimentada. | Revisar lógica de marcha y retardo por pérdida de presencia. | Comprobar si el diseño requiere prime para arrancar o también durante marcha. Contrastar la pérdida de señal con la alimentación efectiva. |
| Grupos pasajeros autorizan el arranque y, aun con cola estable, falta reserva. | Ajustar posición y retardo de presencia. | Dimensionar primero la reserva para el arranque. En la posición elegida, medir pulsos de paso y ocupación sostenida. |
| El prime permanece cubierto mientras la máquina está sin alimentación. | Revisar transporte, guías y transferencia. | Seguir físicamente una unidad desde el sensor hasta la entrada. Buscar patinaje, atascos o transferencia irregular. |

## Longitud y capacidad de acumulación

| Qué se observa | Qué evaluar | Criterio de decisión |
|---|---|---|
| Una interrupción breve y frecuente llena toda la zona útil. | Capacidad adicional. | Calcular el máximo saldo acumulado de entradas menos salidas durante el episodio. Descontar espacios libres al inicio y preservar la reserva de paro. Convertir unidades faltantes a metros con el paso acumulado del formato. |
| Microparos aguas arriba vacían el conveyor y dejan sin producto a la máquina limitante. | Reserva operativa y, si hace falta, longitud. | Medir inventario inicial y consumo durante el microparo. Si al inicio sobraba espacio, investigar por qué había poca reserva. |
| El primer paro se absorbe bien y el siguiente encuentra la zona casi llena. | Capacidad de recuperación. | Medir salida menos entrada durante la recuperación. Comparar el tiempo de vaciado con el tiempo entre paros. |
| Se alcanza el límite operativo con huecos grandes o zonas inutilizables. | Capacidad efectiva, guías y transferencias. | Contar las unidades que el formato admite realmente. Verificar estabilidad del producto y presión admisible en acumulación. |
| La pérdida aparece solo con un formato o a velocidad baja. | Receta de control, detección y capacidad por formato. | Medir por separado la duración de los pulsos y las unidades por metro. |
| Hay muchos paros cortos y unos pocos muy largos. | Selección de eventos que justifiquen ampliar. | Agrupar por duración y frecuencia. Estimar producción final recuperable para cada longitud y comprobar si el equipo siguiente puede vaciar la cola. |

## Aplicación en LineLab

La tabla de diagnóstico de Basic muestra hallazgos con tiempo medido. Ordena por duración observada descendente. A igual duración, prioriza el desbordamiento y después la frecuencia. El tiempo observado indica exposición y por sí solo no cuantifica producción perdida. Esta guía reúne las 21 situaciones de campo para consulta independiente.

En los episodios de backup que llegan al paro observado, el observador registra espacio libre al detectar y al ordenar el paro, y el máximo incremento neto de inventario más producto derramado después de la orden. Compara ambas reservas con esta demanda. Si la reserva era suficiente al detectar y dejó de serlo al ordenar el paro, el análisis propone probar un retardo menor. Si ya faltaba reserva al detectar, propone probar la posición. Esta comparación usa los pasos temporales de la simulación. La prueba del escenario determina el efecto real del ajuste en el modelo.

El paso de producto que activa el backup, la espera con haz libre durante el temporizador y la falta de alimentación con prime cubierto se registran por separado. Los retardos o permisos de PLC no modelados, la fase mecánica de descarga, el patinaje, las guías y las comparaciones entre formatos requieren comprobaciones adicionales. La acumulación o el vaciado por sí solos no establecen cuántos metros hacen falta. Para evaluar una ampliación, comparar la producción y la recuperación de la cola bajo condiciones equivalentes.

## Comprobación en planta

Ejemplo ilustrativo. A 30 cajas/min, algunos grupos mantienen el backup cubierto 1.2 s. Cuando llega una cola real queda un espacio libre y después de recibir el paro la empacadora aún entrega dos cajas. Incluso con respuesta inmediata del PLC falta un espacio si aguas abajo permanece detenido. Investigar una detección más temprana y después medir el retardo admisible en esa posición.

Para aislar el efecto, comparar la condición actual, el ajuste de retardo, el cambio de posición y ambos juntos en condiciones comparables. Si se estudia una ampliación, incluir longitud sola y longitud con controles ajustados. Registrar producción final, desbordamiento, minutos de bloqueo, minutos sin alimentación y frecuencia de rearranques. Documentar el backup desde la descarga anterior y el prime desde la entrada siguiente, junto con el sentido del flujo.

## Referencias

- [Nercon — Criterios para dimensionar acumulación](https://www.nerconconveyors.com/Nercon-Blog/Check-List-Criteria-for-Accumulating-Conveyor-Systems)
- [Banner Q4X — Temporización de las salidas](https://www.manualslib.com/manual/1210993/Banner-Q4x.html?page=13)
