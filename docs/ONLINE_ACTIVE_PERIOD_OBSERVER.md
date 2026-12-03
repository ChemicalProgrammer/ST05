# Indicador auxiliar de períodos activos

`eventChains.dynamicBottlenecks` contiene un diagnóstico pasivo con esquema
`ONLINE_ACTIVE_PERIODS_V1`. Se añade a cada ronda del motor continuo cuando está
habilitada la observación causal. No modifica producción, estados, controles,
semillas ni la referencia elegida para el OEE y Pareto existentes.

El indicador propone qué máquina tiene el período activo continuo transcurrido
más largo en el instante observado. Trabaja en línea, con el pasado disponible;
no implementa el algoritmo retrospectivo completo de Roser/Nakano/Tanaka ni
presenta sus resultados como probabilidades demostradas de cuello de botella.

## Estados y continuidad

| Clase | Estados del motor |
| --- | --- |
| Activos de procesamiento/transición | RUNNING, STARTING, RAMPING_UP, BACKUP_STOPPING |
| Activos de indisponibilidad propia | FAILURE, MICRO_STOP |
| Inactivos de espera | STARVED, WAITING_FOR_PRIME, BLOCKED, BACKUP_STOP, READY, IDLE |
| Excluidos de este indicador | PLANNED_STOP, EMERGENCY_STOP, PAUSED, STOPPED, DISABLED, OFFLINE, INACTIVE |

Procesar y reparar forman parte de un mismo período activo mientras no se
intercale una espera o exclusión. Por tanto `activeSeconds` no es disponibilidad
ni tiempo exclusivamente productivo: se desglosa en `processingSeconds` y
`repairSeconds`. Una falla puede ser una restricción aunque no esté produciendo.

Un estado desconocido se conserva como exposición desconocida y vuelve parcial
la cobertura. Si falta un equipo observado o aparece una discontinuidad temporal,
se informa la cobertura y se rompe la continuidad; nunca se rellena el hueco con
un período activo supuesto.

## Contabilidad y alcance

Los intervalos globales `soleSeconds`, `tiedSeconds` y `noActiveSeconds` particionan
el tiempo observado una sola vez. Los empates no se resuelven por ID o por la
posición del equipo en la línea. `current` describe el conjunto candidato actual.

Cada máquina conserva exposición activa, máxima duración activa, número de
períodos, membresía en el indicador único y membresía en empates. Las membresías
de empate de varias máquinas pueden solaparse: no se suman como pérdida de línea
ni como mejora recuperable. `indicatorTransitions` cuenta cambios del conjunto
indicador, incluidos entrada/salida de empates; `soleLeaderChanges` sólo cuenta
cambios directos entre dos indicadores únicos distintos.

Este diagnóstico debe contrastarse con las rutas físicas de eventos, buffers,
sensores y con intervenciones simuladas. No prueba por sí solo la causa física
de una falla ni identifica pérdidas parciales de velocidad cuando los estados
permanecen RUNNING. Tampoco añade tiempo a `referenceLossSeconds`, `lossGroups`
o Pareto.

Los estados estables comparten un intervalo acumulado, actualizado al cambiar
los estados o tomar una instantánea. No se recorre la lista de equipos en cada
tick estable. Las instantáneas se copian y pueden tomarse a mitad de una corrida
sin duplicar exposición al continuar.

Referencia metodológica: Roser, Nakano y Tanaka, *Shifting Bottleneck Detection*,
Winter Simulation Conference 2002, https://informs-sim.org/wsc02papers/145.pdf.

## Presentación en Observaciones y en el desglose

Las dos tablas principales de Observaciones (eventos y relaciones) se conservan.
Dentro de **Detalle técnico y Pareto**, el indicador dinámico muestra la cobertura
de rondas comparables y una tabla de exposición activa, reparación, indicador
único, membresía de empate y mayor período activo. Las exposiciones son medias
por ronda disponible; la última columna es el mayor período entre las rondas.
Los resultados antiguos sin este diagnóstico indican que hay que repetir la
base, exclusivamente dentro del detalle técnico; no invalidan su Pareto guardado.

Ctrl+Shift+D incluye **Mecanismos, cobertura de factores y diseño experimental**
cuando la búsqueda conserva esos datos. El registro conecta relación/evento
causa, mecanismo y papel con variables candidatas. El estado de alcance pertenece
a la relación, no significa que todas sus variables candidatas estén incluidas.
Los grupos sin factor, diferidos por presupuesto y pendientes de discriminación
quedan explícitos. La cobertura experimental no se denomina pérdida recuperada.
En planes `MECHANISM_GUIDED…` se explica que la respuesta primaria es producción
buena/min, que la eficiencia comparable retiene el ideal de la base y que el OEE
del diseño candidato se conserva aparte. La comparable puede superar 100% si la
capacidad aumenta.

Si existe `workflow.experimentalDesign`, se muestran tipo, puntos, rango,
parámetros, grados de libertad residuales, interacciones incluidas y diferidas.
`experimentalDesign.factors` permite listar los paquetes realmente seleccionados
como F1, F2… con equipos, variables y mecanismos asociados. Un reemplazo mantiene
su paquete indivisible; sus parámetros no adquieren efectos independientes por
figurar en varias líneas de la tabla. Las columnas usan el control de anchura
existente y no se añaden descripciones a las barras de progreso.
