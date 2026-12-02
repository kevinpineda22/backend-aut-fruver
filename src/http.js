export function fechaValida(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return false;
  return !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

export function esTimeout(error) {
  return error?.code === "ETIMEDOUT"
    || error?.code === "57014"
    || /timeout|statement timeout/i.test(error?.message || "");
}

/** Error que ya trae el mensaje para el usuario y su código HTTP. */
export class ErrorPublico extends Error {
  constructor(mensaje, status = 502) {
    super(mensaje);
    this.status = status;
  }
}

/** Lo que ve el usuario cuando la base rechaza la escritura (ErrorBase.codigo). */
const MENSAJES_BASE = {
  PEDIDO_YA_ENVIADO: { status: 409, error: "Esta sede ya envió su pedido para esa fecha de entrega." },
  NO_CONFIGURADO: { status: 503, error: "El servidor no tiene configurada la base de pedidos." },
  NOVEDADES_CERRADAS: { status: 409, error: "Auditoría ya generó el plano de este día: el panel está cerrado. Si falta algo, avise a Auditoría." },
  NOVEDAD_NO_EXISTE: { status: 404, error: "Ese reporte no existe o es de otra sede. Actualice la pantalla." },
  SOLICITUD_REUTILIZADA: { status: 409, error: "El identificador ya corresponde a otro reporte. Actualice la pantalla e intente de nuevo." },
  BORRADOR_DESACTUALIZADO: { status: 409, error: "El pedido se cambió desde otro equipo. Se cargó lo último que quedó guardado." },
  NOVEDADES_ABIERTAS: { status: 409, error: "Genere primero el plano de este día: solo se envía a SIESA lo que ya está cerrado para las sedes." },
  ENVIO_NOVEDADES_CAMBIO: { status: 409, error: "Otra persona ya está enviando o envió este plano. Actualice la pantalla." },
  NOVEDADES_ENVIADAS: { status: 409, error: "Este plano ya se envió a SIESA (o está sin confirmar): no se puede reabrir para las sedes. Corrija la diferencia en SIESA." },
};

export function respuestaError(response, error, mensaje) {
  console.error(mensaje, error.message);
  if (error instanceof ErrorPublico) {
    return response.status(error.status).json({ ok: false, error: error.message });
  }
  if (MENSAJES_BASE[error?.codigo]) {
    const { status, error: texto } = MENSAJES_BASE[error.codigo];
    return response.status(status).json({ ok: false, error: texto, codigo: error.codigo });
  }
  return response.status(esTimeout(error) ? 503 : 500).json({
    ok: false,
    error: esTimeout(error)
      ? "La base de datos tardo demasiado en responder. Intente de nuevo."
      : mensaje,
  });
}
