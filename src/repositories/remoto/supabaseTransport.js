// Comunicación con Supabase usando solo fetch (sin librerías): inicio de sesión, funciones de la base (RPC) y archivos (Storage).
// La clave "anon" es pública por diseño: lo que protege los datos son el inicio de sesión y los permisos de la base (ver supabase/01-esquema.sql).

const LS_SESION = '3dg.nube.sesion';
const BUCKET = 'imagenes';

export class ErrorNube extends Error {
  constructor(mensaje, { estado = 0, codigo = '' } = {}) { super(mensaje); this.name = 'ErrorNube'; this.estado = estado; this.codigo = codigo; }
}

const ERRORES_ACCESO = {
  invalid_credentials: 'Correo o contraseña incorrectos.',
  'Invalid login credentials': 'Correo o contraseña incorrectos.',
  email_not_confirmed: 'Falta confirmar el correo de este usuario en Supabase.',
  user_banned: 'Este usuario está bloqueado.'
};

const ERRORES_BASE = {
  SIN_ACCESO: 'Tu usuario todavía no tiene acceso al sistema. Pedile al dueño que te lo habilite.',
  SIN_PERMISO: 'Tu usuario no tiene permiso para hacer esto.',
  YA_HAY_DUENO: 'Este sistema ya tiene dueño.',
  ULTIMO_DUENO: 'No se puede dejar el sistema sin dueño.',
  USUARIO_INEXISTENTE: 'Ese correo no existe. Creá primero el usuario en Supabase › Authentication › Users.',
  ROL_INVALIDO: 'El permiso elegido no es válido.'
};

export class SupabaseTransport {
  /** @param {{url:string, anonKey:string}} cfg  @param {{fetch?:Function, almacen?:Storage}} deps */
  constructor(cfg, { fetch: f = (...a) => globalThis.fetch(...a), almacen = null } = {}) {
    this.url = String(cfg.url).replace(/\/+$/, '');
    this.anonKey = cfg.anonKey;
    this.f = f;
    this.almacen = almacen;
    this.sesion = null;
    this.refrescando = null;
    this.alCaducar = null; // se llama si la sesión ya no se puede renovar
    try { const g = this.almacen?.getItem(LS_SESION); if (g) this.sesion = JSON.parse(g); } catch { this.sesion = null; }
  }

  #guardar(s) {
    this.sesion = s;
    try { if (s) this.almacen?.setItem(LS_SESION, JSON.stringify(s)); else this.almacen?.removeItem(LS_SESION); } catch { /* sin almacenamiento */ }
  }

  get email() { return this.sesion?.email || ''; }
  haySesion() { return !!this.sesion?.access_token; }

  async #auth(ruta, cuerpo) {
    const r = await this.f(`${this.url}/auth/v1/${ruta}`, { method: 'POST', headers: { apikey: this.anonKey, 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const clave = j.error_code || j.msg || j.error_description || j.message || '';
      throw new ErrorNube(ERRORES_ACCESO[j.error_code] || ERRORES_ACCESO[j.msg] || ERRORES_ACCESO[j.error_description] || clave || `Error ${r.status} al iniciar sesión.`, { estado: r.status, codigo: j.error_code || '' });
    }
    return j;
  }

  #sesionDe(j) {
    return { access_token: j.access_token, refresh_token: j.refresh_token, vence: Date.now() + (Number(j.expires_in) || 3600) * 1000, email: j.user?.email || this.sesion?.email || '' };
  }

  async iniciarSesion(email, password) {
    this.#guardar(this.#sesionDe(await this.#auth('token?grant_type=password', { email: String(email).trim(), password })));
    return this.sesion;
  }

  async cerrarSesion() {
    try { if (this.sesion) await this.f(`${this.url}/auth/v1/logout`, { method: 'POST', headers: { apikey: this.anonKey, Authorization: `Bearer ${this.sesion.access_token}` } }); } catch { /* sin conexión: igual se cierra acá */ }
    this.#guardar(null);
  }

  async #renovar() {
    if (!this.sesion?.refresh_token) throw new ErrorNube('La sesión venció. Volvé a iniciar sesión.', { estado: 401 });
    if (!this.refrescando) {
      this.refrescando = this.#auth('token?grant_type=refresh_token', { refresh_token: this.sesion.refresh_token })
        .then((j) => this.#guardar(this.#sesionDe(j)))
        .catch((e) => { if (e.estado >= 400 && e.estado < 500) { this.#guardar(null); if (this.alCaducar) this.alCaducar(); throw new ErrorNube('La sesión venció. Volvé a iniciar sesión.', { estado: 401 }); } throw e; })
        .finally(() => { this.refrescando = null; });
    }
    return this.refrescando;
  }

  async #conToken(fn) {
    if (!this.sesion) throw new ErrorNube('No iniciaste sesión.', { estado: 401 });
    if (Date.now() > this.sesion.vence - 60000) await this.#renovar();
    let r = await fn(this.sesion.access_token);
    if (r.status === 401) { await this.#renovar(); r = await fn(this.sesion.access_token); }
    return r;
  }

  /** Llama a una función de la base. Los errores de la base (raise exception) llegan con su texto en e.message. */
  async rpc(nombre, args = {}) {
    let r;
    try {
      r = await this.#conToken((tk) => this.f(`${this.url}/rest/v1/rpc/${nombre}`, {
        method: 'POST', headers: { apikey: this.anonKey, Authorization: `Bearer ${tk}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args)
      }));
    } catch (e) {
      if (e instanceof ErrorNube) throw e;
      throw new ErrorNube('No hay conexión con el servidor. Revisá tu internet y volvé a intentar.', { estado: 0, codigo: 'SIN_CONEXION' });
    }
    const texto = await r.text();
    const j = texto ? JSON.parse(texto) : null;
    if (!r.ok) throw new ErrorNube(ERRORES_BASE[j?.message] || j?.message || `Error ${r.status} del servidor.`, { estado: r.status, codigo: j?.message || j?.code || '' });
    return j;
  }

  blobs = {
    put: async (hash, blob) => {
      const r = await this.#conToken((tk) => this.f(`${this.url}/storage/v1/object/${BUCKET}/${hash}`, {
        method: 'POST', headers: { apikey: this.anonKey, Authorization: `Bearer ${tk}`, 'Content-Type': blob.type || 'application/octet-stream', 'x-upsert': 'true' }, body: blob }));
      if (!r.ok) throw new ErrorNube(`No se pudo subir la imagen (${r.status}).`, { estado: r.status });
    },
    get: async (hash) => {
      const r = await this.#conToken((tk) => this.f(`${this.url}/storage/v1/object/authenticated/${BUCKET}/${hash}`, { headers: { apikey: this.anonKey, Authorization: `Bearer ${tk}` } }));
      if (r.status === 404 || r.status === 400) return undefined;
      if (!r.ok) throw new ErrorNube(`No se pudo bajar la imagen (${r.status}).`, { estado: r.status });
      return r.blob();
    },
    remove: async (hash) => {
      await this.#conToken((tk) => this.f(`${this.url}/storage/v1/object/${BUCKET}/${hash}`, { method: 'DELETE', headers: { apikey: this.anonKey, Authorization: `Bearer ${tk}` } }));
    },
    list: async () => {
      const salida = [];
      for (let desde = 0; ; desde += 1000) {
        const r = await this.#conToken((tk) => this.f(`${this.url}/storage/v1/object/list/${BUCKET}`, {
          method: 'POST', headers: { apikey: this.anonKey, Authorization: `Bearer ${tk}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix: '', limit: 1000, offset: desde }) }));
        if (!r.ok) throw new ErrorNube(`No se pudo listar las imágenes (${r.status}).`, { estado: r.status });
        const lote = await r.json();
        salida.push(...lote.map((x) => x.name));
        if (lote.length < 1000) return salida;
      }
    }
  };
}
