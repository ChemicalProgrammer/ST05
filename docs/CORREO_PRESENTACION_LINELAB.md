**Asunto:** LineLab · Qué pueden probar en el modo Basic

Hola, equipo:

Como ya conocen parte de LineLab, les comparto qué pueden probar en **Basic**. La idea fue que evaluar una línea y probar mejoras fuera más intuitivo y amigable.

- **Todo en una sola vista (one page).** En la misma página cargan los equipos y transportadores desde Google Sheets, revisan la V-Graph, corren la simulación y comparan escenarios.
- **Velocidades y resultados.** La V-Graph les permite comparar las velocidades de las máquinas. Al simular, pueden ver la eficiencia de la línea, cuántas botellas produce por minuto y cuántas produce en total.
- **Escenarios de mejora.** El observador identifica dónde conviene probar cambios. Pueden evaluar ajustes de sensores (Zero CAPEX), ampliar un transportador (Medium CAPEX) o reemplazar una máquina (High CAPEX). Si hay una mejora, verán qué cambiar y cuánto aporta frente a la simulación base.
- **Análisis con Gemini.** Basic no tiene un agente integrado. Para analizar los resultados, desarrollamos una Gema de Gemini. Pueden cargar el caso exportado, las observaciones o el reporte estadístico y preguntarle, por ejemplo, qué equipo limita la producción o qué cambios propone cada escenario.

Para profundizar, **Standard** permite trabajar con varios productos y formatos y elegir qué variables probar. **Advance** agrega parámetros de equipo y la comparación con datos reales de planta. Es el único modo que incluye la función de agente integrado, actualmente deshabilitada.

La **simulación 2D** ayuda a interpretar los resultados. Por ejemplo, si una máquina pasa tiempo esperando producto, pueden observar qué sucede en el transportador que la alimenta y cuándo se activa el sensor que permite su arranque.

Saludos,  
Josué
