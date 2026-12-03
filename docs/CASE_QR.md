# Configuración del caso por QR

Ctrl+Shift y después Q, R abre el diálogo QR. La selección inicial es **Solo configuración · simulación activa**. Este paquete conserva los equipos completos de la simulación activa, sus parámetros numéricos, el catálogo de productos y formatos, las unidades y los ajustes del motor. Usa la estructura normal de caso con una sola simulación; no incluye resultados, observaciones, historial CAPEX ni copias de otras simulaciones. Los valores numéricos no se redondean ni se omiten sensores para reducir tamaño.

**Configuración · todas las simulaciones** mantiene la exportación de configuración anterior. Las categorías de resultados, observaciones, CAPEX y Todo siguen disponibles por separado.

La cantidad de QR depende de los bytes después de comprimir. Un caso pequeño puede caber en uno; el demo de 19 equipos, con una sola simulación, ocupa aproximadamente 4 KB comprimidos y necesita 4 códigos con los límites actuales. Cada exportación admite hasta 5 QR. Cuando excede ese límite, la descarga JSON sigue disponible y no se genera un paquete truncado.

**Copiar texto QR (todas las partes)** copia las partes en orden, una por línea. También muestra el texto completo seleccionado para copiar manualmente cuando el navegador no permita usar el portapapeles. Cambiar de categoría limpia ese texto para no mezclar exportaciones.

**Descargar JSON** para las categorías de configuración entrega directamente el caso, sin la envoltura de transporte QR. La recuperación desde QR también entrega el caso directamente cuando el contenido es una configuración. Acepta JSON formateado, partes `LLQR1:` o las mismas partes sin ese prefijo. Las partes comprimidas se reúnen antes de descomprimir y se verifican con SHA-256; una parte aislada de un conjunto incompleto produce un error de partes faltantes.

El importador estándar de configuración acepta el JSON de caso de una sola simulación generado por esta opción, además del formato `st-line-configuration-v1` y su envoltura QR. Se aplican equipos y parámetros a la simulación abierta; se conservan su identidad y las restricciones de unidades y ajustes compartidos del caso. Los casos con varias simulaciones requieren exportar sólo la activa. El código heredado `INDEFINITE` se interpreta como el límite de tiempo `FIXED`, conservando duración y semilla. Una configuración completa no hereda calendarios ni objetivos de tiempo efectivo del caso receptor.

No se crea ni se reemplaza un caso abierto al leer un QR. La importación del archivo recuperado sigue el flujo normal de LineLab.

## Verificación

`node --test test/CaseQr.test.js test/LargeCaseTransport.test.js`: 12 pruebas pasan. Incluyen lectura de imágenes con un decodificador QR independiente, múltiples partes, conservación de entradas y métricas numéricas, normalización de la configuración por `CaseService`, descargas y portapapeles con alternativa manual.

La comprobación adicional `test/ProductsUi.test.js` presenta 13 fallos y 1 prueba correcta también en `main` (`133f778`), antes de esta modificación. Esa suite no carga `CaseQr.html` y sus dependencias no cambiaron en este trabajo.
