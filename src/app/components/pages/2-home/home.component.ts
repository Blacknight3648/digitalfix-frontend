import { Component, DestroyRef, HostListener, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { Observable, Subject, catchError, debounceTime, of, switchMap } from 'rxjs';
import { AuthService } from '@contexts/auth/auth.service';
import { environment } from '@config/environment';
import { CHILE_REGIONES_FALLBACK } from '@data/chile-regiones.data';
import { AppRole, APP_ROLE_LABEL, hasRoleAccess } from '@models/user.model';
import { OrdenTrabajo, FiltroOrdenesTrabajo, ClienteResumen, CuadrillaDisponible, RepuestoOrdenTrabajo } from '@remote/dto/orden-trabajo.dto';
import { Comuna, Region } from '@remote/dto/ubicacion.dto';
import { formatearRut, rutValido } from '@utils/formato-chile';
import { EstadoOrden, ETIQUETA_ESTADO_ORDEN, CLASE_CSS_ESTADO_ORDEN, FLUJO_ESTADOS_ORDEN, ETIQUETA_ACCION_SIGUIENTE_ORDEN } from '@models/orden-trabajo.model';
import { PuertoOrdenesTrabajo } from '@remote/service/ordenes-trabajo/servicio-ordenes-trabajo.port';
import { ServicioCatalogo } from '@remote/dto/catalogo-servicio.dto';
import { mensajeDeError } from '@utils/mensaje-error';
import { ServicioCatalogoServicios } from '@remote/service/catalogo/servicio-catalogo.service';
import { Repuesto } from '@remote/dto/repuesto.dto';
import { Proveedor } from '@remote/dto/directorio.dto';
import { ServicioRepuestos } from '@remote/service/catalogo/servicio-repuestos.service';
import { ServicioProveedores } from '@remote/service/directorio/servicio-proveedores.service';
import { ServicioUbicaciones } from '@remote/service/ubicaciones/servicio-ubicaciones.service';
import { PaginadorComponent } from '@components/ui/paginador';
import { NotificacionesService } from '@components/ui/notificaciones/notificaciones.service';
import { ConfirmacionService } from '@components/ui/confirmacion/confirmacion.service';

@Component({
    standalone: true,
    selector: 'app-home',
    imports: [CommonModule, FormsModule, PaginadorComponent],
    templateUrl: './home.component.html',
    styleUrl: './home.component.css',
})
export class HomeComponent implements OnInit {
    private readonly authService = inject(AuthService);
    private readonly http = inject(HttpClient);
    private readonly servicioOrdenes = inject(PuertoOrdenesTrabajo);
    private readonly catalogo = inject(ServicioCatalogoServicios);
    private readonly servicioRepuestos = inject(ServicioRepuestos);
    private readonly servicioProveedores = inject(ServicioProveedores);
    private readonly servicioUbicaciones = inject(ServicioUbicaciones);
    private readonly notificaciones = inject(NotificacionesService);
    private readonly confirmacion = inject(ConfirmacionService);
    private readonly destroyRef = inject(DestroyRef);

    // Cada pedido de recarga de la tabla. debounceTime(0) junta los cambios que llegan juntos (p. ej.
    // el paginador cambia tamaño y página a la vez) y switchMap descarta respuestas ya obsoletas.
    private readonly recargaTabla$ = new Subject<void>();
    // La búsqueda por texto espera a que se deje de escribir para no consultar en cada tecla.
    private readonly busqueda$ = new Subject<void>();

    readonly estadosDisponibles: EstadoOrden[] = [
        'CREADA',
        'ASIGNADA',
        'EN_DESPLAZAMIENTO',
        'EN_EJECUCION',
        'CERRADA',
        'CANCELADA',
    ];
    readonly etiquetaRol = APP_ROLE_LABEL;
    readonly etiquetaEstado = ETIQUETA_ESTADO_ORDEN;
    readonly claseCssEstado = CLASE_CSS_ESTADO_ORDEN;
    readonly flujo = FLUJO_ESTADOS_ORDEN;
    readonly filasFantasma = [1, 2, 3, 4, 5];

    // Estado de la vista. mensajeError es solo el fallo de carga de la lista; el resultado
    // de las acciones se avisa con notificaciones flotantes.
    // `ordenes` es solo la página visible; búsqueda, filtros y paginación se resuelven en el backend.
    ordenes: OrdenTrabajo[] = [];
    totalFiltradas = 0;
    conteoPorEstado: Partial<Record<EstadoOrden, number>> = {};
    cargando = false;
    procesandoAccion = false;
    mensajeError = '';

    // Filtros y paginación
    terminoBusqueda = '';
    filtroEstado: EstadoOrden | '' = '';
    fechaDesde = '';
    fechaHasta = '';
    pagina = 1;
    tamano = 10;

    // Modales
    ordenSeleccionada: OrdenTrabajo | null = null;
    modalCreacionAbierto = false;
    guardandoOrden = false;
    mensajeErrorCreacion = '';
    clientesDisponibles: ClienteResumen[] = [];
    // Servicios activos del catálogo: lo único que se puede elegir al crear una orden.
    serviciosCatalogo: ServicioCatalogo[] = [];

    regiones: Region[] = CHILE_REGIONES_FALLBACK.map(({ idRegion, nombre, numeroRomano }) => ({ idRegion, nombre, numeroRomano }));
    comunas: Comuna[] = CHILE_REGIONES_FALLBACK.find((r) => r.idRegion === 13)?.comunas ?? [];

    // Formulario de nueva orden (mismos datos de cliente que el portal web)
    formularioNuevaOrden = {
        clienteNombre: '',
        clienteRut: '',
        clienteTelefonoDigitos: '',
        clienteEmail: '',
        idRegion: 13,
        idComuna: 13101,
        direccion: '',
        idServicio: null as number | null,
        observaciones: '',
    };

    // Operación de la orden en el modal de detalle (Supervisor / Admin): asignar cuadrilla y
    // registrar repuestos. El stock vive en ms-catalog y se descuenta al asignar la orden.
    repuestosCatalogo: Repuesto[] = [];
    proveedoresProductos: Proveedor[] = [];
    cuadrillasDisponibles: CuadrillaDisponible[] = [];
    idCuadrillaElegida: number | null = null;
    formularioRepuesto = {
        idRepuesto: null as number | null,
        idProveedor: null as number | null,
        cantidad: 1 as number | null,
    };
    operandoDetalle = false;
    mensajeErrorDetalle = '';
    editandoDatosOrden = false;
    edicionDatosOrden = {
        emailCliente: '',
        direccionTexto: '',
        observaciones: '',
    };
    nuevoServicioDetalleId: number | null = null;
    ordenReenvioCorreo: OrdenTrabajo | null = null;
    emailReenvio = '';
    reenviandoCorreo = false;
    mensajeErrorReenvio = '';

    constructor() {
        this.authService.syncFromActiveAccount();
    }

    ngOnInit(): void {
        this.busqueda$
            .pipe(debounceTime(300), takeUntilDestroyed(this.destroyRef))
            .subscribe(() => this.irAPagina(1));
        this.recargaTabla$
            .pipe(
                debounceTime(0),
                switchMap(() => {
                    this.cargando = true;
                    this.mensajeError = '';
                    return this.servicioOrdenes.listar(this.filtroActual()).pipe(
                        catchError((err) => {
                            this.mensajeError = 'No se pudo conectar con el microservicio de órdenes de trabajo.';
                            console.error(err);
                            return of(null);
                        }),
                    );
                }),
                takeUntilDestroyed(this.destroyRef),
            )
            .subscribe((pagina) => {
                this.cargando = false;
                if (!pagina) {
                    return;
                }
                // La página pedida quedó fuera de rango (p. ej. la última orden de la última página
                // cambió de estado y ya no cumple el filtro): se muestra la última que existe.
                if (!pagina.contenido.length && pagina.totalPaginas > 0 && this.pagina > pagina.totalPaginas) {
                    this.irAPagina(pagina.totalPaginas);
                    return;
                }
                this.ordenes = pagina.contenido;
                this.totalFiltradas = pagina.totalElementos;
            });

        this.cargarOrdenes();
        this.cargarClientes();
        this.cargarCatalogo();
        this.cargarRegiones();
    }

    get usuarioActual() {
        return this.authService.currentUser();
    }

    get rolActual(): AppRole {
        return this.usuarioActual?.role ?? 'CLIENTE';
    }

    /** Total de órdenes en el sistema, sin filtros (suma de los chips de estado). */
    get totalEnSistema(): number {
        return this.estadosDisponibles.reduce((total, estado) => total + (this.conteoPorEstado[estado] ?? 0), 0);
    }

    get hayFiltros(): boolean {
        return !!(this.terminoBusqueda || this.filtroEstado || this.fechaDesde || this.fechaHasta);
    }

    filtrarEstado(estado: EstadoOrden | ''): void {
        this.filtroEstado = estado;
        this.irAPagina(1);
    }

    limpiarFiltros(): void {
        this.terminoBusqueda = '';
        this.filtroEstado = '';
        this.fechaDesde = '';
        this.fechaHasta = '';
        this.irAPagina(1);
    }

    limpiarBusqueda(): void {
        this.terminoBusqueda = '';
        this.irAPagina(1);
    }

    buscarAlTerminarDeEscribir(): void {
        this.busqueda$.next();
    }

    irAPagina(pagina: number): void {
        this.pagina = pagina;
        this.recargaTabla$.next();
    }

    cambiarTamano(tamano: number): void {
        this.tamano = tamano;
        this.irAPagina(1);
    }

    private filtroActual(): FiltroOrdenesTrabajo {
        return {
            estado: this.filtroEstado || undefined,
            texto: this.terminoBusqueda,
            desde: this.fechaDesde || undefined,
            hasta: this.fechaHasta || undefined,
            pagina: this.pagina,
            tamano: this.tamano,
        };
    }

    /** Posición del estado en el flujo (para la barra de avance del detalle). */
    indiceEstado(orden: OrdenTrabajo): number {
        return FLUJO_ESTADOS_ORDEN.indexOf(orden.estado);
    }

    // Escape cierra el modal abierto (salvo que haya una confirmación encima: esa se cierra primero).
    @HostListener('document:keydown.escape')
    cerrarConEscape(): void {
        if (this.confirmacion.actual()) {
            return;
        }
        if (this.ordenSeleccionada) {
            this.cerrarModalDetalle();
        } else if (this.modalCreacionAbierto) {
            this.cerrarModalCreacion();
        }
    }

    /**
     * Recarga la página visible y los contadores por estado desde digitalfix-ms-workorders.
     */
    cargarOrdenes(): void {
        this.recargaTabla$.next();
        this.cargarConteo();
    }

    private cargarConteo(): void {
        this.servicioOrdenes.contarPorEstado().subscribe({
            next: (conteo) => (this.conteoPorEstado = conteo),
            error: (err) => console.warn('Error al contar las órdenes por estado:', err),
        });
    }

    /**
     * Retorna la descripción del servicio principal o de las observaciones de la orden.
     */
    obtenerDescripcionServicio(orden: OrdenTrabajo): string {
        const primerServicio = orden.servicios?.[0];
        if (primerServicio) {
            return this.nombreServicio(primerServicio.idServicio, primerServicio.descripcionManoObra);
        }
        return orden.observaciones || 'Servicio técnico especializado';
    }

    // La orden guarda solo el ID del servicio (3FN): el nombre sale del catálogo. Si el
    // servicio ya no está en la lista cargada, se usa la descripción guardada en la orden.
    nombreServicio(idServicio: number, descripcion?: string | null): string {
        return this.serviciosCatalogo.find((s) => s.idServicio === idServicio)?.nombre
            ?? descripcion
            ?? `Servicio #${idServicio}`;
    }

    get servicioSeleccionado(): ServicioCatalogo | undefined {
        return this.serviciosCatalogo.find((s) => s.idServicio === this.formularioNuevaOrden.idServicio);
    }

    /**
     * Carga los servicios activos del catálogo para el selector de nueva orden.
     */
    cargarCatalogo(): void {
        this.catalogo.listar(true).subscribe({
            next: (servicios) => (this.serviciosCatalogo = servicios),
            error: (err) => console.warn('Error al cargar el catálogo de servicios:', err),
        });
    }

    /**
     * Carga el listado de clientes para poblar el selector en el modal de nueva orden.
     */
    cargarClientes(): void {
        this.servicioOrdenes.listarClientes().subscribe({
            next: (clientes) => {
                this.clientesDisponibles = clientes;
            },
            error: (err) => console.warn('Error al cargar clientes:', err),
        });
    }

    // Permisos según el rol de usuario
    puedeOperar(): boolean {
        return hasRoleAccess(this.rolActual, ['SUPERVISOR', 'ADMIN']);
    }

    puedeCrearOrden(): boolean {
        return this.rolActual !== 'AUDITOR';
    }

    puedeCancelar(orden: OrdenTrabajo): boolean {
        if (orden.estado === 'CERRADA' || orden.estado === 'CANCELADA') {
            return false;
        }
        return this.puedeOperar() || (this.rolActual === 'CLIENTE' && orden.estado === 'CREADA');
    }

    puedeEliminar(orden: OrdenTrabajo): boolean {
        return this.puedeOperar() && (orden.estado === 'CREADA' || orden.estado === 'CANCELADA');
    }

    siguienteAccion(orden: OrdenTrabajo): string | null {
        return this.puedeOperar() ? ETIQUETA_ACCION_SIGUIENTE_ORDEN[orden.estado] ?? null : null;
    }

    /**
     * Avanza el estado de la orden siguiendo la máquina de estados estricta del backend.
     */
    avanzarEstado(orden: OrdenTrabajo): void {
        const indice = FLUJO_ESTADOS_ORDEN.indexOf(orden.estado);
        if (indice < 0 || indice >= FLUJO_ESTADOS_ORDEN.length - 1) {
            return;
        }

        // Asignar exige técnico o cuadrilla (regla del backend): se elige en el detalle de la orden.
        if (orden.estado === 'CREADA') {
            this.abrirDetalle(orden);
            return;
        }

        const nuevoEstado = FLUJO_ESTADOS_ORDEN[indice + 1];
        this.procesandoAccion = true;

        this.servicioOrdenes.cambiarEstado(orden.idOrdenTrabajo, nuevoEstado).subscribe({
            next: (ordenActualizada) => {
                this.aplicarCambioEstado(orden.idOrdenTrabajo, ordenActualizada);
                this.notificaciones.exito(`Orden #${orden.idOrdenTrabajo} pasó a "${this.etiquetaEstado[ordenActualizada.estado]}".`);
                this.procesandoAccion = false;
            },
            error: (err) => {
                this.notificaciones.error(mensajeDeError(err, 'cambiar el estado de la orden'));
                this.procesandoAccion = false;
            },
        });
    }

    /**
     * Anula (cancela) una orden de trabajo no cerrada.
     */
    async cancelarOrden(orden: OrdenTrabajo): Promise<void> {
        const confirmada = await this.confirmacion.preguntar({
            titulo: `¿Anular la orden #${orden.idOrdenTrabajo}?`,
            mensaje: 'La orden quedará anulada, liberará la cuadrilla asignada y devolverá cualquier stock comprometido.',
            confirmar: 'Anular orden',
            cancelar: 'Volver',
            peligro: true,
        });
        if (!confirmada) {
            return;
        }
        this.procesandoAccion = true;

        this.servicioOrdenes.cambiarEstado(orden.idOrdenTrabajo, 'CANCELADA').subscribe({
            next: (ordenActualizada) => {
                this.aplicarCambioEstado(orden.idOrdenTrabajo, ordenActualizada);
                this.notificaciones.exito(`Orden #${orden.idOrdenTrabajo} anulada.`);
                this.procesandoAccion = false;
            },
            error: (err) => {
                this.notificaciones.error(mensajeDeError(err, 'anular la orden de trabajo'));
                this.procesandoAccion = false;
            },
        });
    }

    /**
     * Elimina definitivamente una orden de trabajo creada por error o anulada.
     */
    async eliminarOrden(orden: OrdenTrabajo): Promise<void> {
        const confirmada = await this.confirmacion.preguntar({
            titulo: `¿Eliminar definitivamente la orden #${orden.idOrdenTrabajo}?`,
            mensaje: 'Esta acción borra la orden de trabajo del sistema y no se puede deshacer.',
            confirmar: 'Eliminar orden',
            cancelar: 'Volver',
            peligro: true,
        });
        if (!confirmada) {
            return;
        }
        this.procesandoAccion = true;
        this.servicioOrdenes.eliminar(orden.idOrdenTrabajo).subscribe({
            next: () => {
                this.ordenes = this.ordenes.filter((o) => o.idOrdenTrabajo !== orden.idOrdenTrabajo);
                if (this.ordenSeleccionada?.idOrdenTrabajo === orden.idOrdenTrabajo) {
                    this.cerrarModalDetalle();
                }
                this.cargarOrdenes();
                this.notificaciones.exito(`Orden #${orden.idOrdenTrabajo} eliminada.`);
                this.procesandoAccion = false;
            },
            error: (err) => {
                this.notificaciones.error(mensajeDeError(err, 'eliminar la orden de trabajo'));
                this.procesandoAccion = false;
            },
        });
    }

    // Refleja un cambio de estado en la tabla y, si está abierta, en el detalle (que se
    // vuelve a consultar para traer el historial con el nuevo evento).
    private aplicarCambioEstado(id: number, actualizada: OrdenTrabajo): void {
        const combinar = (o: OrdenTrabajo): OrdenTrabajo => ({
            ...o,
            estado: actualizada.estado,
            cuadrilla: actualizada.cuadrilla ?? o.cuadrilla,
            fechaActualizacionEstado: actualizada.fechaActualizacionEstado,
        });
        this.ordenes = this.ordenes.map((o) => (o.idOrdenTrabajo === id ? combinar(o) : o));
        // La orden pudo dejar de cumplir el filtro de estado y los contadores cambiaron.
        this.cargarOrdenes();
        if (this.ordenSeleccionada?.idOrdenTrabajo === id) {
            this.ordenSeleccionada = combinar(this.ordenSeleccionada);
            this.servicioOrdenes.buscarPorId(id).subscribe({
                next: (detalle) => {
                    if (this.ordenSeleccionada?.idOrdenTrabajo === id) {
                        this.ordenSeleccionada = detalle;
                    }
                },
                error: () => {},
            });
        }
    }

    // Modal de Creación de Orden
    get isRutNuevaOrdenValido(): boolean {
        return rutValido(this.formularioNuevaOrden.clienteRut);
    }

    get isTelefonoNuevaOrdenValido(): boolean {
        return this.formularioNuevaOrden.clienteTelefonoDigitos.replace(/\D/g, '').length === 8;
    }

    onRutNuevaOrdenInput(valor: string): void {
        this.formularioNuevaOrden.clienteRut = formatearRut(valor);
    }

    onTelefonoNuevaOrdenInput(valor: string): void {
        const d = valor.replace(/\D/g, '').slice(0, 8);
        this.formularioNuevaOrden.clienteTelefonoDigitos = d.length > 4 ? `${d.slice(0, 4)} ${d.slice(4)}` : d;
    }

    cargarRegiones(): void {
        this.servicioUbicaciones.listarRegiones().subscribe({
            next: (regiones) => {
                if (regiones.length > 0) {
                    this.regiones = regiones;
                    const rm = regiones.find((r) => r.idRegion === 13) ?? regiones[0];
                    this.onRegionNuevaOrdenChange(rm.idRegion);
                }
            },
            error: () => {
                // Mantiene el catálogo nacional local
            },
        });
    }

    onRegionNuevaOrdenChange(idRegion: number | string): void {
        this.formularioNuevaOrden.idRegion = Number(idRegion);
        this.servicioUbicaciones.listarComunas(this.formularioNuevaOrden.idRegion).subscribe({
            next: (comunas) => {
                if (comunas.length > 0) {
                    this.comunas = comunas;
                    this.formularioNuevaOrden.idComuna = comunas[0].idComuna;
                }
            },
            error: () => {
                const local = CHILE_REGIONES_FALLBACK.find((r) => r.idRegion === this.formularioNuevaOrden.idRegion)?.comunas ?? [];
                this.comunas = local;
                this.formularioNuevaOrden.idComuna = local[0]?.idComuna ?? 13101;
            },
        });
    }

    abrirModalCreacion(): void {
        this.modalCreacionAbierto = true;
        this.mensajeErrorCreacion = '';
    }

    cerrarModalCreacion(): void {
        this.modalCreacionAbierto = false;
        this.formularioNuevaOrden = {
            clienteNombre: '',
            clienteRut: '',
            clienteTelefonoDigitos: '',
            clienteEmail: '',
            idRegion: this.formularioNuevaOrden.idRegion,
            idComuna: this.comunas[0]?.idComuna ?? this.formularioNuevaOrden.idComuna,
            direccion: '',
            idServicio: null,
            observaciones: '',
        };
    }

    guardarNuevaOrden(): void {
        this.mensajeErrorCreacion = '';
        if (!this.formularioNuevaOrden.clienteNombre.trim()) {
            this.mensajeErrorCreacion = 'Debes ingresar el nombre o razón social del cliente.';
            return;
        }
        if (!this.isRutNuevaOrdenValido) {
            this.mensajeErrorCreacion = 'Debes ingresar un RUT válido (ej: 12.345.678-9).';
            return;
        }
        if (!this.isTelefonoNuevaOrdenValido) {
            this.mensajeErrorCreacion = 'Debes ingresar los 8 dígitos del teléfono móvil.';
            return;
        }
        if (!this.formularioNuevaOrden.clienteEmail.trim()) {
            this.mensajeErrorCreacion = 'Debes ingresar el correo electrónico del cliente.';
            return;
        }
        if (!this.formularioNuevaOrden.direccion.trim()) {
            this.mensajeErrorCreacion = 'Debes ingresar la dirección de atención.';
            return;
        }
        if (!this.formularioNuevaOrden.idServicio) {
            this.mensajeErrorCreacion = 'Debes seleccionar el servicio a realizar.';
            return;
        }

        const rawAddr = this.formularioNuevaOrden.direccion.trim();
        const addrMatch = rawAddr.match(/^(.*?)\s+(\d+[A-Za-z0-9-]*)$/);
        const calle = addrMatch ? addrMatch[1].trim() : rawAddr;
        const numero = addrMatch ? addrMatch[2] : 'S/N';
        const telefono = `+569${this.formularioNuevaOrden.clienteTelefonoDigitos.replace(/\D/g, '')}`;

        this.guardandoOrden = true;
        const payload = {
            codigoPedido: `EMP-${Date.now().toString().slice(-6)}`,
            cliente: {
                rut: this.formularioNuevaOrden.clienteRut.trim(),
                nombre: this.formularioNuevaOrden.clienteNombre.trim().toUpperCase(),
                telefono,
                email: this.formularioNuevaOrden.clienteEmail.trim(),
            },
            direccion: {
                idComuna: Number(this.formularioNuevaOrden.idComuna),
                calle,
                numero,
                detalle: null,
                referencia: null,
                codigoPostal: null,
            },
            servicios: [this.formularioNuevaOrden.idServicio],
            repuestos: [],
            horarioPreferido: null,
            notas: this.formularioNuevaOrden.observaciones.trim() || null,
        };

        this.http.post<{ idOrdenTrabajo?: number }>(`${environment.bffUrl}/api/v1/public/ordenes-trabajo`, payload).subscribe({
            next: (creada) => {
                // Las más recientes van primero: la nueva queda al inicio de la página 1.
                this.filtroEstado = '';
                this.pagina = 1;
                this.cargarOrdenes();
                this.cargarClientes();
                this.notificaciones.exito(`Orden #${creada?.idOrdenTrabajo ?? ''} creada.`);
                this.guardandoOrden = false;
                this.cerrarModalCreacion();
            },
            error: (err) => {
                this.mensajeErrorCreacion = mensajeDeError(err, 'registrar la orden');
                this.guardandoOrden = false;
            },
        });
    }

    // Modal de Detalle
    abrirDetalle(orden: OrdenTrabajo): void {
        this.ordenSeleccionada = orden;
        this.mensajeErrorDetalle = '';
        this.editandoDatosOrden = false;
        this.cargarEdicionDetalle(orden);
        if (this.puedeOperar()) {
            this.cargarDatosOperacion(orden);
        }
        // Intenta refrescar el detalle completo desde el servidor
        this.servicioOrdenes.buscarPorId(orden.idOrdenTrabajo).subscribe({
            next: (detalle) => {
                this.ordenSeleccionada = detalle;
                this.cargarEdicionDetalle(detalle);
            },
            error: () => {
                // Si falla la consulta puntual, se conserva la copia cargada
            },
        });
    }

    private cargarEdicionDetalle(orden: OrdenTrabajo): void {
        this.edicionDatosOrden = {
            emailCliente: orden.cliente?.email ?? '',
            direccionTexto: orden.cliente?.direccion ?? '',
            observaciones: orden.observaciones ?? '',
        };
    }

    guardarEdicionOrden(orden: OrdenTrabajo): void {
        this.ejecutarEnDetalle(
            this.servicioOrdenes.actualizarObservaciones(orden.idOrdenTrabajo, {
                observaciones: this.edicionDatosOrden.observaciones,
                emailCliente: this.edicionDatosOrden.emailCliente.trim() || undefined,
                direccionTexto: this.edicionDatosOrden.direccionTexto.trim() || undefined,
            }),
            'actualizar los datos de la orden',
            () => 'Datos de la orden actualizados.',
            () => (this.editandoDatosOrden = false),
        );
    }

    agregarServicioDetalle(orden: OrdenTrabajo): void {
        if (!this.nuevoServicioDetalleId) {
            return;
        }
        this.ejecutarEnDetalle(
            this.servicioOrdenes.agregarServicio(orden.idOrdenTrabajo, { idServicio: this.nuevoServicioDetalleId }),
            'agregar el servicio',
            () => 'Servicio agregado a la orden.',
            () => (this.nuevoServicioDetalleId = null),
        );
    }

    async quitarServicioDetalle(orden: OrdenTrabajo, idDetalle: number, nombre: string): Promise<void> {
        const confirmada = await this.confirmacion.preguntar({
            titulo: '¿Quitar el servicio?',
            mensaje: `Se quitará "${nombre}" de la orden #${orden.idOrdenTrabajo}.`,
            confirmar: 'Quitar',
            peligro: true,
        });
        if (!confirmada) {
            return;
        }
        this.ejecutarEnDetalle(
            this.servicioOrdenes.quitarServicio(orden.idOrdenTrabajo, idDetalle),
            'quitar el servicio',
            () => 'Servicio eliminado de la orden.',
        );
    }

    abrirModalReenvio(orden: OrdenTrabajo): void {
        this.ordenReenvioCorreo = orden;
        this.emailReenvio = orden.cliente?.email ?? '';
        this.mensajeErrorReenvio = '';
    }

    cerrarModalReenvio(): void {
        this.ordenReenvioCorreo = null;
        this.emailReenvio = '';
        this.mensajeErrorReenvio = '';
    }

    confirmarReenvioCorreo(): void {
        const orden = this.ordenReenvioCorreo;
        if (!orden) return;
        const correo = this.emailReenvio.trim();
        if (!correo || !correo.includes('@')) {
            this.mensajeErrorReenvio = 'Ingresa un correo electrónico válido para enviar la confirmación.';
            return;
        }
        this.reenviandoCorreo = true;
        this.mensajeErrorReenvio = '';
        this.servicioOrdenes.reenviarConfirmacion(orden.idOrdenTrabajo, correo).subscribe({
            next: (actualizada) => {
                this.ordenes = this.ordenes.map((o) => (o.idOrdenTrabajo === actualizada.idOrdenTrabajo ? actualizada : o));
                if (this.ordenSeleccionada?.idOrdenTrabajo === actualizada.idOrdenTrabajo) {
                    this.ordenSeleccionada = actualizada;
                    this.cargarEdicionDetalle(actualizada);
                }
                this.notificaciones.exito(`Confirmación de orden #${actualizada.idOrdenTrabajo} reenviada a ${correo}.`);
                this.reenviandoCorreo = false;
                this.cerrarModalReenvio();
            },
            error: (err) => {
                this.mensajeErrorReenvio = mensajeDeError(err, 'reenviar la confirmación');
                this.reenviandoCorreo = false;
            },
        });
    }

    cerrarModalDetalle(): void {
        this.ordenSeleccionada = null;
    }

    // ---------------------------------------------------------------------
    // Operación de la orden: cuadrilla y repuestos (stock en ms-catalog)
    // ---------------------------------------------------------------------

    esEditable(orden: OrdenTrabajo): boolean {
        return orden.estado !== 'CERRADA' && orden.estado !== 'CANCELADA';
    }

    // Desde ASIGNADA los repuestos de la orden ya están descontados del stock.
    stockComprometido(orden: OrdenTrabajo): boolean {
        return orden.estado !== 'CREADA' && orden.estado !== 'CANCELADA';
    }

    // La orden guarda solo el ID del repuesto: el código y el nombre salen del catálogo.
    nombreRepuesto(rep: RepuestoOrdenTrabajo): string {
        const repuesto = this.repuestosCatalogo.find((r) => r.idRepuesto === rep.idRepuesto);
        return repuesto ? `${repuesto.codigo} · ${repuesto.nombre}` : `Repuesto #${rep.idRepuesto}`;
    }

    nombreProveedor(idProveedor: number): string {
        return this.proveedoresProductos.find((p) => p.idProveedor === idProveedor)?.razonSocial ?? `Proveedor #${idProveedor}`;
    }

    get repuestoElegido(): Repuesto | undefined {
        return this.repuestosCatalogo.find((r) => r.idRepuesto === this.formularioRepuesto.idRepuesto);
    }

    private cargarDatosOperacion(orden: OrdenTrabajo): void {
        // Stock siempre fresco: otra orden pudo haberlo consumido.
        this.servicioRepuestos.listar(true).subscribe({
            next: (repuestos) => (this.repuestosCatalogo = repuestos),
            error: (err) => console.warn('Error al cargar los repuestos del catálogo:', err),
        });
        if (!this.proveedoresProductos.length) {
            this.servicioProveedores.listarPorTipo('PRODUCTOS').subscribe({
                next: (proveedores) => {
                    this.proveedoresProductos = proveedores;
                    this.formularioRepuesto.idProveedor ??= proveedores[0]?.idProveedor ?? null;
                },
                error: (err) => console.warn('Error al cargar proveedores de productos:', err),
            });
        }
        this.cuadrillasDisponibles = [];
        this.idCuadrillaElegida = null;
        if (orden.estado === 'CREADA') {
            this.servicioOrdenes.listarCuadrillasDisponibles().subscribe({
                next: (cuadrillas) => {
                    this.cuadrillasDisponibles = cuadrillas;
                    this.idCuadrillaElegida = cuadrillas[0]?.idCuadrilla ?? null;
                },
                error: (err) => console.warn('Error al cargar cuadrillas:', err),
            });
        }
    }

    asignarCuadrilla(orden: OrdenTrabajo): void {
        if (!this.idCuadrillaElegida) {
            return;
        }
        const conRepuestos = orden.repuestos.length > 0;
        this.ejecutarEnDetalle(
            this.servicioOrdenes.asignarCuadrilla(orden.idOrdenTrabajo, this.idCuadrillaElegida),
            'asignar la cuadrilla',
            (actualizada) => `Orden asignada a ${actualizada.cuadrilla?.nombre ?? 'la cuadrilla'}.`
                + (conRepuestos ? ' Se descontó el stock de sus repuestos.' : ''),
        );
    }

    agregarRepuesto(orden: OrdenTrabajo): void {
        const { idRepuesto, idProveedor, cantidad } = this.formularioRepuesto;
        if (!idRepuesto || !idProveedor || !cantidad || cantidad < 1) {
            this.mensajeErrorDetalle = 'Elige el repuesto, el proveedor y una cantidad mayor a cero.';
            return;
        }
        const codigo = this.repuestoElegido?.codigo ?? `#${idRepuesto}`;
        const descuentaAhora = this.stockComprometido(orden);
        this.ejecutarEnDetalle(
            this.servicioOrdenes.agregarRepuesto(orden.idOrdenTrabajo, { idRepuesto, idProveedor, cantidad }),
            'agregar el repuesto',
            () => descuentaAhora
                ? `Se agregaron ${cantidad} de ${codigo} y se descontaron del stock.`
                : `Se agregaron ${cantidad} de ${codigo}; el stock se descuenta al asignar la orden.`,
            () => (this.formularioRepuesto = { ...this.formularioRepuesto, idRepuesto: null, cantidad: 1 }),
        );
    }

    async quitarRepuesto(orden: OrdenTrabajo, rep: RepuestoOrdenTrabajo): Promise<void> {
        const aviso = this.stockComprometido(orden) ? ' Las unidades vuelven al stock.' : '';
        const confirmada = await this.confirmacion.preguntar({
            titulo: '¿Quitar el repuesto?',
            mensaje: `Se quita ${this.nombreRepuesto(rep)} de la orden #${orden.idOrdenTrabajo}.${aviso}`,
            confirmar: 'Quitar',
            peligro: true,
        });
        if (!confirmada) {
            return;
        }
        this.ejecutarEnDetalle(
            this.servicioOrdenes.quitarRepuesto(orden.idOrdenTrabajo, rep.idDetalle),
            'quitar el repuesto',
            () => `Repuesto quitado.${aviso}`,
        );
    }

    // Ejecuta una operación sobre la orden abierta y refleja el resultado en el detalle y en la
    // tabla. Los errores (p. ej. 409 "Stock insuficiente para REP-0006...") se muestran en el modal.
    private ejecutarEnDetalle(
        solicitud: Observable<OrdenTrabajo>,
        accion: string,
        mensajeExito: (actualizada: OrdenTrabajo) => string,
        alTerminar?: () => void,
    ): void {
        this.operandoDetalle = true;
        this.mensajeErrorDetalle = '';
        solicitud.subscribe({
            next: (actualizada) => {
                this.operandoDetalle = false;
                this.ordenSeleccionada = actualizada;
                this.ordenes = this.ordenes.map((o) => o.idOrdenTrabajo === actualizada.idOrdenTrabajo ? actualizada : o);
                // Asignar la cuadrilla cambia el estado: los contadores y el filtro deben reflejarlo.
                this.cargarOrdenes();
                this.notificaciones.exito(mensajeExito(actualizada));
                alTerminar?.();
                this.cargarDatosOperacion(actualizada);
            },
            error: (err) => {
                this.operandoDetalle = false;
                this.mensajeErrorDetalle = mensajeDeError(err, accion);
            },
        });
    }
}
