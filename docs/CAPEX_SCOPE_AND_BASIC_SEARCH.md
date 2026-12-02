# Alcance CAPEX y búsqueda automática de Basic

## Política actual — 2 de diciembre de 2026

`MATCHED_CAPEX_V16` / `PARETO_CAPEX_RSM_V4` sustituye el aislamiento estricto de V12–V14. Las secciones históricas posteriores describen la evolución anterior; prevalece esta sección.

| Búsqueda | Variables admitidas |
|---|---|
| Zero | Posiciones Prime/Back-up, retardos de bloqueo/liberación y velocidad de conveyors existentes. No cambia confiabilidad, máquinas, rampas ni longitud. |
| Medio | Ampliaciones y su geometría, junto con los controles Zero de esos conveyors. Se conservan brazos solo Zero para comprobar si la inversión aporta algo adicional. |
| Alto | Paquetes completos de sustitución de máquinas y controles Zero de conveyors adyacentes. Las especificaciones hipotéticas siguen siendo `analysisOnly`; no se interpolan especificaciones de proveedor. |
| Combinada | Subconjuntos de todos los niveles; conserva intactas las configuraciones independientes y prueba añadir, sustituir y retirar acciones. Una solución solo Zero puede ganar. |

Cada cambio conserva `originTier`. `scenarioCategoryAllows` clasifica la intervención; `scenarioScopeAllows` valida los controles de apoyo admitidos por una búsqueda. La validación de paquetes completos, límites físicos y valores de partida también se ejecuta en el servidor.

1. **Pareto de referencia:** usa falla, microparo, falta de alimentación y bloqueo del equipo de referencia. No añade los subestados Prime/Back-up ni los tiempos propagados de otros equipos. El 85 % ordena los primeros experimentos; conserva las causas restantes. Los agregados actuales no demuestran cadenas causales con coincidencia temporal; el reporte lo declara explícitamente.
2. **Cribado y DOE:** factoriales completos pequeños con semillas compartidas. Medio prueba longitud × controles, incluso controles que no mostraron pérdida aislada antes de ampliar. Alto prueba sustitución × controles vecinos y después afina los controles con la intervención fija. Las alternativas inviables quedan registradas.
3. **Curvatura y RSM selectiva:** contrasta el punto central con la media factorial mediante diferencias por semilla. Solo ante curvatura material observada añade puntos axiales, ajusta un modelo cuadrático local y simula su propuesta dentro de los límites estudiados. Una predicción nunca se publica como OEE medido. No ajustar RSM a paquetes binarios ni a especificaciones de sustitución.
4. **Sensibilidad:** perturba controles continuos un 5 % de su intervalo ensayado. Es exploración local, no tolerancia medida de instalación. Registra OEE nominal y peor respuesta del entorno; en empates prácticos de 0.01 pp prefiere mayor estabilidad, después menor intervención. Los ensayos respetan el presupuesto de candidatos y admiten cancelación.
5. **Confirmación:** independientes conservan ranking, réplica independiente PRECISE y verificación de la corrida original. La combinada fija el número de réplicas con pilotos separados; compara un máximo de cuatro finalistas con semillas nuevas compartidas, una ventana representativa y PRECISE. Solo los finalistas confirmados pasan a la duración y configuración originales. Ajusta la confianza por Bonferroni entre finalistas y comprueba además la corrida original. Ningún nivel admite mayor desbordamiento como mejora confirmada. Variación entre semillas y sensibilidad local se registran por separado.
6. **Nueva observación:** se vuelve a ordenar la pérdida en el equipo de referencia de la configuración final y se guardan las recomendaciones restantes; una segunda campaña completa requiere reiniciar la búsqueda.

Los finalistas independientes se vuelven a medir: sus porcentajes históricos no se comparan con corridas de otra fidelidad o semilla. Si una intervención cara no demuestra ventaja clara, la combinada prefiere el subconjunto de menor CAPEX. Los resultados anteriores no se reutilizan como confirmación V16. Los estudios nuevos incluyen Pareto, curvatura, superficie, sensibilidad y observación final dentro de la evidencia exportable, sin añadir controles a las tarjetas.


## Presupuesto y duración por resolución

La misma resolución controla la exploración independiente y combinada. Los límites son de candidatos, no de filas del desglose.

| Resolución | Máximo de candidatos exploratorios | Ventana inicial | Presupuesto temporal exploratorio |
|---|---:|---:|---:|
| Fast | 24 | 5 minutos | 2 minutos de cómputo |
| Balanced | 48 | 15 minutos | 5 minutos de cómputo |
| Precise | 96 | 30 minutos | 10 minutos de cómputo |

Las fallas modeladas pueden ampliar la exposición inicial; nunca se supera la duración fuente. Los eventos programados conservan el calendario completo. El presupuesto temporal de la combinada se comprueba entre lotes: permite terminar el lote actual y continúa con la confirmación del mejor conjunto encontrado. No es una promesa de tiempo total, pues confirmación y verificación se presupuestan aparte y siguen siendo cancelables.

La combinada reserva candidatos para refinamiento, prueba primero las referencias independientes y un factorial pequeño, elimina configuraciones equivalentes aunque cambie el orden o agrupación de sus campos y reutiliza mediciones de una misma configuración de ejecución. Las referencias no convierten a todos sus vecinos en finalistas obligatorios. Se retienen hasta tres referencias independientes más el mejor candidato adicional; el máximo es cuatro.

Los pilotos usan la resolución seleccionada y una ventana representativa de hasta una hora en el caso habitual. La confirmación usa PRECISE con semillas nuevas y el mismo horizonte del piloto; fallas raras materiales o eventos programados amplían esa ventana. La duración fuente completa solo se ejecuta para finalistas que pasan la confirmación y el criterio de desbordamiento. Se eliminan las corridas originales adicionales por cada prefijo de acciones: el OEE total es medido y los aportes individuales no medidos aparecen sin valor, sin presentar efectos como aditivos.

El progreso tiene intervalos fijos por etapa: exploración 0–55 %, pilotos 55–65 %, confirmación 65–85 % y verificación original 85–99 %. Se actualiza con el lote, las réplicas completadas y el avance interno. El desglose actualiza la fila del lote activo; no agrega una fila por cada actualización de progreso.

## Historial de políticas anteriores


Política vigente: `MATCHED_CAPEX_V12`. Aplica a Basic (`MINIMAL` internamente), Standard (`BASIC`) y Advance.

## Categorías independientes

| Categoría | Intervenciones evaluadas | Límites |
|---|---|---|
| Zero | Posiciones y tiempos de sensores existentes, velocidades de conveyors y reducción de downtime mediante operación/mantenimiento. | Sin nueva capacidad de acumulación ni sustitución de máquinas. Las sensibilidades de MTBF/MTTR siguen siendo hipótesis `analysisOnly` hasta disponer de evidencia de intervención. |
| Medium | Capacidad de acumulación antes y/o después de máquinas críticas; uno, dos o hasta tres sitios cuando tienen una hipótesis física útil. | Se representa mediante la geometría del conveyor existente y los ajustes geométricos acoplados necesarios. No incorpora optimizaciones operativas de Zero ni fiabilidad o reemplazos de High. |
| High | Reemplazo completo de máquinas, con los parámetros de capacidad y/o confiabilidad de cada sustitución tratados como un paquete. | Los objetivos documentados conservan su fuente. Los niveles automáticos conservan `analysisOnly`; no son capacidades garantizadas por un proveedor ni demuestran que deba comprarse una máquina. |

Cada categoría parte de la misma simulación original. No existe una opción para incluir otras categorías ni una búsqueda conjunta de todas ellas. Por ejemplo, un resultado High no contiene el buffer ganador de Medium ni los sensores ganadores de Zero.

La ubicación de un buffer parte del diagnóstico de capacidad y pérdidas compatibles con la base. Un sitio representa capacidad adicional en un conveyor del modelo lineal existente; no crea una rama paralela, inventa una ubicación de planta ni certifica espacio libre. La factibilidad física sigue pendiente de revisión.

Los cambios de un mismo buffer comparten `packageId: ACCUMULATION:<equipmentId>`. Los cambios de una sustitución automática comparten `packageId` y `targetId: REPLACEMENT:<equipmentId>:AUTO`. `packagePaths` declara los campos inseparables de cada paquete. Las combinaciones deben preservar esos paquetes: no se presenta el incremento aislado de un MTBF como una sustitución completa.

## Basic decide el experimento

En Basic, iniciar la búsqueda basta para que el algoritmo:

1. Compruebe que la base numérica terminó y corresponde a los datos actuales.
2. Utilice el diagnóstico para priorizar variables y máquinas dentro de cada categoría.
3. Forme una selección acotada de objetivos, respetando los paquetes físicos de buffers y reemplazos.
4. Elija automáticamente factores y niveles; el DOE tiene hasta tres factores y ocho combinaciones. Cuando no hay factores numéricos elegibles, conserva la comparación de paquetes pertinente.
5. Reutilice comparaciones completas únicamente cuando coinciden exactamente entradas, horizonte, semillas y motor.
6. Compare los finalistas físicamente y confirme el seleccionado en el horizonte de validación registrado, con semillas independientes.
7. Presente el resultado de cada categoría con su estado de confirmación y revisión de ingeniería.

Las preferencias manuales ocultas de DOE, profundidad o selección de variables de otros modos no deciden el estudio Basic. Standard y Advance conservan sus controles de selección y DOE dentro del alcance independiente de la categoría.

Basic utilizaba el perfil automático FAST progresivo V2 con un límite duro de 24 candidatos de exploración. La exploración se limita a 5–15 minutos virtuales por réplica según el MTBF. Las combinaciones DOE se reutilizan en ANOVA; una comparación negativa sin señales de efectos tardíos puede terminar la categoría sin una simulación de horizonte completo. Se conservan hasta dos candidatos para una selección intermedia, y solo uno pasa a la comparación de horizonte completo (tres réplicas). El plan de confirmación independiente se limita a 3–6 réplicas de cada alternativa, con la misma duración y criterios de aceptación. La búsqueda automática tiene cinco minutos de tiempo real por categoría, incluyendo confirmación; la cancelación de los workers es cooperativa y el límite no es una garantía exacta de latencia. Si se agota, se conserva evidencia preliminar, sin habilitar la creación como escenario confirmado. Los candidatos omitidos podrían aportar mejoras fuera de la exploración; Standard/Advance conservan sus configuraciones y el alcance independiente. La selección principal admite tres paquetes (hasta ocho puntos DOE); la exploración opcional de downtime limita su diagnóstico a tres máquinas, un objetivo y cuatro niveles conjuntos, con hasta nueve lotes. Omite el diagnóstico adicional sin fallas al horizonte completo. La confirmación final conserva su horizonte completo, semillas nuevas y criterios estadísticos; Basic limita el tamaño de muestra y registra si el tope impide alcanzar la precisión solicitada.

La reducción de trabajo procede de acotar variables, combinar paquetes relevantes y evitar búsquedas de categorías mezcladas o evaluaciones duplicadas. No se obtiene acortando arbitrariamente la confirmación, cambiando el resultado de la base o afirmando que la combinación encontrada es el óptimo global. Un caso largo con fallas poco frecuentes todavía puede requerir trabajo considerable.

## Confirmación y reutilización

La confirmación compara base y candidato con el mismo horizonte, motor físico preciso y bloque de semillas independientes de la exploración. Standard/Advance conservan su horizonte original. El tamaño de muestra se fija desde un piloto antes de observar el resultado de confirmación. La política de precisión, ganancia práctica y protección frente a regresión media de OEE se conserva.

La política V12 invalida como evidencia vigente los resultados guardados con la clasificación anterior. El historial puede conservarse, pero una selección o marca de inclusión antigua no autoriza a mezclar categorías ni a reutilizar una confirmación anterior bajo una etiqueta nueva.

La categoría conocida se conserva también en las simulaciones exploratorias: downtime en Zero y reemplazo completo en High. `analysisOnly` y el estado de factibilidad permanecen explícitos; clasificar la intervención no certifica sus metas.

El servidor vuelve a validar cada cambio contra la categoría de la propuesta. Rechaza `originTier` de otra categoría, la eliminación de la marca exploratoria y los paquetes incompatibles. Para reconstruir un estudio confirmado exige la misma fuente, `searchScope`, política V12, configuración técnica (incluido el perfil automático para `uiMode: minimal`) y cambios exactos, incluida su identidad de paquete.

## Mantenimiento

Las reglas compartidas viven en `src/analysis/ScenarioPlanner.js`, la búsqueda en `src/analysis/ScenarioSearch.js` y `apps-script/ScenarioExplorer.html`, y la frontera de creación en `apps-script/ScenarioService.gs`. La guía y los criterios de Gemini siguen la misma clasificación; los prompts personalizados no reemplazan la validación del servidor.

Después de modificar módulos compartidos, ejecutar `npm run build:apps-script` para regenerar **ambos** artefactos: `apps-script/SimulationEngine.html` y `apps-script/ScenarioEngine.gs`. Desplegar los módulos Apps Script relacionados juntos.

Basic actualiza las métricas de una estimación prometedora durante la exploración, con su horizonte y número de réplicas. La barra general identifica categoría, etapa y tiempo transcurrido. El botón Stop search detiene la categoría activa y no inicia la siguiente; las categorías terminadas se conservan. Solo se habilita la creación con las condiciones de confirmación existentes. Se comparte el diagnóstico inicial de Basic y se usa una copia física ligera de cada modelo de prueba (sin replay ni historial de evaluaciones); Standard/Advance también aprovechan la copia ligera y la caché exacta de bases.

## Basic multifidelidad V3 (histórico)

- El motor normal y Standard/Advance permanecen intactos. Basic usa un modelo de flujo agregado dirigido por eventos (FLUID_SCREEN_V1), con inventario finito, demora de transporte, relojes de fallas y reparación, microparos, sensores por umbral, arranques equivalentes y números aleatorios comunes. No reproduce posiciones, residencia interna, pulsos ópticos ni overflow físico. La elegibilidad de la fuente excluye topologías complejas, eventos programados, modos no AUTO, scrap y conveyors dinámicos; esas fases usan PHYSICAL_FAST_V1 para base y candidatos. La caché conserva la fidelidad en la firma exacta. Las observaciones de DOE y ANOVA son exploratorias, incluso si sus efectos son significativos.
- Exploración DOE: 30 min × 3 (o el horizonte disponible); sensibilidad: 5–15 min × 3. Se conserva un candidato de precaución si el modelo agregado no muestra ganancia; hasta dos pasan a comprobación física FAST de 15 min. Un finalista y su base pasan al piloto físico FAST a un horizonte de comparación de 60 min, con mínimo de 30 min para una fuente corta. Eventos programados conservan el horizonte original; un modo de falla con MTBF >60 min y una indisponibilidad teórica >=2% puede ampliar el horizonte hasta el MTBF redondeado a horas, sin superar el horizonte original. La elección se fija antes de la confirmación. El piloto FAST planifica 3–6 réplicas; la confirmación usa PRECISE y semillas independientes en el mismo horizonte, sin certificar el día completo cuando se evaluó solo una ventana.
- No se mezclan métricas de distintos motores en un contraste. Un candidato sin mejora física no se confirma. Los resultados preliminares, la precisión alcanzada y la duración/fidelidad de cada etapa se registran. Una firma Basic V3 nueva impide reutilizar resultados V2 como confirmaciones actuales. Las categorías y tarjetas no cambian. La concordancia ordinal y las diferencias de throughput deben verificarse con casos de planta antes de confiar en el ranking agregado; el modelo puede omitir alternativas y no demuestra factibilidad de ingeniería.

## Basic multifidelidad V4 (histórico)

- Para Zero con Screening elegible: evaluar hasta 16 paquetes individuales mediante flujo agregado con base y semillas comunes. Seleccionar hasta cuatro factores completos para un factorial de hasta 16 puntos, combinando ganancias medidas y diversidad de mecanismos. La búsqueda tiene hasta 32 candidatos (respetando límites explícitos más bajos) y hasta tres finalistas físicos; el modo de respaldo conserva los límites anteriores. Se exploran hasta dos objetivos de confiabilidad en lugar de uno cuando el motor agregado está disponible. El ranking no concentra todos los finalistas en variantes casi idénticas. Medium/High conservan hasta tres paquetes.
- Los experimentos de flujo agregado tienen hasta 300 s de calentamiento, máximo un tercio de su horizonte de medición. Se conserva el inventario, los relojes de falla y el estado del flujo; solo se excluye su producción de las métricas. El balance incluye inventario inicial. No se modifica la simulación física ni se altera el arranque en la confirmación o la verificación original. El calentamiento queda registrado en la firma y en el DOE.
- La confirmación estadística independiente conserva sus 3–6 réplicas de una hora (o el horizonte adaptado). Si pasa, se ejecuta exclusivamente el candidato seleccionado con la configuración de ejecución, resolución, duración y semillas exactas de la simulación original; la base completa ya guardada se reutiliza previa comprobación de su vigencia. Esta etapa es descriptiva, separada del intervalo de confianza, y no promete una mejora general a partir de una única réplica. Se rechaza una mejora que no supere el throughput original sin regresión de OEE. Para una fuente con objetivo de runtime variable se conserva el resultado corto y se declara que la verificación absoluta a horizonte equivalente requiere otra comparación.
- Mientras se ejecuta esta fase, las tarjetas pueden mostrar una estimación anclada a la base original usando la ganancia de la ventana corta, etiquetada como estimación. Al terminar, muestran únicamente resultados simulados comparables si la verificación pasa; si no, la recomendación queda sin confirmar. El detalle conserva ambos resultados y sus diferencias. Los warnings de ingeniería (incluido overflow) siguen impidiendo interpretar una mejora como factibilidad de planta. El tiempo de verificación original queda fuera del presupuesto de cinco minutos de búsqueda; se puede cancelar. La firma V4 invalida las confirmaciones antiguas como evidencia actual. No se cambia la fórmula del KPI teórico ni el diseño de las tarjetas.

## Basic V5: diagnóstico por mecanismo (vigente)

- Zero inicia con un diagnóstico de los resultados originales: rampas y transiciones por unidad procesada, espera de Prime, activaciones por paso de producto, pulsos de fotocelda, retardo y overflow. Los contadores de zonas de una exportación anterior sin estadísticas por réplica se etiquetan como ronda representativa, no como promedio. Los resultados nuevos conservan los contadores escalares por réplica.
- Antes de la exploración de confiabilidad se calcula una base física FAST de hasta 15 min × 3 semillas y un contrafactual sin las fallas MTBF/MTTR modeladas, cuando existen. Mantiene geometría, arranques, microparos independientes y controles. Registra la ganancia pareada y la persistencia de rampas/Prime/Backup. No establece automáticamente una causa raíz ni autoriza modificar el PLC.
- Hasta 14 hipótesis de Zero sobre Prime, Backup, retardos y velocidad pasan al motor físico (presupuesto de candidatos respetado). Se priorizan indicadores de pulsos largos y arranques repetidos, y se exploran niveles adicionales acotados en los sitios críticos. Los candidatos conservan las restricciones de la geometría instalada y advertencias de overflow. No se altera la lógica física de sensores, las rampas ni la velocidad medida de la simulación original.
- La confiabilidad todavía puede usar el motor agregado. Hasta cuatro paquetes de confiabilidad seleccionados, incluyendo niveles menos agresivos cuando existan, se evalúan contra la misma base física antes de escoger factores. Si existen controles físicos válidos, todo el DOE mixto usa esa misma resolución, duración y semillas; hasta tres paquetes y ocho puntos factoriales, sin cambios fijos inadvertidos. El ranking no mezcla incrementos de motores distintos y protege hipótesis de control aisladas al seleccionar finalistas. Si no hay hipótesis de control, conserva la búsqueda rápida anterior. Medium/High mantienen exploración agregada y comprobación física.
- Confirmación independiente PRECISE y verificación en el horizonte/semillas originales se conservan. El límite cooperativo de cinco minutos sigue aplicándose a la búsqueda y confirmación; la verificación original puede durar más. El detalle de resultados incluye el diagnóstico físico y el historial guarda observaciones y motor de cada etapa. La firma V5 invalida como confirmaciones actuales las búsquedas anteriores, sin invalidar la simulación numérica base. La metodología no certifica factibilidad de mantenimiento, parada real, reserva de overflow o inversión.


## Resultados sin confirmar y seguimiento de etapas

La búsqueda combinada lleva hasta cuatro conjuntos distintos a un piloto común más largo antes de seleccionar los finalistas de confirmación. Así, Fast no descarta todas las alternativas por el OEE de una única ventana corta. Se conservan las referencias independientes y los límites de candidatos y finalistas existentes.

Cada resultado registra `status`, `bestTested`, las mediciones de los pilotos, cada rechazo de confirmación y la verificación original. Si no existe mejora confirmada, la tabla conserva las variables del mejor candidato evaluado con su ventana, base comparable y motivo de rechazo. El OEE de ese candidato se etiqueta como no confirmado; no se copia al OEE original ni se habilita clonar una optimización no confirmada. Una lista vacía se reserva para la ausencia de candidatos viables.

Ctrl+Shift+D muestra las siete etapas acordadas: Pareto, factores, cribado, efectos/curvatura, RSM, robustez/sensibilidad y confirmación/nueva observación. Cada etapa conserva estado, duración y detalle; la activa se destaca y muestra el lote y las réplicas en curso. RSM se marca omitida con motivo cuando no procede. Al cancelar se distinguen las etapas canceladas de las no ejecutadas. La tabla de eventos conserva la etapa de cada registro y puede reabrirse durante la ejecución o después de guardarla. Las barras externas muestran únicamente avance y tiempo, sin descripciones previas.


## Aportes marginales de las acciones confirmadas

Al terminar la verificación original se ejecuta automáticamente una etapa de aportes en el paso 7 de Ctrl+Shift+D. Se retira una acción completa por vez, incluidos los campos acoplados del mismo grupo. El aporte es el OEE del conjunto ganador menos el OEE sin esa acción, en puntos porcentuales. La etapa usa la ventana PRECISE de confirmación y sus tres primeras semillas; el OEE de referencia se reconstruye de esas mismas tres réplicas, sin mezclarlo con el promedio de seis o doce réplicas ni con la corrida original. Si no se puede reutilizar la referencia, se mide con la misma configuración.

Los resultados se etiquetan como aproximados y marginales; pueden ser negativos o solaparse y no se fuerzan a sumar la mejora original. El total mostrado permanece como el OEE medido de la corrida original. Cambiar el subconjunto de checkboxes requiere recalcular; no se estima sumando estos aportes. El análisis agrega hasta una configuración por acción, más una referencia si no está disponible, con tres réplicas por configuración y progreso propio entre 94 y 99 %. No vuelve a ejecutar prefijos de acciones con la duración original.

`methodology.attribution` guarda la configuración, referencia y cada brazo sin una acción; `group.attribution` conserva medias y variación pareada. Si retirar un paquete deja una configuración físicamente inválida, ese aporte queda no disponible con su motivo en el detalle, sin inventar un número. La cancelación conserva el resultado previo y no publica una búsqueda nueva parcial.


El análisis marginal también se ejecuta para el mejor candidato en revisión si ninguno fue aceptado. Sus números son diagnósticos y no levantan un rechazo por desbordamiento u otra causa. `methodology.attribution.target` distingue `CONFIRMED_WINNER` de `REVIEW_CANDIDATE`. El encabezado de aportes solo aparece con observaciones calculadas (`COMPLETE` o `PARTIAL`), y para resultados en revisión no afirma que el total sea el OEE de la corrida original. El motivo de rechazo y las cantidades de desbordamiento de base y candidato permanecen visibles.
