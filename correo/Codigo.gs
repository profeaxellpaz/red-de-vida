// Envía los avisos de Red de Vida desde el Gmail de la iglesia.
// Se pega en script.google.com con la sesión de reddevidaicc@gmail.com.
// En "Configuración del proyecto > Propiedades de la secuencia de comandos" crear CLAVE.
function doPost(e) {
  var datos = JSON.parse(e.postData.contents);
  var clave = PropertiesService.getScriptProperties().getProperty('CLAVE');
  if (!clave || datos.clave !== clave) return responder({ ok: false, error: 'Clave incorrecta' });
  datos.correos.forEach(function (c) {
    MailApp.sendEmail({ to: c.to, subject: c.subject, htmlBody: c.html, name: 'Red de Vida' });
  });
  return responder({ ok: true });
}

function responder(objeto) {
  return ContentService.createTextOutput(JSON.stringify(objeto)).setMimeType(ContentService.MimeType.JSON);
}

// Ejecutar una vez para dar el permiso de enviar correos.
function probar() {
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), 'Prueba de Red de Vida', 'El envío de avisos funciona.');
}
