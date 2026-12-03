# Exposición experimental guiada por mecanismos

`recommendedMechanismExposure(simulation, options)` calcula una asignación de
exposición para cribar mecanismos. No calcula potencia estadística ni demuestra
que una duración corta represente un día completo.

## Contrato

Las opciones son `phase` (`SCREENING`, `PILOT`, `CONFIRMATION`),
`priorityEquipmentIds`, `rounds` y `resolution`. Cuando se proporcionan equipos
prioritarios, sólo sus mecanismos de falla intervienen en la duración. Sin esa
selección, se consideran modos con indisponibilidad modelada de al menos 2% o
exposición de falla observada de al menos 1%, evitando que una falla muy rara e
inmaterial alargue todas las búsquedas.

Para cada categoría de falla habilitada se prefiere el número medio de eventos
de la base dividido entre su duración calendario. Esto considera indirectamente
que la máquina también puede estar bloqueada o esperando producto. En ausencia
de eventos registrados se utiliza `MTBF + MTTR` como aproximación de renovación;
se declara como aproximación porque el MTBF del motor se consume en tiempo
productivo, no en todo el calendario.

La ventana solicita el mayor de:

- El piso temporal de la resolución.
- Tres veces el MTTR de cada mecanismo prioritario.
- La exposición equivalente a 1/2/3 ciclos calendario por réplica para
  FAST/BALANCED/PRECISE en cribado, o 2/3/4 ciclos en piloto.

Se redondea a cinco minutos. El cribado queda limitado a 2/4/8 horas según
resolución y el piloto a 4/8/12 horas. Ambos quedan limitados por la duración
original. Los cambios programados conservan siempre el horizonte completo.
El resultado registra el mecanismo, la base de su frecuencia, episodios
esperados aproximados y `exposureLimited` si el presupuesto no satisface la
exposición solicitada.

Los límites son asignaciones operativas explícitas, no garantías de que los
episodios se produzcan. Al haber bloqueo, interacciones y variación entre
semillas, los episodios realmente observados pueden diferir de la aproximación.

## Búsquedas y confirmación

`combinedScenarioSearchPlan` recibe opcionalmente un cuarto argumento con
`priorityEquipmentIds`, `results` y `requiredDesignPoints`. `scenarioSearchRun`
admite el mismo contexto en el séptimo argumento y `planScenarioFinalistRanking`
lo transmite desde sus opciones.

Al aumentar la ventana se reduce proporcionalmente la asignación de candidatos,
con un piso de 16 por defecto para un diseño pequeño. El piso nunca supera el
tope original de candidatos de la resolución. Los topes de tiempo de exploración
se conservan; si los puntos requeridos exceden el presupuesto se registra
`experimentalBudgetLimited`. El llamador debe reservar primero el diseño
principal antes de gastar candidatos en refinamientos y registrar un diseño
incompleto si el tiempo no permite terminarlo.

`confirmationRun` y `searchRun('validation')` son comprobaciones intermedias con
semillas independientes. No aprueban por sí solas una mejora sobre todo el
horizonte. `finalConfirmationRun` y `searchRun('original')` conservan la duración
de la fuente; `fullHorizonRequiredForApproval` hace explícita la obligación de
completar la verificación original antes de aprobar un escenario.

La inicialización conserva el arranque y el inventario de la fuente. Esta
política no elimina transitorios ni añade un calentamiento automático; un
estudio estacionario requeriría un contrato de medición diferente.

## Réplicas y precisión

El número de réplicas independientes se fija con la variación de las diferencias
emparejadas del piloto, antes de observar la confirmación. Los mínimos
FAST/BALANCED/PRECISE son 3/4/6 y sus máximos 6/9/12. Los límites de metodología
pueden reducir esas asignaciones, sin exceder el presupuesto automático.

La precisión solicitada y la obtenida permanecen separadas. Si la precisión
necesitaría más réplicas, se registra `PRECISION_TARGET_EXCEEDS_CAP`; nunca se
ejecutan miles de réplicas automáticamente. Un piloto con varianza observada
cero conserva la salvaguarda de confirmación descriptiva con nuevas semillas.

La firma `SCENARIO_SEARCH_MECHANISM_EXPOSURE_V7` invalida los resultados de
búsqueda calculados bajo las ventanas automáticas anteriores.

## Confirmación final con semillas nuevas

`scenarioFullHorizonConfirmationPlan(simulation, pilotPlan, options)` conserva
la duración, el calendario y la resolución física originales, junto con la
referencia fija de producción ideal de la fuente. Asigna un bloque nuevo de
semillas, por defecto con desplazamiento 2 000 003, excluyendo las semillas
originales, las registradas por el piloto y los bloques de las fases anteriores.
El número de réplicas procede del piloto o de una asignación explícita, con
máximo de doce.

El plan `FULL_HORIZON_NEW_SEEDS_V1` no devuelve la base guardada como comparación.
La base y los finalistas deben volver a medirse bajo el mismo plan nuevo; esa
base recién medida sí puede reutilizarse entre finalistas. El plan estadístico
adjunto actualiza horizonte y unidad y declara que la precisión calculada en
una ventana diferente no se transfiere como garantía. Así la confirmación final
puede reemplazar, en vez de duplicar, la reproducción de la secuencia original.

## Caso LG

Con 24 horas de base y Unscrambler/Case Packer/Filler prioritarios, la frecuencia
calendario observada del Unscrambler exige aproximadamente 75 minutos de cribado
FAST y 145 minutos de piloto, frente a sus 17.26 minutos de MTTR. El plan queda
en 16 candidatos y conserva la verificación original de 24 horas. Estos números
son una asignación inicial para este caso, no una afirmación de precisión.
