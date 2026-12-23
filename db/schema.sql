CREATE TABLE IF NOT EXISTS usuarios (
  id TEXT PRIMARY KEY, nombre TEXT NOT NULL, correo TEXT NOT NULL UNIQUE,
  rol TEXT NOT NULL CHECK (rol IN ('admin','pastor','encargado','gestor','guia')),
  clave_hash TEXT NOT NULL, sal TEXT NOT NULL, activo INTEGER NOT NULL DEFAULT 1,
  debe_cambiar INTEGER NOT NULL DEFAULT 0, intentos INTEGER NOT NULL DEFAULT 0, bloqueado_hasta INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sesiones (
  token_hash TEXT PRIMARY KEY, usuario_id TEXT NOT NULL REFERENCES usuarios(id), expira INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS casas (
  id TEXT PRIMARY KEY, nombre TEXT NOT NULL, sede TEXT, guia_id TEXT REFERENCES usuarios(id),
  guia2_id TEXT REFERENCES usuarios(id), encargado_id TEXT REFERENCES usuarios(id), dia TEXT, hora TEXT, direccion TEXT, activa INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS integrantes (
  id TEXT PRIMARY KEY, casa_id TEXT NOT NULL REFERENCES casas(id), nombre TEXT NOT NULL,
  telefono TEXT, activo INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS reportes (
  id TEXT PRIMARY KEY, casa_id TEXT NOT NULL REFERENCES casas(id), fecha TEXT NOT NULL,
  ofrenda INTEGER NOT NULL DEFAULT 0, visitas INTEGER NOT NULL DEFAULT 0, tema TEXT, observaciones TEXT,
  creado_por TEXT REFERENCES usuarios(id), UNIQUE (casa_id, fecha)
);
CREATE TABLE IF NOT EXISTS asistencias (
  reporte_id TEXT NOT NULL REFERENCES reportes(id), integrante_id TEXT NOT NULL REFERENCES integrantes(id),
  estado TEXT NOT NULL CHECK (estado IN ('presente','ausente','justificado')), motivo TEXT,
  PRIMARY KEY (reporte_id, integrante_id)
);
CREATE TABLE IF NOT EXISTS personas (
  id TEXT PRIMARY KEY, nombre TEXT NOT NULL, telefono TEXT, direccion TEXT, actividad TEXT,
  fecha_ingreso TEXT NOT NULL, guia_id TEXT REFERENCES usuarios(id), guia2_id TEXT REFERENCES usuarios(id), fecha_limite TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'seguimiento' CHECK (estado IN ('seguimiento','integrada','retirada')),
  creado INTEGER, contacto INTEGER
);
CREATE TABLE IF NOT EXISTS seguimientos (
  id TEXT PRIMARY KEY, persona_id TEXT NOT NULL REFERENCES personas(id), fecha TEXT NOT NULL,
  nota TEXT NOT NULL, usuario_id TEXT REFERENCES usuarios(id), tipo TEXT, resultado TEXT
);
CREATE TABLE IF NOT EXISTS actividades (
  id TEXT PRIMARY KEY, casa_id TEXT REFERENCES casas(id), tipo TEXT NOT NULL, titulo TEXT NOT NULL,
  fecha TEXT NOT NULL, hora TEXT, lugar TEXT
);
CREATE TABLE IF NOT EXISTS envios (clave TEXT PRIMARY KEY, fecha TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS registros (
  id TEXT PRIMARY KEY, casa_id TEXT NOT NULL REFERENCES casas(id), anio INTEGER NOT NULL, cuatri INTEGER NOT NULL,
  datos TEXT NOT NULL, enviado_por TEXT REFERENCES usuarios(id), fecha_entrega TEXT NOT NULL,
  fecha_recibido TEXT, recibido_por TEXT REFERENCES usuarios(id), UNIQUE (casa_id, anio, cuatri)
);
CREATE TABLE IF NOT EXISTS cola_correos (id TEXT PRIMARY KEY, para TEXT NOT NULL, asunto TEXT NOT NULL, html TEXT NOT NULL, creado INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS notificaciones (id TEXT PRIMARY KEY, usuario_id TEXT NOT NULL, asunto TEXT NOT NULL, texto TEXT NOT NULL, vista TEXT NOT NULL, creado INTEGER NOT NULL, leida INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS notificaciones_usuario ON notificaciones (usuario_id, creado);
CREATE TABLE IF NOT EXISTS recuperaciones (token_hash TEXT PRIMARY KEY, usuario_id TEXT NOT NULL, expira INTEGER NOT NULL, creado INTEGER NOT NULL);
ALTER TABLE casas ADD COLUMN creado INTEGER;
ALTER TABLE personas ADD COLUMN numero INTEGER;
UPDATE personas SET numero = (SELECT COUNT(*) FROM personas p WHERE (COALESCE(p.creado, 0), p.fecha_ingreso, p.id) <= (COALESCE(personas.creado, 0), personas.fecha_ingreso, personas.id)) WHERE numero IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_personas_numero ON personas (numero);
CREATE TABLE IF NOT EXISTS supervisiones (id TEXT PRIMARY KEY, casa_id TEXT NOT NULL REFERENCES casas(id), fecha TEXT NOT NULL, usuario_id TEXT NOT NULL REFERENCES usuarios(id), positivas TEXT NOT NULL DEFAULT '', negativas TEXT NOT NULL DEFAULT '', mejoras TEXT NOT NULL DEFAULT '', creado INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS enterados (supervision_id TEXT NOT NULL, usuario_id TEXT NOT NULL, fecha INTEGER NOT NULL, PRIMARY KEY (supervision_id, usuario_id));
ALTER TABLE supervisiones ADD COLUMN aprobada INTEGER;
ALTER TABLE supervisiones ADD COLUMN aprobada_por TEXT;
ALTER TABLE personas ADD COLUMN formacion TEXT;
CREATE TABLE IF NOT EXISTS colaboradores (id TEXT PRIMARY KEY, nombre TEXT NOT NULL, telefono TEXT, ministerio TEXT, activo INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS eventos (id TEXT PRIMARY KEY, tipo TEXT NOT NULL, titulo TEXT NOT NULL, fecha TEXT NOT NULL, hora TEXT NOT NULL DEFAULT '', creado_por TEXT, UNIQUE (titulo, fecha, hora));
CREATE TABLE IF NOT EXISTS asistencia_colaboradores (evento_id TEXT NOT NULL REFERENCES eventos(id), colaborador_id TEXT NOT NULL REFERENCES colaboradores(id), estado TEXT NOT NULL CHECK (estado IN ('presente','tarde','ausente','justificado')), motivo TEXT, PRIMARY KEY (evento_id, colaborador_id));
CREATE TABLE IF NOT EXISTS aceptaciones (usuario_id TEXT NOT NULL, version TEXT NOT NULL, fecha INTEGER NOT NULL, PRIMARY KEY (usuario_id, version));
CREATE TABLE IF NOT EXISTS actividades_ocultas (actividad_id TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS solicitudes (id TEXT PRIMARY KEY, nombre TEXT NOT NULL, telefono TEXT NOT NULL, barrio TEXT, interes TEXT, mensaje TEXT, creado INTEGER NOT NULL, atendida INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS mensajes (id TEXT PRIMARY KEY, de_id TEXT NOT NULL, para_id TEXT NOT NULL, asunto TEXT NOT NULL, texto TEXT NOT NULL, creado INTEGER NOT NULL, leido INTEGER NOT NULL DEFAULT 0, oculto_de INTEGER NOT NULL DEFAULT 0, oculto_para INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS mensajes_para ON mensajes (para_id, creado);
CREATE INDEX IF NOT EXISTS mensajes_de ON mensajes (de_id, creado);
CREATE TABLE IF NOT EXISTS avisos_generales (id TEXT PRIMARY KEY, autor_id TEXT NOT NULL, titulo TEXT NOT NULL, texto TEXT NOT NULL, creado INTEGER NOT NULL, vence INTEGER, activo INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS avisos_vistos (aviso_id TEXT NOT NULL, usuario_id TEXT NOT NULL, fecha INTEGER NOT NULL, PRIMARY KEY (aviso_id, usuario_id));
ALTER TABLE mensajes ADD COLUMN formato INTEGER NOT NULL DEFAULT 0;
ALTER TABLE avisos_generales ADD COLUMN formato INTEGER NOT NULL DEFAULT 0;
