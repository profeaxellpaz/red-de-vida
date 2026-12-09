// Envía los avisos de Red de Vida desde el Gmail de la iglesia.
// Cada 5 minutos pide a la plataforma los correos pendientes y los envía.
// En "Configuración del proyecto > Propiedades de la secuencia de comandos" crear CLAVE
// (la misma que CORREO_CLAVE en Cloudflare). Después ejecutar "activar" una sola vez.
var COLA = 'https://www.casasdecomunion.org/api/cola';

function enviarPendientes() {
  var correos = pedir({}).correos || [];
  var enviados = [];
  correos.forEach(function (c) {
    try {
      MailApp.sendEmail({ to: c.para, subject: c.asunto, htmlBody: c.html, name: 'Red de Vida' });
      enviados.push(c.id);
    } catch (error) {
      console.error(c.para + ': ' + error);
    }
  });
  if (enviados.length) pedir({ enviados: enviados });
}

function pedir(datos) {
  datos.clave = PropertiesService.getScriptProperties().getProperty('CLAVE');
  var r = UrlFetchApp.fetch(COLA, {
    method: 'post', contentType: 'application/json', headers: { 'x-app': '1' },
    payload: JSON.stringify(datos), muteHttpExceptions: true
  });
  if (r.getResponseCode() !== 200) throw new Error(r.getContentText());
  return JSON.parse(r.getContentText());
}

function activar() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('enviarPendientes').timeBased().everyMinutes(5).create();
  enviarPendientes();
}
