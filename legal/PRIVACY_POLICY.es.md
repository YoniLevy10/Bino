# Política de privacidad — Bino (pagos y servicios de mantenimiento)

> **Nota:** un documento jurídico requiere la aprobación de un abogado. Adáptelo al nombre de la empresa, a los datos de contacto y a la jurisdicción. Los datos de contacto también figuran en `/contact`.

Actualizado: 2026-12-28

## Qué datos se recogen

- **Número de teléfono** — de quienes informan incidencias (residentes), de trabajadores y de administradores, así como un teléfono opcional en la página de pago — a efectos de comunicación, verificación y confirmaciones de pago.
- **Dirección de correo electrónico** — en la página de pago (si se introdujo) para enviar una confirmación de pago; así como los correos operativos de los administradores para el acceso a la cuenta.
- **Nombre** — nombres visibles de residentes, trabajadores y administradores a efectos operativos.
- **Identificador de usuario (User ID)** — identificador interno de cuenta para la autenticación, la asignación a residente/organización y el funcionamiento del sistema.
- **Descripción de la incidencia / contenido del usuario** — texto libre, notas, metadatos de mensajes de WhatsApp necesarios para la operación, y adjuntos (**imágenes / vídeo**) a efectos de documentación y atención del mantenimiento.
- **Ubicación / edificio** — asignación a un proyecto o a una dirección comercial según se introdujeron en el sistema o en los formularios (sin seguimiento GPS continuo en la aplicación).
- **Datos de facturación y pago** — importe, título del cargo, estado del pago e identificadores técnicos del procesador de pagos (sin conservar en nuestros sistemas el número completo de la tarjeta de crédito).
- **Identificadores técnicos** — registros operativos, identificadores de mensajes de WhatsApp para evitar duplicados y por seguridad, e identificador de dispositivo para notificaciones push en la aplicación iOS (no para seguimiento publicitario).
- **Interacción con el producto (Product Interaction)** — métricas internas de navegación operativa (por ejemplo, visualizaciones de pantallas de administrador) para mejorar el producto y la seguridad — **no** para publicidad de terceros.
- **Datos de navegación en el sitio público (navegador / PWA únicamente)** — Google Analytics 4 se usa solo para medir visualizaciones de las páginas públicas de marketing. **En la aplicación iOS de App Store (envoltorio WKWebView) no se carga GA4 ni se realiza seguimiento publicitario (tracking)**; no hay SDK publicitario ni aviso de App Tracking Transparency porque no hay seguimiento.
- **Buzón de correo conectado (opcional)** — cuando un administrador conecta un buzón de Gmail u Outlook para recoger facturas, el acceso es de solo lectura. Se examinan los mensajes con archivos adjuntos o con un asunto de factura o recibo, y solo se conservan los documentos de gasto identificados, junto con el remitente, el asunto y el identificador del mensaje. Bino no envía, elimina ni modifica mensajes del buzón.
- **Datos bancarios (opcional)** — los datos de la cuenta bancaria del edificio y los movimientos de la cuenta (fecha, importe, descripción y nombre del pagador), recibidos de una conexión de banca abierta o de un archivo de movimientos que carga el administrador, a efectos de conciliar pagos y gastos.
- **Facturas y documentos contables** — archivos de facturas y recibos, nombre del proveedor, importe y fecha, y recibos emitidos a los residentes.
- **Orden permanente (opcional)** — cuando un residente consiente el guardado de una tarjeta, conservamos el identificador de cliente en el procesador de pagos, los cuatro últimos dígitos, el importe máximo y el momento del consentimiento. Los datos de la tarjeta en sí se conservan únicamente en el procesador de pagos.
- **Mensajes automáticos** — contenido de los mensajes enviados en nombre de la empresa de administración, estado de entrega y respuestas de los destinatarios, así como solicitudes de baja de los mensajes.
- **Perfil del trabajador** — especialidades, horario de trabajo y edificios asignados, según los definió el administrador a efectos de asignación de incidencias.

## Uso de los datos

Los datos se usan únicamente para operar el sitio, la aplicación y el sistema: atención de incidencias, envío de enlaces de pago y de confirmaciones de pago, soporte operativo, analítica operativa interna y seguridad. No venderemos los datos de los usuarios a terceros con fines de marketing o de seguimiento publicitario entre aplicaciones, salvo los proveedores de infraestructura y de pago necesarios para operar el servicio (por ejemplo, proveedor de SMS, proveedor de correo, procesador de pagos, alojamiento en la nube).

## Automatización, inteligencia artificial y proveedores de servicios

Las acciones automáticas están desactivadas por defecto, y cada empresa de administración elige cuáles activar. Cuando están activas, la información se usa para asignar incidencias, coordinar visitas, verificar reparaciones, enviar cargos y recordatorios, conciliar pagos y registrar gastos. Un residente puede solicitar la baja de los mensajes automáticos y cancelar una orden permanente en la página de pago.

Proveedores de servicios que pueden tratar información para operar el servicio:

- **Composio** — conexión segura al buzón de correo de la empresa de administración, de solo lectura.
- **Financy** — recepción de movimientos bancarios mediante banca abierta.
- **SUMIT** — emisión de recibos, registro de gastos y procesamiento de pagos con tarjeta.
- **Proveedores de inteligencia artificial** — a través de Vercel AI Gateway, para redactar mensajes, recibir solicitudes por WhatsApp y leer facturas escaneadas. Solo se envía el contenido necesario para la acción, y el administrador puede desactivar la lectura de facturas.
- **Meta (WhatsApp) y proveedor de SMS** — envío de mensajes operativos.

El uso de la información recibida de las API de Google cumple la Google API Services User Data Policy, incluidos los requisitos de uso limitado (Limited Use). Esta información no se usa para publicidad ni se usa para entrenar modelos generales de inteligencia artificial.

## Almacenamiento y seguridad

Adoptamos las precauciones habituales para preservar la confidencialidad de la información, en la medida de lo posible. Los datos se almacenan en proveedores de infraestructura (por ejemplo, Supabase / Vercel) según la elección del operador. Los datos de la tarjeta de crédito se procesan en el procesador de pagos y no se conservan en su totalidad en los sistemas de Bino.

## Cuánto tiempo se conservan los datos

- Incidencias **abiertas** — mientras sean necesarias para su atención.
- Incidencias **cerradas** — recomendación operativa: hasta **24 meses**, salvo que la ley exija otra cosa.
- Registros de pago / cargos — según las necesidades operativas y contables de la empresa de administración y según la ley.
- Registros operativos — un periodo más breve según necesidad (por ejemplo, 90 días).
- Conexión del buzón de correo — hasta que el administrador la desconecte o hasta que se elimine la cuenta que la conectó.
- Orden permanente — hasta que el residente o el administrador la cancele, o hasta que se elimine la cuenta de la empresa.

## Derechos del usuario

Puede enviar una solicitud de eliminación, acceso o actualización de datos conforme a la ley aplicable, a través de la página de contacto (`/contact`) o del correo que allí figure, indicando el número de teléfono / correo utilizado en el servicio. Responderemos en un plazo razonable y procederemos a la eliminación/separación conforme a lo dispuesto en la ley.

## Contacto

Para preguntas relativas a la privacidad: consulte `/contact` y los datos de la empresa que figuran allí y en el pie de las páginas de servicio.
