# Incidentes, catálogo y Pareto del observador

El motor continuo observa los estados reales del simulador después de actualizar
el control y las estadísticas de cada tick. No genera otra simulación, modifica
el flujo ni consume números aleatorios. Cada ronda y semilla conserva evidencia
independiente. La instrumentación temporal no está implementada para el motor
SimPy: los resultados sin evidencia completa mantienen el diagnóstico estático
y el Pareto de estados disponibles, con una advertencia explícita.

## Contrato de detección

`ObserverEventCatalog.js` publica `LINE_EVENT_CATALOG_V2`. Cada entrada contiene
identificador, nombre, alcance, papel, evidencia necesaria y posible solución en
español e inglés. Las soluciones son hipótesis para contrastar, no intervenciones
demostradas ni ganancias de OEE.

| ID | Fenómeno | Evidencia que utiliza el observador |
| --- | --- | --- |
| F01 | Falla propia | Estado FAILURE y episodio de falla. |
| F02 | Microparo propio | Estado MICRO_STOP; no equivale a falla de categoría menor. |
| F03 | Falta de material o consumible | No instrumentado. STARVED no prueba falta de consumible. |
| F04 | Salida externa no disponible | No instrumentado. Requiere señal de retirada/descarga. |
| F05 | Falta de alimentación | STARVED/WAITING_FOR_PRIME; una compuerta conectada permite proponer propagación. Sin origen conocido se conserva como sin resolver. |
| F06 | Bloqueo | BLOCKED/BACKUP_STOP; se rastrean compuertas de recepción/control conectadas. |
| F07 | Reserva agotada durante interrupción | Buffer vacío con proveedor en FAILURE/MICRO_STOP, o lleno con receptor en esos estados. No demuestra longitud insuficiente. |
| F08 | Orden backup por pulso de paso | Orden registrada PULSING, backup activo y buffer no lleno. |
| F09 | Desbordamiento con orden de paro | Intervalo de overflow registrado y orden backup activa. |
| F10 | Rebloqueo antes de una unidad | Contador del reinicio bloqueado antes de producir una unidad de salida anterior. |
| F11 | Retardo de liberación con espacio | Backup activo, haz CLEAR, temporizador en curso y espacio de entrada para una unidad. No demuestra retardo excesivo. |
| F12 | Vacío tras arrancar por prime | Episodio del diagnóstico existente dentro de cinco segundos tras empezar el flujo. |
| F13 | Espera de prime con producto accesible | WAITING_FOR_PRIME, haz prime CLEAR y al menos una unidad en la cola disponible de descarga; no se usa inventario aún en tránsito. |
| F14 | Capacidad de transporte insuficiente | Hipótesis estática; requiere comparar velocidad, paso y demanda en unidades compatibles. No se deduce de un tick. |
| F15 | Atasco mecánico o patinaje | No instrumentado. Requiere telemetría de movimiento/producto o falla. |
| F16 | Capacidad operativa insuficiente | Hipótesis estática de balance; requiere demanda, velocidad operativa y capacidad comparables. |
| F17 | Saturación sin recuperación | Contador de saturaciones repetidas sin bajar del 90% de inventario. |
| F18 | Reinicio o rampa | STARTING/RAMPING_UP/transición productiva BACKUP_STOPPING. Exposición local de recuperación, no minutos de paro exclusivos. |
| F19 | Parada programada | PLANNED_STOP. El tiempo propio de la referencia queda fuera del Pareto de paros. |
| F20 | Descarte modelado | Incrementos reales de merma por macroparo o overflow; otras fallas de calidad no están instrumentadas. |
| F21 | Sensor de Back-up ocupado | Señal de ocupación observada en el conveyor. |
| F22 | Orden de paro activa | Salida de control de Back-up al equipo anterior. |
| F23 | Entrada sin espacio | La entrada carece de espacio para otra unidad. |

La cronología de cada ronda conserva el paso precedente y los instantes de apertura y cierre de cada señal. Un episodio permanece abierto mientras alguno de sus pasos siga activo. La duración del grupo abarca del primer inicio al último cierre. Las señales simultáneas se registran con la resolución del motor.


Los eventos sin instrumentar aparecen en el catálogo, nunca como causas
diagnosticadas automáticamente. Un paro ordenado no clasificado se conserva como
`U_STOP`, sin convertirlo en falla mecánica. F14/F16 siguen siendo análisis de
capacidad estáticos en el diagnóstico local, no episodios temporales inventados.

## Identidad y relación entre incidentes

`eventChains.incidentPolicy = INCIDENT_ORIGIN_EXCLUSIVE_V1` añade:

- `incidents`: identificador `I000001` local a cada ronda, equipo, categoría,
  papel, inicio/fin, tiempo del desencadenante, pérdida exclusiva de referencia,
  incidentes padres y observaciones por equipo. Las fallas repetidas reciben
  identificadores diferentes, incluso cuando permanece un efecto anterior.
- `observations`: filas con equipo, evento, papel, medida, exposición local o
  cantidad, frecuencia e intervalo. No son sumandos de la pérdida de línea.
- `lossGroups`: acumulados por desencadenante/equipo, más categorías concurrentes
  y sin resolver. Conservan todos los ticks para Pareto.
- `catalogObservations`: acumulados completos por equipo, categoría, papel y
  unidad, incluyendo sucesos posteriores al límite del registro detallado.
- `incidentCoverage`: cobertura del detalle retenido; no es la cobertura del
  acumulado de Pareto.

Las conexiones y compuertas activas determinan las rutas de propagación. Un
síntoma continuo con la misma compuerta puede retener su procedencia tras terminar
la falla inicial. La primera marca de tiempo no basta para establecer causalidad.
Si compiten varios orígenes, el intervalo pertenece a un incidente concurrente
con sus padres; no se elige arbitrariamente uno ni se entrega todo el intervalo
a cada padre. La política es conservadora: no reparte pérdidas sin evidencia.

F08/F11/F13 pueden originar una restricción explícita de control en el equipo
afectado. Por ejemplo, después de reparar una falla, una espera con temporizador,
haz libre y espacio de entrada empieza un incidente F11; ese tramo deja de
cargarse automáticamente a la falla anterior. Esto identifica una hipótesis de
control, no demuestra que eliminar el retardo sea seguro o beneficioso.

Los reinicios/rampas pueden conservar la relación con el incidente anterior.
Sus minutos son exposición local, no una estimación de pérdida de producción.
Las unidades descartadas mantienen su unidad original y no se convierten
artificialmente a minutos ni se suman al Pareto de paros.

## Contabilidad de Pareto

Para cada ronda:

`sum(lossGroups.seconds) = eventChains.referenceLossSeconds`

El reloj incluye FAILURE, MICRO_STOP, STARVED/WAITING_FOR_PRIME y
BLOCKED/BACKUP_STOP de una sola referencia. Excluye pérdidas de velocidad en
marcha, rampas, transición productiva de paro y paradas propias programadas o
administrativas de referencia. Por tanto no pretende explicar por sí solo todo
el complemento del OEE.

El promedio de cada desencadenante usa todas las rondas, incluso las que
tuvieron ese origen sin transmitir una pérdida a la referencia. Pareto ordena
los minutos exclusivos de referencia y calcula porcentaje y acumulado. El 80%
define los primeros experimentos, no descarta definitivamente las demás causas.
Una causa breve que deja un efecto largo puede adelantarse a una falla local
más larga sin impacto observado en la referencia. Cero impacto tampoco prueba
por sí solo que el buffer absorbiera toda la interrupción.

Los factores candidatos incluyen tanto intervenciones sobre el origen como
controles de los conveyors en la ruta. Los orígenes de un intervalo concurrente
siguen disponibles para contrastar; no reciben una ganancia demostrada. Los
escenarios siguen sujetos a confirmación y al criterio de desbordamiento.

`prioritizeScenarioLosses` usa `lossGroups` cuando todas las rondas comparables
contienen esta política. Para resultados antiguos conserva los acumulados V1;
si falta una ronda o duración comparable, informa la limitación y utiliza el
Pareto de estados. Nunca fabrica incidentes retroactivamente.

## Interfaz, exportación y límites

Observaciones presenta dos tablas principales:

1. **Eventos separados:** identificador A, B, C…; equipo; fenómeno; minutos
   locales medios por ronda observada. El mismo fenómeno en equipos distintos
   tiene identificadores distintos. Los papeles de una misma observación se
   consolidan para mostrar su exposición total.
2. **Relaciones entre eventos:** identificador R1, R2…; eventos asociados con sus
   minutos dentro del grupo; suma de esos tiempos; evento causa propuesto;
   pérdida exclusiva en referencia. Las interrupciones repetidas se agrupan por
   su desencadenante observado, sin afirmar que todos los efectos sucedieron
   simultáneamente. Un evento puede participar en varios grupos; cada grupo
   recibe sólo su exposición observada, no todo su tiempo global otra vez.

Por ejemplo:

| Eventos separados | Minutos locales |
| --- | ---: |
| A | 204 |
| B | 105 |
| C | 90 |
| D | 84 |

| Relación | Suma de tiempos | Evento causa propuesto |
| --- | ---: | --- |
| A + B | 309 | A |
| C + D | 174 | C |

La suma 309 puede contener minutos simultáneos de distintos equipos. No es la
pérdida de línea: Pareto sigue usando la columna exclusiva de referencia. La
causa se obtiene de la evidencia del observador, nunca de cuál evento recibió
la letra A o tuvo más minutos. Los grupos concurrentes y sin resolver conservan
su estado de incertidumbre, sin inventar un evento causa único. Un grupo de un
solo evento indica explícitamente que no contiene otros eventos relacionados.

Los valores de ambas tablas son promedios sobre todas las rondas observadas,
incluyendo ceros; si falta una ronda se informa la cobertura parcial. Los
conteos y las cantidades descartadas no se convierten en minutos.

`eventChains.eventExposurePolicy = GROUPED_LOCAL_EXPOSURE_V1` conserva los tiempos
locales completos en `lossGroups[].events`, separados de `lossGroups[].seconds`
(pérdida exclusiva). Los acumulados no dependen del límite de incidentes ni del
número de observaciones detalladas. Para datos anteriores, sólo se aprovechan
los incidentes realmente guardados y se advierte si su cobertura es parcial.
`ObservationTables.js` publica `LINE_OBSERVATION_TABLES_V1` con identificadores,
promedios y cobertura, también incluido en el JSON de diagnóstico.

El bloque desplegable **Detalle técnico y Pareto** conserva el Pareto previo,
los incidentes por ronda/semilla, evidencia, posible solución, medida local y
catálogo. La pérdida exclusiva se imprime una sola vez en el encabezado del
incidente. Los intervalos incluyen su identificador. Ctrl+Shift+D explica la
agrupación, porcentajes, cobertura, rutas, categorías ambiguas y factores
admisibles.

Se conservan hasta 128 incidentes y 16 filas locales por incidente, además de
128 intervalos de referencia. La interfaz muestra como máximo 50 incidentes y
240 filas locales, e informa la cobertura. Los acumulados completos no dependen
de esos límites. Las exportaciones de observaciones contienen el catálogo una
vez y el detalle por ronda. Los diagnósticos de candidatos omiten el historial
y el detalle de incidentes para evitar duplicarlos en cada evaluación.

Para generar los nuevos incidentes hay que volver a ejecutar la simulación base.
No se requieren más iteraciones ni corridas para producir la observación.

## Validación de rendimiento

Al introducir el catálogo, antes de añadir las dos tablas de resumen, se
comparó el bundle anterior con el nuevo usando el mismo caso demo de 19
equipos, semilla 51, 1 200 segundos simulados y tick de 0.25 segundos (4 800
ticks), alternando versiones y descartando dos calentamientos. La mediana de
tres repeticiones locales fue 1 249 ms frente a 1 322 ms (aproximadamente 6%
adicional), con el mismo resumen numérico. Es una comprobación descriptiva en
Node/VM, no una garantía de duración en el navegador o para otros casos.

Los intervalos estables acumulan duración y actualizan su detalle al cambiar de
estado o tomar una instantánea. Las instantáneas intermedias se verifican para
evitar duplicar el tiempo al continuar una simulación. No se agregan corridas.
