# DOE guiado por mecanismos del observador

Esta versión organiza las primeras pruebas de optimización a partir de las
pérdidas y relaciones que observa el motor continuo. El orden es:

1. Conservar una base comparable y sus réplicas.
2. Ordenar las pérdidas exclusivas de referencia mediante Pareto.
3. Relacionar cada hipótesis con un mecanismo y variables que puedan afectarlo.
4. Seleccionar un alcance experimental con cobertura y presupuesto explícitos.
5. Ejecutar un diseño factible, analizar efectos e interacciones y confirmar los
   finalistas en el horizonte original.
6. Volver a observar las restricciones del escenario confirmado.

La selección corresponde a hipótesis dentro del modelo. No demuestra la causa
mecánica de una falla ni la factibilidad de un reemplazo en planta. Por ejemplo,
un MTBF bajo no identifica por sí solo lubricación, desgaste u operación como
causa física.

## Respuesta comparable y réplicas

`ScenarioObjective.js` define `BASELINE_FIXED_IDEAL_OUTPUT_V1`. La respuesta
primaria es **producción buena por minuto**, en una unidad y mezcla de formatos
comparables. La eficiencia comparable se calcula con el ideal de la fuente sin
modificar, para el horizonte exacto de cada ensayo:

`eficiencia comparable = producto bueno del ensayo / ideal de la base`

El campo `oee` de los resultados de búsqueda conserva esa base por compatibilidad
con los consumidores existentes. `designOee` retiene el OEE calculado por el
diseño del candidato. La eficiencia comparable puede superar 100% cuando se
amplía capacidad; no se recorta para ocultar producción superior al ideal inicial.

Esto impide interpretar como regresión una mejora de producción que también
aumentó la velocidad nominal del Filler y, por tanto, el denominador de su OEE
de diseño. Los cambios de formato, unidades o duración deben poder comprobarse;
si la normalización no es comparable, no se autoriza una conclusión de mejora.

Las medias se extraen de las réplicas independientes de `batch.rows`, no del
replay representativo. En LG, la media de siete rondas guardadas es aproximadamente
52.9643%; el 50.6780% de su resumen representativo no sustituye esa media en los
contrastes de búsqueda.

Las cachés conservan resultados crudos. La referencia de comparación se aplica
a una copia al leerlos y no modifica las entradas físicas ni los resultados
almacenados. El descriptor `scenarioObjectiveReference` se excluye de la firma
física: cambiar únicamente ese descriptor no debe volver a simular el mismo
modelo ni reutilizar una normalización anterior.

## Qué mide Pareto y qué complementa el indicador dinámico

`prioritizeScenarioLosses` usa cobertura inicial **80%**. El porcentaje decide
qué experimentar primero; no elimina definitivamente la cola de causas ni
obliga al escenario ganador a conservar una acción por relación.

La contabilidad mantiene los paros exclusivos del equipo de referencia. Cada
instante se contabiliza una sola vez. Los tiempos locales de equipos, patrones
y recuperación pueden solaparse y no se suman como pérdida de línea. Este
Pareto no explica por sí solo pérdidas parciales de velocidad, rampas, descartes
ni paradas administrativas/programadas propias de referencia.

`eventChains.dynamicBottlenecks`, descrito en
[ONLINE_ACTIVE_PERIOD_OBSERVER.md](ONLINE_ACTIVE_PERIOD_OBSERVER.md), añade el
indicador auxiliar `ONLINE_ACTIVE_PERIODS_V1`. Compara los períodos activos
continuos transcurridos y conserva empates, exclusiones y cobertura incompleta.
Procesamiento y reparación son estados activos en este diagnóstico; no significa
que ambos sean tiempo productivo. Es una aproximación en línea, no el algoritmo
retrospectivo completo de Roser/Nakano/Tanaka ni una distribución demostrada de
probabilidades de cuello de botella.

El indicador no cambia la referencia nominal ni añade minutos a Pareto. Debe
contrastarse con las conexiones físicas y con los experimentos. Los resultados
antiguos sin él conservan su diagnóstico causal disponible; se necesita repetir
la base sólo para obtener la nueva evidencia dinámica.

## Contrato relación–mecanismo–factor

`buildMechanismExperimentPlan` en `ScenarioOptimization.js` publica
`MECHANISM_GUIDED_DOE_V1`, con `paretoPolicy`, `mechanisms`, `relationCoverage`,
`unresolved` y recomendaciones trazables. El contrato de cada hipótesis es:

`relación R# → evento causa → mecanismo → equipo/variable → evidencia → papel → validación física pendiente`

Los identificadores de relación y evento coinciden con las tablas de
Observaciones cuando sus acumulados están disponibles. La prioridad de una
variable no es una estimación de aporte de OEE.

| Papel | Significado |
| --- | --- |
| `ORIGIN` | Parámetro relacionado con el desencadenante observado, por ejemplo confiabilidad de la máquina que falló. |
| `DIRECT_CONTROL` | Control que corresponde a una restricción instrumentada, por ejemplo prime frente a un episodio F13. |
| `PROPAGATION_MITIGATION` | Variable que podría reducir la propagación a través de un mecanismo registrado, como acumulación con reserva agotada. |
| `DISCRIMINATION` | Hipótesis que debe distinguirse de causas competidoras o de una asociación todavía insuficiente. |
| `LOCAL_DIAGNOSTIC` | Evidencia local que admite una prueba secundaria sin atribuirle pérdida exclusiva de referencia. |

Una variable de un conveyor no recibe automáticamente toda la pérdida de una
cadena por aparecer ese conveyor en su recorrido. Se comprueban mecanismos
específicos: reserva, detección de paro, liberación, permiso de prime o suministro
al reiniciar. Una espera o bloqueo conectado más una hipótesis local puede
justificar una prueba de discriminación; no equivale a un mecanismo causal ya
identificado ni recibe el crédito completo de la relación.

Los grupos concurrentes y sin resolver mantienen su exposición una sola vez.
Las variables plausibles pueden entrar como pruebas de discriminación, pero
esa exposición no se asigna completa a cada origen. `discriminationPriority`
permanece separada de `lossPriority`.

Los mecanismos con cero impacto observado en la referencia pueden seguir siendo
elegibles como pruebas secundarias, porque la referencia fija no representa toda
la producción final ni todas las restricciones posteriores. Su duración local
no desplaza por sí sola una causa primaria con pérdida conocida. La capacidad
sin atribución temporal también conserva su carácter de hipótesis diagnóstica.

`factorPaths` y `factors` describen variables candidatas, no niveles aprobados.
`admissibility` exige validar los valores, límites y paquetes con el motor físico
antes de ejecutar cada configuración.

## Selección global con cobertura explícita

`MechanismSelection.js` selecciona grupos físicos completos. No hay una cuota
de tres acciones para Zero, Medio y High. Las categorías CAPEX siguen definiendo
el tipo de intervención admisible; el alcance se limita por un presupuesto
global de factores, combinaciones y tiempo.

Se reserva primero un factor admisible para cada relación primaria conocida
que pueda cubrirse. Después se consideran actuadores complementarios de la
misma relación para estudiar interacciones, y luego hipótesis de discriminación
y evidencia secundaria. Las propuestas físicamente duplicadas se consolidan.

La cobertura distingue relaciones con un factor seleccionado, sin factor
admisible, con sólo hipótesis de discriminación o diferidas por presupuesto.
Una relación se considera cubierta para experimentar sólo mediante un vínculo
conocido, no porque una variable tenga `needsDiscrimination=true`. Cubrir una
relación no prueba que sus minutos puedan recuperarse.

En LG, Unscrambler, Case Packer, Filler y prime LAB-FIL vuelven a tener factores
vinculados. Esas cuatro causas conocidas representan aproximadamente 74.99% de
la pérdida exclusiva observada. La concurrencia que lleva el acumulado por
encima de 80% permanece como categoría por resolver; no se transforma en una
mejora atribuida a esas cuatro causas. Palletizer no se elimina por tener cero
pérdida actual de referencia, pero tampoco sustituye al Filler en la primera
reserva de cobertura.

## Diseño de paquetes e identificación de efectos

`MechanismDOE.js` construye `MECHANISM_PACKAGE_DOE_V1`. Cada grupo es un factor
binario: paquete ausente o presente. Un reemplazo con velocidad, MTBF y MTTR
permanece indivisible. Sus tres parámetros no adquieren efectos independientes
por aparecer en tres filas de la interfaz.

Se enumeran combinaciones físicamente compatibles y se aplica la validación de
configuración. Con pocos factores y todas las combinaciones factibles, se usa el
factorial completo cuando cabe en presupuesto. En los demás casos se construye
un diseño D-óptimo aproximado, condicionado a efectos principales e interacciones
seleccionadas. No se promete optimalidad global.

La base y los paquetes individuales factibles se protegen como ensayos
diagnósticos. Se reservan también pares factibles de los primeros mecanismos
primarios cuando el término correspondiente es estimable. Los intercambios del
selector no deben retirar esos puntos obligatorios. El modelo completa rango
con los demás puntos y, cuando hay presupuesto, conserva grados de libertad
residuales para revisar descriptivamente su adecuación.

Si el presupuesto no permite incluir los puntos o términos necesarios, se
registra el límite; no se oculta retirando efectos principales ni declarando
independientes términos confundidos por la región factible. El diseño informa
factores, rango, número de parámetros, puntos, interacciones incluidas/diferidas,
combinaciones inviables y cobertura diagnóstica.

El presupuesto de ejecución también puede terminar antes de completar los puntos
del diseño. En ese caso, los resultados disponibles son exploratorios y el
análisis debe indicar diseño incompleto; no se declara una prueba factorial
completa a partir de las filas que hayan terminado.

## Estadística con semillas comunes

`analyzeMechanismDesign` ajusta OLS por separado dentro de cada semilla del
diseño. La inferencia utiliza la variación de los contrastes del modelo entre
semillas independientes. Esto conserva la dependencia de las configuraciones
que comparten números aleatorios; los ticks y los incidentes de una corrida no
son nuevas réplicas experimentales.

Se reportan efectos ajustados, interacciones, errores, intervalos marginales y
ajuste de multiplicidad Holm. Los intervalos marginales no son intervalos
simultáneos. El residuo del modelo sirve de revisión descriptiva; no se presenta
un F de ANOVA con error agrupado ni una prueba de falta de ajuste cuya covarianza
no se haya justificado.

Un efecto es condicional al modelo y a la región ensayada, no un reparto único
del aporte de cada acción. La varianza observada cero permite descripción, pero
no aporta certeza estadística. Las configuraciones con semillas incompletas,
duplicadas, métricas no finitas o puntos ausentes no obtienen inferencia válida.

El análisis factorial anterior conserva contrastes por semilla y etiqueta sus
F agrupados como exploratorios. El nuevo diseño mixto no sustituye esas
salvaguardas por un ANOVA que trate todas las mediciones como independientes.

## Duración, réplicas y confirmación

La política de exposición se documenta en
[MECHANISM_EXPERIMENT_EXPOSURE.md](MECHANISM_EXPERIMENT_EXPOSURE.md). Usa frecuencia
calendario observada cuando está disponible y una aproximación declarada basada
en MTBF/MTTR cuando no lo está. La duración busca exponer los mecanismos
prioritarios, sin garantizar potencia estadística ni un número real de fallas.

En el caso LG de 24 horas, con Unscrambler, Case Packer y Filler prioritarios,
la asignación FAST inicial es aproximadamente:

| Fase | Horizonte por réplica |
| --- | ---: |
| Cribado | 75 min |
| Piloto / comprobación intermedia | 145 min |
| Confirmación final | 1,440 min |

La mayor ventana reduce la asignación de candidatos para mantener el presupuesto
global. No se ejecutan miles de réplicas por una fórmula de precisión: la
asignación final queda acotada y registra si la precisión solicitada excede el
límite. La fuente conserva su arranque e inventario; no se agrega un
calentamiento estacionario automático.

La confirmación final `FULL_HORIZON_NEW_SEEDS_V1` conserva duración, calendario,
resolución física y referencia ideal de la base originales. Excluye las semillas
de la fuente y de las fases anteriores. **La base y cada finalista se vuelven a
medir con el mismo bloque nuevo**. La base completa recién medida puede
reutilizarse entre finalistas; el resultado guardado anterior no se sustituye
por esa nueva base ni se usa como si compartiera las semillas.

Una mejora corta no se aprueba antes de esta confirmación. Debe superar la regla
de comparación y el criterio de desbordamiento existentes. Una precisión obtenida
en el piloto no se transfiere como garantía al horizonte completo. Si no hay
evidencia suficiente, el resultado sigue sin confirmar o inconcluso; eso no
demuestra ausencia de oportunidades.

RSM se conserva para regiones de variables continuas compatibles y con presupuesto
restante. No interpola entre reemplazos ni paquetes binarios y no sustituye la
simulación de los valores propuestos. Puede quedar explícitamente omitida cuando
no exista una región continua admisible o no quede presupuesto.

## Versiones y primera prueba en la interfaz

- Firma de configuración automática: `SCENARIO_SEARCH_MECHANISM_EXPOSURE_V7`.
- Política de ejecución: `MECHANISM_GUIDED_CAPEX_DOE_V5`.
- Contrato de mecanismos: `MECHANISM_GUIDED_DOE_V1`.
- Contrato de diseño: `MECHANISM_PACKAGE_DOE_V1`.

Los resultados de búsqueda anteriores no equivalen a una ejecución de estas
políticas. Se recomienda reiniciar la búsqueda para producir la nueva cobertura,
matriz experimental y confirmación.

Para una primera prueba de usuario:

1. Actualizar los archivos de Apps Script de esta versión y abrir de nuevo la
   aplicación para cargar motor e interfaz compatibles.
2. Abrir LG y, para obtener el nuevo indicador dinámico, repetir la simulación
   base. Si se conserva una base anterior válida, el Pareto causal disponible
   puede seguir consultándose; el aviso del indicador dinámico explica su falta
   de cobertura.
3. Iniciar la búsqueda combinada. Las independientes usan la misma lógica de
   mecanismos dentro de su ámbito CAPEX, con controles Zero vinculados donde
   corresponda.
4. Abrir **Ctrl+Shift+D**. Revisar relación R#, evento causa, mecanismo, papel,
   variables candidatas, factores efectivamente seleccionados, cobertura y
   motivos de aplazamiento.
5. Revisar puntos del diseño, rango, parámetros, interacciones incluidas/diferidas,
   ventana y réplicas de cada fase. Un punto pendiente no cuenta como ejecutado.
6. Confirmar que un resultado aprobado contiene la comparación nueva de base y
   candidato a las 24 horas originales de LG y su criterio de desbordamiento.
   Un ensayo de 75 o 145 minutos, por sí solo, no basta para aprobar el caso.

Las dos tablas principales de Observaciones siguen siendo eventos separados y
relaciones. El indicador dinámico y la información adicional se encuentran en
**Detalle técnico y Pareto**; la matriz de selección y diseño se presenta en el
desglose del proceso. No se añaden descripciones antes de las barras de progreso.
